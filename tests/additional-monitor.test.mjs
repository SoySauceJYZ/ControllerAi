import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, appendFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { consumeDsh, consumeWorkbuddy, consumeKimi, newTranscript, finalizeTranscript } from '../desktop/monitor/parsers.mjs';
import { ZstdJsonlCursor } from '../desktop/monitor/zstd-jsonl.mjs';
import { MonitorCollector, defaultRoots } from '../desktop/monitor/collector.mjs';
import { sessionsForPeriod, sessionsWithAgentUsage, hasRecordedUsage } from '../src/monitor-data.js';

const now = Date.parse('2026-11-17T08:00:00Z'), yesterday = now - 86400000;
const dsh = (type, data = {}, time = now) => ({ type, time, data });
const dshReply = (id, time = now, output = 20) => dsh('assistant/message', { turn: 1, step: 1, message: { id, role: 'assistant', content: [{ type: 'text', text: 'Synthetic reply' }] }, usage: { inputTokens: 10, outputTokens: output, cacheReadTokens: 50, cacheWriteTokens: 5 } }, time);
const jsonl = records => records.map(record => JSON.stringify(record)).join('\n') + '\n';
const compressed = records => zstdCompressSync(Buffer.from(jsonl(records)));
const finish = state => finalizeTranscript(state, { now });
const wire = (type, payload = {}, time = now) => ({ timestamp: time / 1000, message: { type, payload } });
const kimiUsage = { input_other: 10, input_cache_read: 50, input_cache_creation: 5, output: 20 };
const v2Reply = (id, time = now) => ({ type: 'agent.message.appended', time, message: { message: { role: 'assistant', content: [{ type: 'text', text: 'Synthetic reply' }] }, meta: { messageId: id, model: { provider: 'kimi', model: 'fixture-model' }, usage: { inputOther: 10, inputCacheRead: 50, inputCacheCreation: 5, output: 20 } } } });
async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-additional-test-'));
  t.after(async () => { if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('orbit-additional-test-')) throw new Error('Invalid cleanup'); await rm(root, { recursive: true, force: true }); });
  return root;
}

test('DSH adds uncached/cache input once, deduplicates replies and excludes historical daily usage', () => {
  const state = newTranscript('dsh', 'session');
  [dshReply('old', yesterday), dshReply('new'), dshReply('new', now, 30)].forEach(record => consumeDsh(state, record));
  const row = finish(state);
  assert.equal(row.inputTokens, 130); assert.equal(row.outputTokens, 50); assert.equal(row.totalTokens, 180);
  assert.equal(row.todayUsage.totalTokens, 95); assert.equal(row.todayUsage.cachedInputTokens, 50);
});

test('DSH lifecycle and inherited timestamps do not turn old consumption into a new branch', () => {
  const state = newTranscript('dsh', 'session');
  consumeDsh(state, { type: 'session', id: 'branch', cwd: 'D:/Fixture', createdAt: now, parentSession: 'old' });
  consumeDsh(state, dshReply('inherited', yesterday));
  consumeDsh(state, dsh('turn/start', { turn: 1 })); assert.equal(finish(state).status, 'running');
  consumeDsh(state, dshReply('own')); consumeDsh(state, dsh('turn/end', { reason: { kind: 'completed' } }));
  assert.equal(finish(state).status, 'done'); assert.equal(finish(state).totalTokens, 85);
});

test('all concatenated DSH zstd frames are read, and an appended partial frame is retried exactly once', async t => {
  const root = await temporary(t), file = path.join(root, 'session.v4.jsonl.zstd');
  const header = compressed([{ type: 'session', id: 'session', cwd: 'D:/Fixture', createdAt: now }]);
  const reply = compressed([dshReply('new')]);
  await writeFile(file, Buffer.concat([header, reply.subarray(0, reply.length - 4)]));
  const cursor = new ZstdJsonlCursor(() => newTranscript('dsh', 'session'), consumeDsh);
  await cursor.update(file); assert.equal(finish(cursor.state).totalTokens, null); assert.equal(cursor.offset, header.length);
  await appendFile(file, reply.subarray(reply.length - 4)); await cursor.update(file);
  assert.equal(finish(cursor.state).totalTokens, 85); assert.equal(cursor.state.malformed, 0);
  await cursor.update(file); assert.equal(finish(cursor.state).totalTokens, 85);
  await appendFile(file, compressed([dshReply('other')])); await cursor.update(file); assert.equal(finish(cursor.state).totalTokens, 170);
});

test('compressed rewrites reset old usage and damaged frames do not hide later records', async t => {
  const root = await temporary(t), file = path.join(root, 'session.v4.jsonl.zstd');
  const cursor = new ZstdJsonlCursor(() => newTranscript('dsh', 'session'), consumeDsh);
  await writeFile(file, Buffer.concat([compressed([dshReply('one')]), Buffer.from('broken-frame'), compressed([dshReply('two')])]));
  await cursor.update(file); assert.equal(finish(cursor.state).totalTokens, 170); assert.ok(cursor.state.malformed > 0);
  await writeFile(file, compressed([dshReply('replacement')])); await cursor.update(file); assert.equal(finish(cursor.state).totalTokens, 85); assert.equal(cursor.state.malformed, 0);
});

test('WorkBuddy tool/message copies share a model message and cached prompt is not charged again', () => {
  const state = newTranscript('workbuddy', 'session');
  const providerData = { messageId: 'model-message', rawUsage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 80 }, usage: { inputTokens: 100, outputTokens: 20 } };
  for (const id of ['tool1', 'tool2', 'assistant']) consumeWorkbuddy(state, { type: 'function_call', id, timestamp: new Date(now).toISOString(), sessionId: 'session', cwd: 'D:/Fixture', providerData });
  const row = finish(state); assert.equal(row.totalTokens, 120); assert.equal(row.inputTokens, 100); assert.equal(row.cachedInputTokens, 80); assert.equal(row.todayUsage.totalTokens, 120);
});

test('Kimi legacy repeated StatusUpdate and late message IDs cannot duplicate a step', () => {
  const state = newTranscript('kimi', 'session');
  [wire('TurnBegin', { user_input: 'Synthetic task' }), wire('StepBegin', { n: 1 }), wire('StatusUpdate', { token_usage: kimiUsage }), wire('StatusUpdate', { token_usage: kimiUsage, message_id: 'late-id' }), wire('TurnEnd')].forEach(record => consumeKimi(state, record));
  assert.equal(finish(state).totalTokens, 85); assert.equal(finish(state).status, 'done');
  consumeKimi(state, wire('ApprovalRequest')); assert.equal(finish(state).status, 'waiting');
});

test('Kimi v2 records count agent messages once, ignore context mirrors, and honor turn outcome', () => {
  const state = newTranscript('kimi', 'session');
  const reply = v2Reply('model-message');
  [v2Reply('old', yesterday), { type: 'agent.turn.started', time: now, turnId: 1 }, reply, reply, { ...reply, type: 'context.append_message' }, { type: 'agent.turn.ended', time: now, turnId: 1, outcome: 'done' }].forEach(record => consumeKimi(state, record));
  assert.equal(finish(state).totalTokens, 170); assert.equal(finish(state).todayUsage.totalTokens, 85); assert.equal(finish(state).status, 'done');
  consumeKimi(state, { type: 'forked', time: now }); consumeKimi(state, v2Reply('branch-only'));
  assert.equal(finish(state).totalTokens, 85);
});

test('collector merges Kimi v2 child agents under their native workspace and reads only declared session paths', async t => {
  const root = await temporary(t), sessionRoot = path.join(root, 'sessions/native-project/session_fixture');
  await mkdir(path.join(sessionRoot, 'agents/main'), { recursive: true }); await mkdir(path.join(sessionRoot, 'agents/child'), { recursive: true });
  await writeFile(path.join(root, 'projects.json'), JSON.stringify({ projects: { 'native-project': { root: 'D:/Native/Fixture', name: 'Fixture' } } }));
  await writeFile(path.join(sessionRoot, 'state.json'), JSON.stringify({ title: 'Native title' }));
  await writeFile(path.join(sessionRoot, 'agents/main/wire.jsonl'), jsonl([v2Reply('shared')]));
  await writeFile(path.join(sessionRoot, 'agents/child/wire.jsonl'), jsonl([v2Reply('shared'), v2Reply('child')]));
  const collector = new MonitorCollector({ roots: { kimi: root }, now: () => now }); const snapshot = await collector.scan();
  assert.equal(snapshot.sessions.length, 1); const row = snapshot.sessions[0];
  assert.equal(row.workspace, 'D:/Native/Fixture'); assert.equal(row.clientProjectId, 'native-project'); assert.equal(row.title, 'Native title'); assert.equal(row.totalTokens, 170); assert.equal(row.subagentCount, 1);
});

test('collector recognizes Kimi CLI metadata hashes without guessing directory names', async t => {
  const root = await temporary(t), workspace = 'D:/Native/Fixture', hash = createHash('md5').update(workspace).digest('hex'), dir = path.join(root, 'sessions', hash, 'fixture');
  await mkdir(dir, { recursive: true }); await writeFile(path.join(root, 'kimi.json'), JSON.stringify({ work_dirs: [{ path: workspace }] }));
  await writeFile(path.join(dir, 'wire.jsonl'), jsonl([wire('TurnBegin', { user_input: 'Synthetic task' }), wire('StepBegin', { n: 1 }), wire('StatusUpdate', { token_usage: kimiUsage })]));
  const snapshot = await new MonitorCollector({ roots: { kimi: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].workspace, workspace); assert.equal(snapshot.sessions[0].totalTokens, 85);
});

test('native WorkBuddy SQLite supplies titles/status while context-window usage never becomes consumed tokens', async t => {
  const root = await temporary(t), dir = path.join(root, 'projects/native'); await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'session.jsonl'), jsonl([{ type: 'message', role: 'user', timestamp: new Date(now).toISOString(), sessionId: 'session', cwd: 'D:/Fixture', content: 'Synthetic task' }]));
  const { DatabaseSync } = await import('node:sqlite'); const file = path.join(root, 'workbuddy.db'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE sessions (id TEXT, cwd TEXT, title TEXT, custom_title TEXT, status TEXT, updated_at INTEGER); CREATE TABLE session_usage (session_id TEXT, used INTEGER, size INTEGER, credit_json TEXT)');
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?)').run('session', 'D:/Fixture', 'Native title', '', 'completed', now);
  db.prepare('INSERT INTO session_usage VALUES (?,?,?,?)').run('session', 99999, 200000, '{"credits":99999}'); db.close();
  const before = await readFile(file);
  const snapshot = await new MonitorCollector({ roots: { workbuddy: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].title, 'Native title'); assert.equal(snapshot.sessions[0].status, 'done'); assert.equal(snapshot.sessions[0].totalTokens, null); assert.ok(before.equals(await readFile(file)));
});

test('Antigravity summary-only records preserve native projects and unknown tokens instead of fabricated totals', async t => {
  const root = await temporary(t), { DatabaseSync } = await import('node:sqlite'), file = path.join(root, 'conversation_summaries.db'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, last_modified_time TEXT, workspace_uris TEXT, killed INTEGER)');
  db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?)').run('native-id', 'Synthetic conversation', new Date(now).toISOString(), '["file:///D:/Native/Fixture"]', 0); db.close();
  const before = await readFile(file); const snapshot = await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].workspace, 'D:/Native/Fixture'); assert.equal(snapshot.sessions[0].activeToday, true); assert.equal(snapshot.sessions[0].totalTokens, null); assert.equal(snapshot.sessions[0].status, 'unknown'); assert.ok(before.equals(await readFile(file)));
});

test('client visibility follows daily or all-time recorded usage and retains unknown peers within a visible client', () => {
  const rows = [
    { agent: 'codex', totalTokens: 10, activeToday: true, todayUsage: { day: '2026-11-17', totalTokens: 0, inputTokens: 0, outputTokens: 0 } },
    { agent: 'claude', totalTokens: null }, { agent: 'dsh', totalTokens: 0 },
    { agent: 'kimi', totalTokens: null, inputTokens: 50 }, { agent: 'kimi', totalTokens: null },
  ];
  assert.deepEqual(sessionsWithAgentUsage(rows).map(row => row.agent), ['codex', 'kimi', 'kimi']);
  assert.deepEqual(sessionsWithAgentUsage(sessionsForPeriod(rows, 'today', '2026-11-17')), []);
  assert.equal(hasRecordedUsage([{ totalTokens: null, inputTokens: 50 }]), true);
  assert.equal(hasRecordedUsage([{ totalTokens: null }]), false);
});

test('new source defaults are explicit directories and injectable empty sources never access unrelated roots', async t => {
  const root = await temporary(t), roots = defaultRoots({ DSH_HOME: root, WORKBUDDY_HOME: root, ANTIGRAVITY_HOME: root, KIMI_SHARE_DIR: root, KIMI_WORK_HOME: root }, root);
  assert.equal(roots.dsh, root); assert.equal(roots.kimi, root);
  const snapshot = await new MonitorCollector({ roots: { dsh: path.join(root, 'missing') }, now: () => now }).scan();
  assert.equal(snapshot.sources.length, 1); assert.equal(snapshot.sources[0].status, 'missing'); assert.equal(snapshot.sessions.length, 0);
});
