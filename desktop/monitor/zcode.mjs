import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { monitorDay } from './calendar.mjs';
import { cleanText, finalizeTranscript, newTranscript, noteTurn } from './parsers.mjs';

const time = value => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null;
const tokens = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const turnStates = new Map([
  ['running', ['running', '运行中']], ['started', ['running', '运行中']],
  ['completed', ['done', '本轮完成']], ['success', ['done', '本轮完成']],
  ['error', ['error', '执行异常']], ['failed', ['error', '执行异常']],
  ['cancelled', ['stopped', '执行停止']], ['canceled', ['stopped', '执行停止']],
]);

async function openIndex(root, parts) {
  let file = root;
  try {
    const directory = await lstat(file);
    if (!directory.isDirectory() || directory.isSymbolicLink()) return null;
    for (const [index, part] of parts.entries()) {
      file = path.join(file, part);
      const info = await lstat(file);
      if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) return null;
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try { db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150; BEGIN'); }
  catch (error) { db.close(); throw error; }
  return db;
}

function rows(db, table, required, optional = [], orderBy = '') {
  const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
  if (!required.every(field => columns.has(field))) return null;
  const fields = [...required, ...optional.map(field => columns.has(field) ? field : `NULL AS ${field}`)];
  return db.prepare(`SELECT ${fields.join(', ')} FROM ${table}${orderBy}`).iterate();
}

async function nativeProjects(root) {
  const db = await openIndex(root, ['v2', 'tasks-index.sqlite']);
  const tasks = new Map();
  if (!db) return tasks;
  try {
    const projects = new Map();
    for (const item of rows(db, 'projects', ['project_id', 'name'], ['deleted']) || []) {
      if (!item.deleted) projects.set(item.project_id, { projectId: item.project_id, projectName: cleanText(item.name, 100) });
    }
    for (const item of rows(db, 'project_roots', ['project_id', 'root_path'], ['is_primary']) || []) {
      const project = projects.get(item.project_id);
      if (project && (!project.projectDirectory || item.is_primary)) project.projectDirectory = item.root_path;
    }
    for (const item of rows(db, 'tasks', ['task_id'], ['project_id', 'title', 'workspace_path', 'updated_at', 'deleted', 'cli_deleted', 'archived']) || []) {
      const existing = tasks.get(item.task_id);
      if (existing && (existing.updated_at || 0) >= (item.updated_at || 0)) continue;
      tasks.set(item.task_id, { ...item, project: projects.get(item.project_id) });
    }
    return tasks;
  } finally { db.close(); }
}

function noteActivity(state, at) {
  if (at === null) return;
  state.updatedAt = Math.max(state.updatedAt ?? 0, at);
  state.activityDays.add(monitorDay(at));
}

function readRequests(db, transcripts) {
  const requests = rows(db, 'model_usage', ['id', 'session_id', 'input_tokens', 'output_tokens', 'started_at'], [
    'completed_at', 'provider_total_tokens', 'computed_total_tokens', 'reasoning_tokens',
    'cache_read_input_tokens', 'cache_creation_input_tokens', 'model_id',
  ]);
  if (!requests) return;
  for (const row of requests) {
    const entry = transcripts.get(row.session_id);
    if (!entry) continue;
    const { state } = entry;
    const requestAt = time(row.started_at);
    const requestDay = monitorDay(requestAt);
    const finishedAt = time(row.completed_at);
    noteActivity(state, finishedAt ?? requestAt);
    if (requestDay) state.activityDays.add(requestDay);
    const lastModelAt = finishedAt ?? requestAt ?? 0;
    if (row.model_id && lastModelAt >= entry.lastModelAt) {
      state.model = cleanText(row.model_id, 100);
      entry.lastModelAt = lastModelAt;
    }

    const input = tokens(row.input_tokens), output = tokens(row.output_tokens);
    const reported = tokens(row.provider_total_tokens) !== null || input > 0 || output > 0 || tokens(row.computed_total_tokens) > 0;
    if (!reported || input === null || output === null) {
      entry.partialDays.add(requestDay);
      continue;
    }
    state.responses.set(row.id, {
      inputTokens: input, outputTokens: output,
      totalTokens: input + output,
      cachedInputTokens: tokens(row.cache_read_input_tokens), cacheWriteTokens: tokens(row.cache_creation_input_tokens),
      reasoningTokens: tokens(row.reasoning_tokens), timestamp: requestAt, day: requestDay,
    });
  }
}

function readTurns(db, transcripts) {
  const turns = rows(db, 'turn_usage', ['session_id', 'status', 'started_at', 'completed_at'], [], ' ORDER BY coalesce(started_at, completed_at)');
  for (const row of turns || []) {
    const state = transcripts.get(row.session_id)?.state;
    if (!state) continue;
    const started = time(row.started_at), ended = time(row.completed_at);
    const result = turnStates.get(row.status);
    noteTurn(state, started ?? ended);
    noteActivity(state, ended ?? started);
    if (started) state.activityDays.add(monitorDay(started));
    if (!result) continue;
    const [status, label] = result;
    if (started) state.logs.push({ timestamp: new Date(started).toISOString(), title: '开始执行' });
    if (ended && status !== 'running') state.logs.push({ timestamp: new Date(ended).toISOString(), title: label });
    state.logs = state.logs.slice(-24);
    if (status === 'done' && ended) state.lastCompletedAt = Math.max(state.lastCompletedAt || 0, ended);
    state.status = status === 'running' && ended ? 'unknown' : status;
    state.statusAt = ended ?? started;
    state.statusReason = `ZCode 本地执行记录：${label}`;
    state.latest = label;
    state.startedAt = started;
    state.endedAt = status === 'running' ? null : ended;
  }
}

export async function collectZcode({ root, now }) {
  const file = path.join(root, 'cli/db/db.sqlite');
  const source = { id: 'zcode', name: 'ZCode', root, status: 'missing', conversations: 0, localConversations: 0, errors: [], malformed: 0, oversized: 0 };
  const sessions = [];
  let db;
  try {
    db = await openIndex(root, ['cli', 'db', 'db.sqlite']);
    if (!db) return { source, sessions };
    let tasks = new Map();
    try { tasks = await nativeProjects(root); }
    catch { source.errors.push('ZCode 项目索引暂时无法读取'); }
    const transcripts = new Map();
    const nativeSessions = rows(db, 'session', ['id'], ['title', 'directory', 'time_created', 'time_updated', 'time_deleted', 'time_archived', 'last_outcome']);
    if (!nativeSessions) throw new Error('Missing ZCode session index');
    for (const native of nativeSessions) {
      const task = tasks.get(native.id);
      if (native.time_deleted || task?.deleted || task?.cli_deleted || typeof native.id !== 'string' || !native.id) continue;
      const state = newTranscript('zcode', native.id);
      state.createdAt = time(native.time_created);
      transcripts.set(native.id, { native, task, state, lastModelAt: 0, partialDays: new Set() });
    }
    readRequests(db, transcripts);
    readTurns(db, transcripts);
    for (const { native, task, state, partialDays } of transcripts.values()) {
      if (state.status === 'unknown' && turnStates.has(native.last_outcome)) {
        const [status, label] = turnStates.get(native.last_outcome);
        if (status !== 'running') {
          state.status = status;
          state.statusReason = `ZCode 会话索引：${label}`;
          state.latest = label;
        }
      }
      const metadata = { ...task?.project, title: task?.title || native.title, cwd: native.directory || task?.workspace_path, archived: task?.archived || native.time_archived };
      const nativeUpdated = time(native.time_updated);
      if (nativeUpdated !== null) state.activityDays.add(monitorDay(nativeUpdated));
      const row = finalizeTranscript(state, { now, metadata, sourcePath: file });
      if (nativeUpdated !== null && nativeUpdated > (state.updatedAt ?? 0)) row.updatedAt = new Date(nativeUpdated).toISOString();
      row.usagePartial ||= partialDays.size > 0;
      for (const usage of Object.values(row.usageByDay)) {
        if (!partialDays.has(usage.day) && !partialDays.has(null)) continue;
        usage.usagePartial = true;
        if (usage.totalTokens === 0) for (const field of Object.keys(usage)) {
          if (field.endsWith('Tokens')) usage[field] = null;
        }
      }
      row.usageBasis = 'ZCode 本地模型请求用量；按请求开始日期统计，缓存与推理不重复相加';
      sessions.push(row);
    }
    source.conversations = source.localConversations = sessions.length;
    source.status = source.errors.length ? sessions.length ? 'partial' : 'error' : sessions.length ? 'ready' : 'empty';
  } catch {
    source.status = 'error';
    source.errors.push('ZCode 本地会话库暂时无法读取');
  } finally { db?.close(); }
  return { source, sessions };
}
