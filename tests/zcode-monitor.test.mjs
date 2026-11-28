import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';

const edge = Date.parse('2026-11-24T16:00:00Z');

test('ZCode shows native projects and counts independently recorded requests on their UTC+8 day', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-zcode-test-'));
  t.after(async () => {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('orbit-zcode-test-')) throw new Error('Invalid test cleanup path');
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(root, 'cli', 'db'), { recursive: true });
  await mkdir(path.join(root, 'v2'));
  const file = path.join(root, 'cli/db/db.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER, time_deleted INTEGER, last_outcome TEXT);
    CREATE TABLE model_usage (id TEXT PRIMARY KEY, session_id TEXT, started_at INTEGER, completed_at INTEGER, input_tokens INTEGER, output_tokens INTEGER, computed_total_tokens INTEGER, cache_read_input_tokens INTEGER, reasoning_tokens INTEGER, status TEXT);
    CREATE TABLE turn_usage (session_id TEXT, status TEXT, started_at INTEGER, completed_at INTEGER, input_tokens INTEGER, output_tokens INTEGER);
    INSERT INTO session VALUES ('local', 'D:/Work/project/source', 'CLI title', ${edge - 20000}, ${edge + 500}, NULL, 'completed');
    INSERT INTO session VALUES ('gone', 'D:/Removed', 'Deleted session', ${edge - 20000}, ${edge + 500}, ${edge + 600}, NULL);
    INSERT INTO session VALUES ('unknown', 'D:/No usage', 'No reported usage', ${edge - 20000}, ${edge + 500}, NULL, NULL);
    INSERT INTO model_usage VALUES ('before', 'local', ${edge - 10}, ${edge + 10}, 99, 10, 109, 50, 3, 'completed');
    INSERT INTO model_usage VALUES ('during', 'local', ${edge + 10}, ${edge + 100}, 60, 12, 72, 50, 3, 'completed');
    INSERT INTO model_usage VALUES ('undated', 'local', NULL, NULL, 15, 2, 17, 0, 0, 'completed');
    INSERT INTO model_usage VALUES ('no-response', 'unknown', ${edge + 10}, ${edge + 20}, 0, 0, 0, 0, 0, 'error');
    INSERT INTO turn_usage VALUES ('local', 'completed', ${edge - 20000}, ${edge + 100}, 174, 24);
    INSERT INTO turn_usage VALUES ('local', 'running', ${edge + 200}, NULL, 0, 0);
  `);
  db.close();
  const projectFile = path.join(root, 'v2/tasks-index.sqlite');
  const index = new DatabaseSync(projectFile);
  index.exec(`
    CREATE TABLE projects (project_id TEXT, name TEXT, deleted INTEGER);
    CREATE TABLE project_roots (project_id TEXT, root_path TEXT, is_primary INTEGER);
    CREATE TABLE tasks (task_id TEXT, project_id TEXT, title TEXT, workspace_path TEXT, updated_at INTEGER);
    INSERT INTO projects VALUES ('project-1', 'Desktop project', 0);
    INSERT INTO project_roots VALUES ('project-1', 'D:/Work/project', 1);
    INSERT INTO tasks VALUES ('local', 'project-1', 'Desktop title', 'D:/Work/project', ${edge + 500});
  `);
  index.close();

  const before = await readFile(file), projectBefore = await readFile(projectFile);
  let now = edge + 1000;
  const collector = new MonitorCollector({ roots: { zcode: root }, now: () => now });
  const snapshot = await collector.scan();
  assert.equal(snapshot.sources[0].status, 'ready');
  assert.equal(snapshot.sources[0].conversations, 2);
  const session = snapshot.sessions.find(row => row.nativeId === 'local');
  assert.equal(session.title, 'Desktop title');
  assert.equal(session.clientProjectId, 'project-1');
  assert.equal(session.clientProjectName, 'Desktop project');
  assert.equal(session.projectDirectory, 'D:/Work/project');
  assert.equal(session.workspace, 'D:/Work/project/source');
  assert.equal(session.inputTokens, 174);
  assert.equal(session.outputTokens, 24);
  assert.equal(session.totalTokens, 198);
  assert.equal(session.cachedInputTokens, 100);
  assert.equal(session.todayUsage.totalTokens, 72);
  assert.equal(session.todayUsage.usagePartial, true);
  assert.equal(session.status, 'running');
  assert.equal(session.lastCompletedAt, new Date(edge + 100).toISOString());
  assert.equal(snapshot.sessions.find(row => row.nativeId === 'unknown').totalTokens, null);
  assert.equal(snapshot.sessions.find(row => row.nativeId === 'unknown').todayUsage.totalTokens, null);
  assert.equal(snapshot.sessions.length, 2);
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readFile(projectFile), projectBefore);

  now += 360000;
  const refreshed = await collector.scan();
  assert.equal(refreshed.sessions.find(row => row.nativeId === 'local').status, 'unknown');
  assert.equal(refreshed.sessions.find(row => row.nativeId === 'local').totalTokens, 198);
});
