import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { collectQwenwork } from '../desktop/monitor/qwenwork.mjs';

const now = Date.parse('2026-11-25T16:05:00.000Z');
const beforeMidnight = Date.parse('2026-11-25T15:59:59.000Z');
const afterMidnight = Date.parse('2026-11-25T16:00:01.000Z');

async function fixture(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'orbit-qwenwork-test-'));
  let desktop, harness;
  t.after(async () => {
    desktop?.close();
    harness?.close();
    assert.equal(path.dirname(base), os.tmpdir());
    assert.match(path.basename(base), /^orbit-qwenwork-test-/);
    await rm(base, { recursive: true, force: true });
  });
  const root = path.join(base, 'home');
  const desktopRoot = path.join(base, 'desktop');
  const nativeDirectory = path.join(root, '.harness', 'flash-cli', 'qwenwork');
  await mkdir(nativeDirectory, { recursive: true });
  await mkdir(path.join(desktopRoot, 'data'), { recursive: true });
  desktop = new DatabaseSync(path.join(desktopRoot, 'data', 'agents.db'));
  harness = new DatabaseSync(path.join(nativeDirectory, 'qwenwork.db'));
  desktop.exec(`
    CREATE TABLE chats (id TEXT PRIMARY KEY, name TEXT, worktree_path TEXT, deleted_at INTEGER,
      archived_at INTEGER, ext TEXT, local_project_id TEXT, project_id TEXT);
    CREATE TABLE sub_chats (id TEXT PRIMARY KEY, chat_id TEXT, name TEXT, created_at INTEGER, updated_at INTEGER, ext TEXT);
    CREATE TABLE local_projects (id TEXT PRIMARY KEY, name TEXT, root_paths TEXT, deleted_at INTEGER);
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, path TEXT);
    CREATE TABLE agent_trajectory_log (sub_chat_id TEXT, seq INTEGER, event_type TEXT, occurred_at INTEGER, payload BLOB);
    INSERT INTO local_projects VALUES ('local', 'Native project', '["D:/Fixture/Project"]', NULL);
    INSERT INTO projects VALUES ('fallback', 'Fallback', 'D:/Fixture/Fallback');
  `);
  harness.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER,
      time_updated INTEGER, time_archived INTEGER, tokens_input INTEGER, tokens_output INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE event (id TEXT PRIMARY KEY, aggregate_id TEXT, type TEXT, data TEXT);
  `);

  function addDesktop(id, { nativeId = null, status = null, statusAt = afterMidnight, updatedAt = now, deletedAt = null } = {}) {
    const chat = `chat-${id}`;
    const ext = JSON.stringify({ taskStatus: status, taskStatusUpdatedAt: statusAt / 1000 });
    desktop.prepare("INSERT INTO chats VALUES (?, ?, 'D:/Fixture/Task', ?, NULL, ?, 'local', 'fallback')").run(chat, 'Display name', deletedAt, ext);
    const binding = JSON.stringify({ engineSessionBindingV1: { nativeSessionId: nativeId } });
    desktop.prepare('INSERT INTO sub_chats VALUES (?, ?, ?, ?, ?, ?)').run(id, chat, `Desktop task ${id}`, beforeMidnight / 1000, updatedAt / 1000, binding);
  }

  function addNative(id) {
    harness.prepare("INSERT INTO session VALUES (?, 'D:/Fixture/Engine', 'Engine title', ?, ?, NULL, 90000, 90000)").run(id, beforeMidnight, now);
  }

  function addMessage(id, session, { at = beforeMidnight, completion = afterMidnight, finish = 'stop', counters, role = 'assistant' } = {}) {
    harness.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run(id, session, at, JSON.stringify({
      role, finish, time: { completed: completion }, tokens: counters, modelID: 'fixture-model',
    }));
  }

  return { desktop, harness, addDesktop, addNative, addMessage, scan: () => collectQwenwork({ root, desktopRoot, now }) };
}

test('QwenWork matches the engine binding, uses UTC+8 completion dates, and counts each assistant record once', async t => {
  const { harness, addDesktop, addNative, addMessage, scan } = await fixture(t);
  addDesktop('sub', { nativeId: 'engine-a', status: 'completed' });
  addDesktop('unmetered', { status: 'completed' });
  addNative('engine-a');
  const counters = { input: 100, output: 20, total: 155, reasoning: 1, cache: { read: 30, write: 5 } };
  addMessage('old', 'engine-a', { completion: beforeMidnight, finish: 'tool-calls', counters });
  addMessage('current', 'engine-a', { counters });
  harness.prepare("INSERT INTO event VALUES ('mirror', 'engine-a', 'message.updated.1', ?)").run(JSON.stringify({ tokens: counters }));

  const result = await scan();
  assert.equal(result.source.status, 'ready');
  assert.equal(result.source.conversations, 2);
  const row = result.sessions.find(session => session.id === 'qwenwork:sub');
  assert.equal(row.title, 'Desktop task sub');
  assert.equal(row.clientProjectName, 'Native project');
  assert.equal(row.projectDirectory, 'D:/Fixture/Project');
  assert.equal(row.workspace, 'D:/Fixture/Engine');
  assert.equal(row.model, 'fixture-model');
  assert.equal(row.status, 'done');
  assert.equal(row.lastCompletedAt, new Date(afterMidnight).toISOString());
  assert.equal(row.totalTokens, 310);
  assert.equal(row.todayUsage.totalTokens, 155);
  assert.equal(row.todayUsage.inputTokens, 135);
  assert.equal(row.todayUsage.cachedInputTokens, 30);
  assert.equal(row.todayUsage.cacheWriteTokens, 5);
  assert.equal(row.todayUsage.reasoningTokens, 1);
  assert.match(row.sourcePath, /qwenwork\.db$/);
  const unmetered = result.sessions.find(session => session.id === 'qwenwork:unmetered');
  assert.equal(unmetered.totalTokens, null);
  assert.equal(unmetered.todayUsage.totalTokens, null);
});

test('QwenWork ignores stale index-only running states and keeps undated usage out of today', async t => {
  const { addDesktop, addNative, addMessage, scan } = await fixture(t);
  addDesktop('old-running', { status: 'running', statusAt: beforeMidnight - 60_000 });
  addDesktop('deleted', { nativeId: 'deleted-engine', status: 'completed', deletedAt: now });
  addNative('deleted-engine');
  addNative('unbound');
  const counters = { input: 15, output: 3, total: 18, cache: { read: 8, write: 0 } };
  addMessage('undated', 'unbound', { at: null, completion: null, counters });

  const { sessions } = await scan();
  assert.deepEqual(sessions.map(row => row.nativeId), ['old-running', 'unbound']);
  assert.equal(sessions[0].status, 'unknown');
  assert.equal(sessions[0].lastCompletedAt, null);
  assert.equal(sessions[1].inputTokens, 15);
  assert.equal(sessions[1].totalTokens, 18);
  assert.equal(sessions[1].todayUsage.totalTokens, null);
  assert.equal(sessions[1].todayUsage.usagePartial, true);
});
