import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, readFile, rm, rename, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { ACTIVE_WINDOW_MS, consumeClaude, consumeCodex, finalizeTranscript, newTranscript } from '../desktop/monitor/parsers.mjs';
import { JsonlCursor } from '../desktop/monitor/jsonl.mjs';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';
import { MonitorService } from '../desktop/monitor/service.mjs';
import { conversationAppTargets } from '../desktop/monitor/conversation-link.mjs';

const now = Date.parse('2026-11-17T08:00:00Z');
const at = offset => new Date(now + offset).toISOString();
const id = '00000000-0000-4000-8000-000000000001';
const codex = (type, payload = {}, offset = 0) => ({ type: 'event_msg', timestamp: at(offset), payload: { type, ...payload } });
const assistant = (messageId, usage, { stop = 'end_turn', content = [], offset = 0 } = {}) => ({ type: 'assistant', sessionId: id, cwd: 'D:/Actual/Project', timestamp: at(offset), message: { id: messageId, model: 'test-model', usage, content, stop_reason: stop } });
const usage = (input = 100, output = 20) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: 80, reasoning_output_tokens: 5, total_tokens: input + output });
const lines = records => records.map(record => JSON.stringify(record)).join('\n') + '\n';

test('completed turns survive a subsequent start and duplicate Codex completion records', () => {
  const transcript = newTranscript('codex', id);
  const consume = record => consumeCodex(transcript, record);
  const snapshot = () => finalizeTranscript(transcript, { now: now + 7000 });
  consume(codex('task_started'));
  consume({ type: 'response_item', timestamp: at(1000), payload: { type: 'message', role: 'assistant', phase: 'final_answer' } });
  consume(codex('task_complete', {}, 2000));
  assert.equal(snapshot().lastCompletedAt, at(1000));
  consume(codex('task_started', {}, 3000));
  assert.equal(snapshot().status, 'running');
  assert.equal(snapshot().endedAt, null);
  assert.equal(snapshot().lastCompletedAt, at(1000));
  consume(codex('turn_aborted', {}, 4000));
  assert.equal(snapshot().lastCompletedAt, at(1000));
  consume(codex('task_started', {}, 5000));
  consume(codex('task_complete', {}, 6000));
  assert.equal(snapshot().lastCompletedAt, at(6000));
});

async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-monitor-test-'));
  t.after(async () => { if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('orbit-monitor-test-')) throw new Error('Invalid test cleanup path'); await rm(root, { recursive: true, force: true }); });
  return root;
}

test('Claude Code conversations match desktop and T3 by exact provider IDs', async t => {
  const root = await temporary(t);
  const cli = path.join(root, 'claude');
  const catalog = path.join(root, 'claude-code-sessions');
  const org = path.join(catalog, 'account', 'org');
  const t3 = path.join(root, 't3');
  const dataDir = path.join(t3, 'userdata');
  const threadId = '00000000-0000-4000-8000-000000000002';
  const environmentId = '00000000-0000-4000-8000-000000000003';
  const desktopId = `local_${threadId}`;
  await mkdir(path.join(cli, 'projects', 'fixture'), { recursive: true });
  await mkdir(org, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(cli, 'projects', 'fixture', `${id}.jsonl`), lines([assistant('m1', { input_tokens: 10, output_tokens: 2 })]));
  await writeFile(path.join(org, `${desktopId}.json`), JSON.stringify({ sessionId: desktopId, cliSessionId: id }));
  await writeFile(path.join(dataDir, 'environment-id'), environmentId);

  const index = new DatabaseSync(path.join(dataDir, 'statev2.sqlite'));
  try {
    index.exec('CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, deleted_at TEXT); CREATE TABLE orchestration_v2_projection_provider_threads (thread_id TEXT, driver TEXT, payload_json TEXT)');
    index.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, NULL)').run(threadId);
    const addReference = index.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?)');
    const ref = driver => JSON.stringify({ nativeThreadRef: { driver, nativeId: id, strength: 'strong' } });
    addReference.run(threadId, 'codex', ref('codex'));
    const collector = new MonitorCollector({ roots: { claude: cli, claudeDesktop: [catalog], t3 }, now: () => now });
    const targets = async () => conversationAppTargets((await collector.scan()).sessions.find(row => row.agent === 'claude'));
    assert.deepEqual((await targets()).map(target => target.id), ['claude']);

    addReference.run(threadId, 'claudeAgent', ref('claudeAgent'));
    assert.deepEqual((await targets()).map(target => target.id), ['claude', 't3']);
    await writeFile(path.join(org, 'local_duplicate.json'), JSON.stringify({ sessionId: 'local_duplicate', cliSessionId: id }));
    assert.deepEqual((await targets()).map(target => target.id), ['t3']);
  } finally { index.close(); }
});

test('Codex cumulative events replace previous totals; cache and reasoning are not added twice', () => {
  const state = newTranscript('codex', id);
  consumeCodex(state, codex('token_count', { info: { total_token_usage: usage() } }));
  consumeCodex(state, codex('token_count', { info: { total_token_usage: usage(200, 40) } }));
  consumeCodex(state, codex('token_count', { info: { total_token_usage: usage(200, 40) } }));
  const result = finalizeTranscript(state, { now });
  assert.equal(result.inputTokens, 200); assert.equal(result.outputTokens, 40); assert.equal(result.totalTokens, 240);
});

test('Codex usage records support the new format and ignore inherited foreign-thread records', () => {
  const state = newTranscript('codex', id);
  consumeCodex(state, { type: 'token_usage_record', timestamp: at(0), payload: { thread_id: id, response_id: 'r1', usage: usage(), thread_token_usage: usage(250, 50) } });
  consumeCodex(state, { type: 'token_usage_record', timestamp: at(0), payload: { thread_id: 'another-thread', response_id: 'r2', usage: usage(9000, 1000), thread_token_usage: usage(9000, 1000) } });
  assert.equal(finalizeTranscript(state, { now }).totalTokens, 300);
});

test('Codex explicit lifecycle, approval, resumption, completion and interruption determine state', () => {
  const state = newTranscript('codex', id);
  consumeCodex(state, codex('task_started'));
  assert.equal(finalizeTranscript(state, { now }).status, 'running');
  consumeCodex(state, codex('exec_approval_request'));
  assert.equal(finalizeTranscript(state, { now }).status, 'waiting');
  consumeCodex(state, codex('exec_command_begin'));
  assert.equal(finalizeTranscript(state, { now }).status, 'running');
  consumeCodex(state, codex('task_complete'));
  assert.equal(finalizeTranscript(state, { now }).status, 'done');
  consumeCodex(state, codex('turn_aborted'));
  assert.equal(finalizeTranscript(state, { now }).status, 'stopped');
});

test('unfinished historical work becomes unknown; a known completion remains completed', () => {
  const state = newTranscript('codex', id);
  consumeCodex(state, codex('task_started', {}, -ACTIVE_WINDOW_MS - 1));
  assert.equal(finalizeTranscript(state, { now }).status, 'unknown');
  consumeCodex(state, codex('task_complete', {}, -ACTIVE_WINDOW_MS - 1));
  assert.equal(finalizeTranscript(state, { now }).status, 'done');
});

test('Claude assistant chunks deduplicate by message id and count cache only once', () => {
  const state = newTranscript('claude', id);
  const first = { input_tokens: 20, output_tokens: 5, cache_read_input_tokens: 50, cache_creation_input_tokens: 30, iterations: [{ input_tokens: 999999 }] };
  consumeClaude(state, assistant('m1', first));
  consumeClaude(state, assistant('m1', { ...first, output_tokens: 10 }));
  const result = finalizeTranscript(state, { now });
  assert.equal(result.inputTokens, 100); assert.equal(result.outputTokens, 10); assert.equal(result.totalTokens, 110);
  assert.equal(result.cachedInputTokens, 50); assert.equal(result.cacheWriteTokens, 30);
});

test('partial Claude chunks recompute the total after merging input/output observations', () => {
  const state = newTranscript('claude', id);
  consumeClaude(state, assistant('m1', { input_tokens: 100, output_tokens: 1 }));
  consumeClaude(state, assistant('m1', { input_tokens: 0, output_tokens: 10 }));
  assert.equal(finalizeTranscript(state, { now }).totalTokens, 110);
});

test('subagent use is merged without double-counting a message copied in the parent', () => {
  const parent = newTranscript('claude', id), child = newTranscript('claude', 'child');
  const message = assistant('shared', { input_tokens: 100, output_tokens: 10 });
  consumeClaude(parent, message); consumeClaude(child, message);
  consumeClaude(child, assistant('child-only', { input_tokens: 5, output_tokens: 5 }));
  const result = finalizeTranscript(parent, { now, childStates: [child] });
  assert.equal(result.totalTokens, 120); assert.equal(result.subagentCount, 1);
});

test('Claude tool calls do not invent a running or permission-waiting state', () => {
  const state = newTranscript('claude', id);
  consumeClaude(state, assistant('m1', null, { stop: 'tool_use', content: [{ type: 'tool_use', id: 'tool1', name: 'Bash' }] }));
  assert.equal(finalizeTranscript(state, { now }).status, 'active');
  assert.equal(finalizeTranscript(state, { now: now + ACTIVE_WINDOW_MS + 1 }).status, 'unknown');
  consumeClaude(state, assistant('m2', null, { stop: 'tool_use', content: [{ type: 'tool_use', id: 'ask1', name: 'AskUserQuestion' }] }));
  assert.equal(finalizeTranscript(state, { now }).status, 'waiting');
  consumeClaude(state, { type: 'user', timestamp: at(0), message: { content: [{ type: 'tool_result', tool_use_id: 'ask1' }] } });
  assert.equal(finalizeTranscript(state, { now }).status, 'active');
});

test('native project/title metadata is kept independent from personal Todo names', () => {
  const state = newTranscript('codex', id); state.workspace = 'D:/Actual/Project';
  const result = finalizeTranscript(state, { now, metadata: { title: 'Native conversation', projectId: 'native-p1', projectName: 'Client Project', projectDirectory: 'D:/Actual', cwd: 'D:/Actual/Project' } });
  assert.equal(result.clientProjectId, 'native-p1'); assert.equal(result.clientProjectName, 'Client Project'); assert.equal(result.title, 'Native conversation');
  assert.equal(result.inputTokens, null); assert.equal(result.outputTokens, null);
});

test('JSONL reads appended bytes only and handles a partial UTF-8 record', async t => {
  const root = await temporary(t), file = path.join(root, 'session.jsonl');
  const text = Buffer.from(lines([{ type: 'custom-title', customTitle: '真实会话', sessionId: id }]));
  const split = text.indexOf(Buffer.from('真实')) + 1;
  await writeFile(file, text.subarray(0, split));
  const cursor = new JsonlCursor(() => newTranscript('claude', id), consumeClaude);
  await cursor.update(file); assert.equal(cursor.state.records, 0);
  await appendFile(file, text.subarray(split)); await cursor.update(file);
  assert.equal(cursor.state.title, '真实会话'); assert.equal(cursor.state.records, 1);
  await cursor.update(file); assert.equal(cursor.state.records, 1);
});

test('JSONL rotation, same-size rewrites and malformed lines do not duplicate old usage', async t => {
  const root = await temporary(t), file = path.join(root, 'session.jsonl');
  const cursor = new JsonlCursor(() => newTranscript('claude', id), consumeClaude);
  await writeFile(file, lines([assistant('m1', { input_tokens: 10, output_tokens: 10 })])); await cursor.update(file);
  await writeFile(file, lines([assistant('m2', { input_tokens: 20, output_tokens: 20 })])); await utimes(file, new Date(), new Date(Date.now() + 1000)); await cursor.update(file);
  assert.equal(finalizeTranscript(cursor.state, { now }).totalTokens, 40);
  await rename(file, `${file}.old`); await writeFile(file, '{broken}\n' + lines([assistant('m3', { input_tokens: 30, output_tokens: 30 })])); await cursor.update(file);
  const result = finalizeTranscript(cursor.state, { now }); assert.equal(result.totalTokens, 60); assert.equal(result.usagePartial, true);
});

test('oversized records are skipped and the next valid record can still be parsed', async t => {
  const root = await temporary(t), file = path.join(root, 'session.jsonl');
  const cursor = new JsonlCursor(() => newTranscript('claude', id), consumeClaude, { maxLineBytes: 1024 });
  await writeFile(file, JSON.stringify({ large: 'x'.repeat(2000) }) + '\n' + lines([assistant('m1', { input_tokens: 4, output_tokens: 6 })]));
  await cursor.update(file); assert.equal(cursor.state.oversized, 1); assert.equal(finalizeTranscript(cursor.state, { now }).totalTokens, 10);
});

test('collector discovers real layouts, excludes credentials, and ignores modification time for state', async t => {
  const root = await temporary(t), codexRoot = path.join(root, 'codex'), claudeRoot = path.join(root, 'claude');
  const codexDir = path.join(codexRoot, 'sessions/2026/11/17'), claudeDir = path.join(claudeRoot, 'projects/native-folder');
  await mkdir(codexDir, { recursive: true }); await mkdir(claudeDir, { recursive: true });
  const codexFile = path.join(codexDir, `rollout-${id}.jsonl`);
  await writeFile(codexFile, lines([{ type: 'session_meta', timestamp: at(-1000000), payload: { id, cwd: 'D:/Codex/Project' } }, codex('task_started', {}, -ACTIVE_WINDOW_MS - 1), codex('token_count', { info: { total_token_usage: usage() } }, -ACTIVE_WINDOW_MS - 1)]));
  await writeFile(path.join(claudeDir, `${id}.jsonl`), lines([assistant('m1', { input_tokens: 7, output_tokens: 3 }, { offset: -1000000 })]));
  const secret = path.join(claudeRoot, 'credentials.json'); await writeFile(secret, 'CANARY DO NOT READ');
  const collector = new MonitorCollector({ roots: { codex: codexRoot, claude: claudeRoot }, now: () => now });
  const first = await collector.scan(); assert.equal(first.sessions.length, 2);
  assert.equal(first.sessions.find(s => s.agent === 'codex').status, 'unknown');
  assert.equal(first.sessions.find(s => s.agent === 'claude').status, 'done');
  assert.equal(await readFile(secret, 'utf8'), 'CANARY DO NOT READ');
  await appendFile(codexFile, lines([codex('task_complete')])); const second = await collector.scan();
  assert.equal(second.sessions.find(s => s.agent === 'codex').status, 'done'); assert.equal(second.sessions.find(s => s.agent === 'codex').totalTokens, 120);
});

test('missing data sources return explicit diagnostics rather than demo conversations', async t => {
  const root = await temporary(t);
  const collector = new MonitorCollector({ roots: { codex: path.join(root, 'no-codex'), claude: path.join(root, 'no-claude') } });
  const snapshot = await collector.scan(); assert.equal(snapshot.sessions.length, 0); assert.ok(snapshot.sources.every(s => s.status === 'missing'));
});

test('Codex read-only native index preserves unsynced conversations without inventing usage or status', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const root = await temporary(t), codexRoot = path.join(root, 'codex'), claudeRoot = path.join(root, 'claude');
  await mkdir(codexRoot); await mkdir(claudeRoot);
  const file = path.join(codexRoot, 'state_5.sqlite');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT, project_id TEXT, model TEXT, has_user_event INTEGER, updated_at_ms INTEGER); CREATE TABLE projects (id TEXT, name TEXT); CREATE TABLE project_roots (project_id TEXT, path TEXT, position INTEGER)');
  db.prepare('INSERT INTO projects VALUES (?, ?)').run('client-project', 'Native Project Name');
  db.prepare('INSERT INTO project_roots VALUES (?, ?, ?)').run('client-project', 'D:/Native', 0);
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'An indexed native conversation', 'D:/Native/repo', 'client-project', 'actual-model', 1, now);
  db.close();
  const before = await readFile(file);
  const collector = new MonitorCollector({ roots: { codex: codexRoot, claude: claudeRoot }, now: () => now });
  const snapshot = await collector.scan(); const row = snapshot.sessions[0];
  assert.equal(row.title, 'An indexed native conversation'); assert.equal(row.clientProjectName, 'Native Project Name');
  assert.equal(row.indexOnly, true); assert.equal(row.status, 'unknown'); assert.equal(row.totalTokens, null);
  assert.equal(row.activeToday, true); assert.equal(row.todayUsage.totalTokens, null); assert.equal(snapshot.day, '2026-11-17');
  assert.equal(snapshot.sources[0].localConversations, 0); assert.equal(snapshot.sources[0].conversations, 1);
  assert.ok(before.equals(await readFile(file)));
});

test('background service refresh reads new records without exposing arbitrary file lookup', async t => {
  const root = await temporary(t), codexRoot = path.join(root, 'codex'), claudeRoot = path.join(root, 'claude');
  const dir = path.join(claudeRoot, 'projects/project'); await mkdir(dir, { recursive: true }); await mkdir(codexRoot);
  const file = path.join(dir, `${id}.jsonl`); await writeFile(file, lines([assistant('m1', { input_tokens: 10, output_tokens: 5 })]));
  const service = new MonitorService({ roots: { codex: codexRoot, claude: claudeRoot } });
  try {
    const first = await service.refresh(); assert.equal(first.sessions.length, 1); assert.equal(first.sessions[0].totalTokens, 15);
    assert.equal(service.getConversation('../../credentials.json'), null);
    await appendFile(file, lines([assistant('m2', { input_tokens: 20, output_tokens: 10 })]));
    const second = await service.refresh(); assert.equal(second.sessions[0].totalTokens, 45);
  } finally { await service.dispose(); }
});
