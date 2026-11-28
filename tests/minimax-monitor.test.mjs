import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultRoots, MonitorCollector } from '../desktop/monitor/collector.mjs';
import { sessionsForPeriod, sessionsWithAgentUsage } from '../src/monitor-data.js';

const midnight = Date.parse('2026-11-25T16:00:00Z');
const record = (id, responseId, at, input, output) => ({
  message_id: id, turn_id: 'turn-1', message: { role: 'assistant', timestamp: at, provider: 'minimax', model: 'MiniMax', responseId,
    usage: { input, output, cacheRead: 5, cacheWrite: 1 }, content: [{ type: 'toolCall', name: 'read' }] },
});
const jsonl = records => records.map(value => JSON.stringify(value)).join('\n') + '\n';

test('MiniMax Code collects native projects, deduplicates usage, and only trusts dated execution records', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'controller-minimax-'));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^controller-minimax-/);
    return rm(root, { recursive: true, force: true });
  });
  const relative = `2026/11/25/15-59-59-000-session_${Buffer.from('test-session').toString('base64url')}`;
  const history = path.join(root, 'v2', 'sessions', relative);
  await mkdir(history, { recursive: true });
  await mkdir(path.join(root, 'v2', 'sqlite'));
  const database = path.join(root, 'v2', 'sqlite', 'runtime-state.sqlite');
  const db = new DatabaseSync(database);
  try {
    db.exec(`
      CREATE TABLE local_runtime_sessions (session_id TEXT PRIMARY KEY, title TEXT, status TEXT, visibility TEXT,
        workspace_dir TEXT, project_workspace_dir TEXT, project_id INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER, history_relative_dir TEXT);
      CREATE TABLE local_runtime_projects (project_id INTEGER, workspace_dir TEXT, display_name TEXT);
      CREATE TABLE local_runtime_session_agent_state (session_id TEXT, turn_id TEXT, terminal_outcome TEXT, updated_at_ms INTEGER);
      CREATE TABLE local_runtime_token_usage (id INTEGER PRIMARY KEY, session_id TEXT, framework_type TEXT, model TEXT, ts INTEGER,
        input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, reasoning_tokens INTEGER);
      INSERT INTO local_runtime_projects VALUES (7, 'D:/Code/Project', '原生项目');
      INSERT INTO local_runtime_sessions VALUES
        ('test-session', '原生会话标题', 'idle', 'visible', 'D:/Code/Project/worktree', NULL, 7, ${midnight - 1000}, ${midnight + 3000}, '${relative}'),
        ('index-only', '仅有用量表', 'started', 'visible', 'D:/Other', NULL, NULL, ${midnight + 1000}, ${midnight + 2000}, '../../other'),
        ('hidden', '内部会话', 'idle', 'hidden', 'D:/Other', NULL, NULL, ${midnight + 1000}, ${midnight + 2000}, NULL);
      INSERT INTO local_runtime_session_agent_state VALUES
        ('test-session', 'turn-1', 'completed', ${midnight + 3000}),
        ('index-only', 'turn-2', NULL, ${midnight + 1000});
      INSERT INTO local_runtime_token_usage VALUES
        (1, 'test-session', 'pi-agent', 'MiniMax', ${midnight + 100}, 20, 4, 5, 1, 0),
        (2, 'index-only', 'pi-agent', 'MiniMax', ${midnight + 1000}, 100, 10, 15, 0, 0);
    `);
  } finally { db.close(); }
  const source = path.join(history, 'messages.jsonl');
  const fixture = jsonl([
    record('message-a', 'response-a', midnight - 200, 10, 2),
    record('message-b', 'response-b', midnight + 100, 20, 4),
    record('message-b-copy', 'response-b', midnight + 100, 20, 4),
    record('message-c', 'response-c', null, 30, 6),
  ]);
  await writeFile(source, fixture);
  const nativeBefore = await readFile(database);
  let now = midnight + 4000;
  const collector = new MonitorCollector({ roots: { minimax: root }, now: () => now });
  const snapshot = await collector.scan();
  assert.equal(snapshot.sources[0].localConversations, 1);
  assert.equal(snapshot.sources[0].status, 'ready');
  assert.deepEqual(snapshot.sessions.map(row => row.nativeId), ['test-session', 'index-only']);
  const [session, fallback] = snapshot.sessions;
  assert.equal(session.clientProjectId, '7');
  assert.equal(session.clientProjectName, '原生项目');
  assert.equal(session.projectDirectory, 'D:/Code/Project');
  assert.equal(session.workspace, 'D:/Code/Project/worktree');
  assert.equal(session.sourcePath, source);
  assert.equal(session.title, '原生会话标题');
  assert.equal(session.totalTokens, 90);
  assert.equal(session.status, 'done');
  assert.equal(session.lastCompletedAt, new Date(midnight + 3000).toISOString());
  assert.equal(session.usageByDay['2026-11-25'].totalTokens, 18);
  assert.equal(session.todayUsage.totalTokens, 30);
  assert.equal(session.todayUsage.usagePartial, true);
  assert.equal(fallback.todayUsage.totalTokens, 125);
  assert.equal(fallback.status, 'running');
  assert.equal(fallback.sourcePath, '');
  assert.equal(fallback.indexOnly, true);
  assert.equal(sessionsWithAgentUsage(sessionsForPeriod(snapshot.sessions, 'today', snapshot.day)).length, 2);
  assert.equal(await readFile(source, 'utf8'), fixture);
  assert.deepEqual(await readFile(database), nativeBefore);

  now = midnight + 10 * 60_000;
  await appendFile(source, jsonl([record('message-d', 'response-d', midnight + 3100, 4, 1)]));
  const updated = await collector.scan();
  const ready = updated.sessions.find(row => row.nativeId === 'test-session');
  assert.equal(ready.todayUsage.totalTokens, 41);
  assert.equal(ready.logs.filter(log => log.title === '本轮完成').length, 1);
  assert.equal(updated.sessions.find(row => row.nativeId === 'index-only').status, 'unknown');
});

test('MiniMax Code honors its official data directory override', () => {
  const home = path.join(os.tmpdir(), 'controller-mini-home');
  assert.equal(defaultRoots({}, home).minimax, path.join(home, '.minimax'));
  assert.equal(defaultRoots({ MINIMAX_DATA_DIR: '~/mini-now', MAVIS_DATA_DIR: '~/mini-old' }, home).minimax, path.join(home, 'mini-now'));
  assert.equal(defaultRoots({ MAVIS_DATA_DIR: '~/mini-old' }, home).minimax, path.join(home, 'mini-old'));
});
