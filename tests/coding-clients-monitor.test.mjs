import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';
import { hasRecordedUsage, sessionsForPeriod, usageMetricFor } from '../src/monitor-data.js';

const midnight = Date.parse('2026-11-25T16:00:00Z');
const at = offset => new Date(midnight + offset).toISOString();
const now = () => midnight + 600_000;
const jsonl = records => records.map(value => JSON.stringify(value)).join('\n') + '\n';
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'controller-coding-clients-'));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^controller-coding-clients-/);
    return rm(root, { recursive: true, force: true });
  });
  return root;
}

test('OpenCode reads native project grouping and counts mirrored requests once in their event day', async t => {
  const root = await fixture(t);
  const file = path.join(root, 'opencode.db');
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE session (id TEXT, title TEXT, directory TEXT, project_id TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE project (id TEXT, name TEXT, worktree TEXT);
      CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
      CREATE TABLE session_message (id TEXT, session_id TEXT, time_created INTEGER, type TEXT, data TEXT);
      INSERT INTO session VALUES ('ses_main', '真实会话', 'D:/Worktree', 'project-a', ${midnight - 10}, ${midnight + 20});
      INSERT INTO project VALUES ('project-a', '原生项目', 'D:/Project');`);
    const data = JSON.stringify({ role: 'assistant', time: { completed: midnight + 5 }, tokens: { input: 90, output: 10,
      reasoning: 4, cache: { read: 6, write: 0 } }, finish: 'stop' });
    db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run('msg_a', 'ses_main', midnight - 1, data);
    db.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?)').run('msg_a', 'ses_main', midnight - 1, 'assistant', data);
  } finally { db.close(); }
  const { sessions: [session] } = await new MonitorCollector({ roots: { opencode: root }, now }).scan();
  assert.equal(session.title, '真实会话');
  assert.equal(session.clientProjectName, '原生项目');
  assert.equal(session.workspace, String.raw`D:\Worktree`);
  assert.equal(session.status, 'done');
  assert.equal(session.totalTokens, 110);
  assert.equal(session.todayUsage.totalTokens, 110);
  assert.equal(session.usageByDay['2026-11-25'].totalTokens, 0);
});

test('Copilot prefers request events over the usage projection and ignores inherited accounting', async t => {
  const root = await fixture(t);
  const folder = path.join(root, 'session-state', 'copilot-session');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, 'events.jsonl');
  const event = (type, data, offset) => ({ type, data, timestamp: at(offset) });
  const usage = { inputTokens: 60, outputTokens: 15, cacheReadTokens: 55, reasoningTokens: 3, accounting: { usageId: 'req1', sourceSessionId: 'copilot-session' } };
  const original = jsonl([
    event('assistant.turn_start', { turnId: 'turn1' }, 10),
    event('session.usage_record', { usage }, 11),
    event('assistant.usage', { usage }, 12),
    event('session.usage_record', { usage: { ...usage, accounting: { usageId: 'fork', sourceSessionId: 'other' } } }, 13),
    event('assistant.turn_end', { turnId: 'turn1' }, 20),
  ]);
  await writeFile(file, original);
  await writeFile(path.join(folder, 'workspace.yaml'), 'name: "Copilot 会话"\ncwd: D:/Work\n');
  const db = new DatabaseSync(path.join(root, 'session-store.db'));
  try {
    db.exec(`CREATE TABLE assistant_usage_events (id INTEGER, session_id TEXT, input_tokens INTEGER, output_tokens INTEGER, created_at TEXT);
      INSERT INTO assistant_usage_events VALUES (1, 'copilot-session', 1000, 1000, '${at(10)}');`);
  } finally { db.close(); }
  const { sessions: [session] } = await new MonitorCollector({ roots: { copilot: root }, now }).scan();
  assert.equal(session.title, 'Copilot 会话');
  assert.equal(session.totalTokens, 75);
  assert.equal(session.todayUsage.totalTokens, 75);
  assert.equal(session.status, 'done');
  assert.equal(await readFile(file, 'utf8'), original);
});

test('Cursor resolves the native workspace and excludes context estimates from usage', async t => {
  const root = await fixture(t);
  const global = path.join(root, 'User', 'globalStorage'), project = path.join(root, 'User', 'workspaceStorage', 'local-project');
  await mkdir(global, { recursive: true });
  await mkdir(project, { recursive: true });
  const db = new DatabaseSync(path.join(global, 'state.vscdb'));
  try {
    db.exec('CREATE TABLE cursorDiskKV (key TEXT, value TEXT)');
    const insert = db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)');
    insert.run('composerData:cursor-session', JSON.stringify({ composerId: 'cursor-session', name: 'Cursor 会话', status: 'aborted',
      createdAt: midnight + 1, lastUpdatedAt: midnight + 10, fullConversationHeadersOnly: [{ bubbleId: 'bubble' }], contextTokensUsed: 1000 }));
    insert.run('bubbleId:cursor-session:bubble', JSON.stringify({ type: 2, tokenCount: { inputTokens: 400, outputTokens: 100 } }));
  } finally { db.close(); }
  const index = new DatabaseSync(path.join(project, 'state.vscdb'));
  try {
    index.exec('CREATE TABLE ItemTable (key TEXT, value TEXT)');
    index.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('composer.composerData', JSON.stringify({ allComposers: [{ composerId: 'cursor-session' }] }));
  } finally { index.close(); }
  await writeFile(path.join(project, 'workspace.json'), JSON.stringify({ folder: 'file:///D:/My%20Project' }));
  const { sessions: [session] } = await new MonitorCollector({ roots: { cursor: root }, now }).scan();
  assert.equal(session.status, 'stopped');
  assert.equal(session.workspace, String.raw`D:\My Project`);
  assert.equal(session.todayUsage.totalTokens, null);
  assert.equal(session.totalTokens, null);
});

test('Qwen Code and Qoder use their native log locations, outcomes and recorded usage', async t => {
  const root = await fixture(t);
  const qwencode = path.join(root, '.qwen'), qoderCn = path.join(root, '.qoder-cn');
  const qwenLogs = path.join(qwencode, 'projects', '项目', 'chats'), qoderLogs = path.join(qoderCn, 'projects', 'project-a', 'transcript');
  await mkdir(qwenLogs, { recursive: true });
  await mkdir(qoderLogs, { recursive: true });
  await writeFile(path.join(qwenLogs, 'qwen-session.jsonl'), jsonl([
    { type: 'user', sessionId: 'qwen-session', cwd: 'D:/Qwen', timestamp: at(1), message: { parts: [{ text: 'Qwen 任务' }] } },
    { type: 'assistant', sessionId: 'qwen-session', uuid: 'qwen-message', timestamp: at(3), usageMetadata: {
      promptTokenCount: 80, candidatesTokenCount: 10, thoughtsTokenCount: 5, totalTokenCount: 95, cachedContentTokenCount: 70,
    } },
    { type: 'system', subtype: 'turn_result', sessionId: 'qwen-session', systemPayload: { state: 'completed', startedAt: midnight + 1, endedAt: midnight + 4 } },
  ]));
  await writeFile(path.join(qoderLogs, 'qoder-session.jsonl'), jsonl([
    { type: 'user', sessionId: 'qoder-session', cwd: 'D:/Qoder', timestamp: at(1), message: { content: 'Qoder 任务' } },
    { type: 'assistant', sessionId: 'qoder-session', timestamp: at(5), message: { content: [{ type: 'text', text: '结果' }], credits: 90 } },
    { type: 'progress', sessionId: 'qoder-session', timestamp: at(6), data: { type: 'hook_progress', hookEvent: 'Stop' } },
  ]));
  await writeFile(path.join(qoderLogs, '..', 'qoder-cli-session.jsonl'), jsonl([
    { type: 'assistant', sessionId: 'qoder-cli-session', timestamp: at(7), message: { id: 'qoder-model-message', usage: {
      input_tokens: 100, output_tokens: 12, cache_read_input_tokens: 25, cache_creation_input_tokens: 5,
    } } },
  ]));
  const snapshot = await new MonitorCollector({ roots: { qwencode, qoderCn }, now }).scan();
  const qwen = snapshot.sessions.find(row => row.nativeId === 'qwen-session');
  const qoder = snapshot.sessions.find(row => row.nativeId === 'qoder-session');
  assert.equal(qwen.agent, 'qwencode');
  assert.equal(qwen.todayUsage.totalTokens, 95);
  assert.equal(qwen.status, 'done');
  assert.equal(qoder.sourceLabel, 'Qoder CN');
  assert.equal(qoder.status, 'done');
  assert.equal(qoder.totalTokens, null);
  assert.equal(qoder.credits, 90);
  assert.equal(qoder.turns, 1);
  assert.equal(usageMetricFor([qoder]).kind, 'credits');
  assert.equal(snapshot.sessions.find(row => row.nativeId === 'qoder-cli-session').todayUsage.totalTokens, 142);
});

test('Qoder zero-token messages show native credits, and the metric falls back tokens → credits → turns', async t => {
  const root = await fixture(t);
  const qoderCn = path.join(root, '.qoder-cn');
  const logs = path.join(qoderCn, 'projects', 'project-b');
  await mkdir(logs, { recursive: true });
  await writeFile(path.join(logs, 'qoder-credits.jsonl'), jsonl([
    { type: 'user', sessionId: 'qoder-credits', cwd: 'D:/Qoder', timestamp: at(1), message: { content: '你好' } },
    { type: 'assistant', sessionId: 'qoder-credits', timestamp: at(2), message: { id: 'msg-1', content: [{ type: 'text', text: '你好！' }],
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, credits: 7.394424928 } } },
    { type: 'assistant', sessionId: 'qoder-credits', timestamp: at(3), message: { id: 'msg-1', content: [{ type: 'text', text: '你好！' }],
      usage: { input_tokens: 0, output_tokens: 0, credits: 7.394424928 } } },
  ]));
  await writeFile(path.join(logs, 'qoder-turns.jsonl'), jsonl([
    { type: 'user', sessionId: 'qoder-turns', cwd: 'D:/Qoder', timestamp: at(1), message: { content: '第一问' } },
    { type: 'user', sessionId: 'qoder-turns', cwd: 'D:/Qoder', timestamp: at(2), message: { content: '第二问' } },
  ]));
  const snapshot = await new MonitorCollector({ roots: { qoderCn }, now }).scan();
  const credits = snapshot.sessions.find(row => row.nativeId === 'qoder-credits');
  assert.equal(credits.totalTokens, 0);
  assert.equal(credits.credits, 7.394424928);
  assert.equal(credits.creditsByDay['2026-11-26'], 7.394424928);
  assert.equal(credits.turns, 1);
  const metric = usageMetricFor([credits]);
  assert.equal(metric.kind, 'credits');
  assert.equal(hasRecordedUsage([credits]), true);
  const turns = snapshot.sessions.find(row => row.nativeId === 'qoder-turns');
  assert.equal(turns.totalTokens, null);
  assert.equal(turns.credits, null);
  assert.equal(turns.turns, 2);
  assert.equal(usageMetricFor([turns]).kind, 'turns');
  assert.equal(hasRecordedUsage([turns]), true);
  assert.equal(hasRecordedUsage([{ totalTokens: null, credits: null, turns: null }]), false);
  const today = sessionsForPeriod(snapshot.sessions, 'today', snapshot.day);
  assert.equal(today.length, 2);
  assert.equal(today.find(row => row.nativeId === 'qoder-credits').credits, 7.394424928);
  assert.equal(today.find(row => row.nativeId === 'qoder-turns').turns, 2);
  assert.equal(usageMetricFor([{ totalTokens: 5, inputTokens: 3, outputTokens: 2, credits: 90, turns: 1 }]).kind, 'tokens');
});
