import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';
import { clientProjectFor, sessionsForPeriod, sessionsWithAgentUsage, tokenUsageFor, usageMetricFor } from '../src/monitor-data.js';

const midnight = Date.parse('2026-11-25T16:00:00Z');
const completedId = 'a00000000000000000000001';
const runningId = 'a00000000000000000000002';
const removedId = 'a00000000000000000000003';
const unrelatedId = 'a00000000000000000000004';
const row = (offset, component, event, data) => `${new Date(midnight + offset).toISOString()} [info] ${component} ${event} ${JSON.stringify(data)}\n`;
const title = '[trae-chat-core] [RealtimeEventService]';
const explicitStart = '[trae-chat-core] [StreamDomainService]';
const explicitEnd = '[trae-chat-core] [DoneHandler]';

test('TRAE reads allowlisted renderer events, attributes status by event time, and leaves Tokens unknown', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'controller-trae-'));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^controller-trae-/);
    return rm(root, { recursive: true, force: true });
  });
  const cn = path.join(root, 'Trae CN');
  const solo = path.join(root, 'TRAE SOLO CN');
  const logPath = path.join('logs', '20261125T235900', 'window1', 'renderer.log');
  const cnLog = path.join(cn, logPath);
  const soloLog = path.join(solo, logPath);
  await mkdir(path.dirname(cnLog), { recursive: true });
  await mkdir(path.dirname(soloLog), { recursive: true });
  const database = path.join(cn, 'ModularData', 'ai-agent', 'database.db');
  await mkdir(path.dirname(database), { recursive: true });
  await writeFile(database, 'fixture private database');

  const log = [
    row(-3000, title, 'Project updated: ungrouped', { local_project_id: 'native-workspace', project_id: 'project-alias', name: '真实项目' }),
    row(-2000, title, 'Session fetched:', { chat_session_id: completedId, title: '真实会话', created_at: midnight - 3000,
      updated_at: midnight - 3000, local_project_id: 'native-workspace', workspace_path: 'file:///D:/Work/My%20App/worktree', main_folder: 'D:/Work/My App', status: 3 }),
    row(-1000, explicitStart, 'Stream started', { sessionId: completedId, userMessageId: 'user-a' }),
    row(3000, explicitEnd, 'Stream done event received', { sessionId: completedId, status: 'completed', agentMessageId: 'answer-a' }),
    row(5000, explicitStart, 'Stream started', { sessionId: runningId, userMessageId: 'user-b' }),
    row(6000, '[RealtimeInitService][local]', 'Handle event: session_created', { chat_session_id: removedId, title: '已删除', created_at: midnight + 6000 }),
    row(7000, '[RealtimeInitService][local]', 'Handle event: session_deleted', { chat_session_id: removedId }),
    row(8000, '[OtherComponent]', 'Stream done event received', { sessionId: unrelatedId, status: 'completed' }),
  ].join('');
  await writeFile(cnLog, log);
  await writeFile(soloLog, row(3100, explicitEnd, 'Stream done event received', { sessionId: completedId, status: 'completed', agentMessageId: 'answer-a' }));
  let now = midnight + 9000;
  const collector = new MonitorCollector({ roots: { traeCn: cn, traeSoloCn: solo }, now: () => now });
  const snapshot = await collector.scan();
  assert.equal(snapshot.sources[0].status, 'ready');
  assert.deepEqual(snapshot.sources[0].roots, [cn, solo]);
  assert.equal(snapshot.sessions.length, 2);
  const completed = snapshot.sessions.find(session => session.nativeId === completedId);
  assert.equal(completed.title, '真实会话');
  assert.equal(completed.workspace, String.raw`D:\Work\My App\worktree`);
  assert.equal(clientProjectFor(completed).name, '真实项目');
  assert.equal(completed.status, 'done');
  assert.equal(completed.sourcePath, cnLog);
  assert.equal(completed.sourceLabel, 'TRAE CN');
  assert.equal(completed.lastCompletedAt, new Date(midnight + 3000).toISOString());
  assert.equal(completed.logs.filter(event => event.title === '本轮完成').length, 1);
  assert.deepEqual(completed.activeDays, ['2026-11-25', '2026-11-26']);
  assert.equal(completed.todayUsage.totalTokens, null);
  assert.equal(snapshot.sessions.find(session => session.nativeId === runningId).status, 'running');
  const today = sessionsForPeriod(snapshot.sessions, 'today', snapshot.day);
  assert.equal(today.length, 2);
  assert.equal(tokenUsageFor(today).total, null);
  assert.equal(completed.turns, 1);
  assert.equal(sessionsWithAgentUsage(today).length, 2);
  const metric = usageMetricFor(today);
  assert.equal(metric.kind, 'turns');
  assert.equal(metric.value, 1);
  assert.equal(await readFile(cnLog, 'utf8'), log);
  assert.equal(await readFile(database, 'utf8'), 'fixture private database');

  now = midnight + 6 * 60 * 1000;
  await appendFile(cnLog, row(6 * 60 * 1000 - 1000, title, 'Session updated: update native-workspace', { chat_session_id: runningId, title: '后来改名', updated_at: now - 1000 }));
  const updated = (await collector.scan()).sessions.find(session => session.nativeId === runningId);
  assert.equal(updated.title, '后来改名');
  assert.equal(updated.status, 'unknown');
});
