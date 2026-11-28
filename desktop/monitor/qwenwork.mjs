import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { monitorDay } from './calendar.mjs';
import { ACTIVE_WINDOW_MS, cleanText, finalizeTranscript, newTranscript, noteTurn } from './parsers.mjs';

const agent = 'qwenwork';
const nativeStates = new Map([
  ['running', 'running'],
  ['completed', 'done'],
  ['failed', 'error'],
  ['cancelled', 'stopped'],
  ['canceled', 'stopped'],
]);
const trajectoryLabels = new Map([
  ['user_input', '收到用户消息'],
  ['assistant_message', '助手回复'],
  ['tool_call', '调用工具'],
  ['tool_result', '工具结果'],
  ['turn_end', '本轮结束'],
]);
const cleanId = value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value) ? value : null;
const textField = value => typeof value === 'string' ? value : '';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function timestamp(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const time = value < 1e11 ? value * 1000 : value;
  return Number.isFinite(new Date(time).getTime()) ? time : null;
}

async function readLocalDatabase(root, parts, collect) {
  if (!root) return null;
  let file = root;
  try {
    let entry = await lstat(file);
    if (!entry.isDirectory() || entry.isSymbolicLink()) return null;
    for (const [index, part] of parts.entries()) {
      file = path.join(file, part);
      entry = await lstat(file);
      if (entry.isSymbolicLink() || !(index === parts.length - 1 ? entry.isFile() : entry.isDirectory())) return null;
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }

  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 150; BEGIN');
    return { file, rows: collect(db) };
  } finally {
    db.close();
  }
}

function readDesktop(db) {
  // The desktop index shares a database with unrelated settings. Extract only
  // the native task metadata and binding fields, not message or event payloads.
  const rows = db.prepare(`
    SELECT s.id, s.name AS title, c.name AS chatTitle, s.created_at AS createdAt,
           s.updated_at AS updatedAt, c.worktree_path AS worktree,
           c.deleted_at AS deletedAt, c.archived_at AS archivedAt,
           CASE WHEN json_valid(s.ext) THEN json_extract(s.ext, '$.engineSessionBindingV1.nativeSessionId') END AS engineId,
           CASE WHEN json_valid(c.ext) THEN json_extract(c.ext, '$.taskStatus') END AS status,
           CASE WHEN json_valid(c.ext) THEN json_extract(c.ext, '$.taskStatusUpdatedAt') END AS statusAt,
           lp.id AS localProjectId, lp.name AS localProjectName,
           CASE WHEN json_valid(lp.root_paths) THEN json_extract(lp.root_paths, '$[0]') END AS localProjectPath,
           p.id AS projectId, p.name AS projectName, p.path AS projectPath
      FROM sub_chats s JOIN chats c ON c.id = s.chat_id
      LEFT JOIN local_projects lp ON lp.id = c.local_project_id AND lp.deleted_at IS NULL
      LEFT JOIN projects p ON p.id = c.project_id
  `).all().filter(row => cleanId(row.id));
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_trajectory_log'").get()) return rows;
  const recent = db.prepare(`
    SELECT event_type AS type, occurred_at AS time FROM agent_trajectory_log
      WHERE sub_chat_id = ? AND event_type IN ('user_input', 'assistant_message', 'tool_call', 'tool_result', 'turn_end')
      ORDER BY occurred_at DESC, seq DESC LIMIT 24
  `);
  for (const row of rows) if (row.deletedAt == null) row.events = recent.all(row.id).reverse();
  return rows;
}

function noteTime(state, at) {
  if (at === null) return;
  state.createdAt = Math.min(state.createdAt ?? at, at);
  state.updatedAt = Math.max(state.updatedAt ?? at, at);
  state.activityDays.add(monitorDay(at));
}

function noteExecution(state, at) {
  if (at === null) return;
  noteTime(state, at);
  state.executionAt = Math.max(state.executionAt ?? at, at);
}

function addEvent(state, at, title, body = '') {
  state.logs.push({ timestamp: at === null ? null : new Date(at).toISOString(), title, body });
  if (state.logs.length > 24) state.logs.shift();
}

function usageFor(row) {
  const direct = count(row.input), output = count(row.output), read = count(row.cacheRead), write = count(row.cacheWrite);
  const reasoning = count(row.reasoning), total = count(row.total);
  if (total === null && direct === null && output === null) return null;
  const uncachedTotal = direct !== null && output !== null ? direct + output : null;
  const inclusive = total !== null && total === uncachedTotal;
  const input = inclusive ? direct : direct !== null && read !== null && write !== null ? direct + read + write : null;
  return {
    inputTokens: input, outputTokens: output, totalTokens: total ?? (input !== null && output !== null ? input + output : null),
    cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: reasoning,
  };
}

function readHarness(db) {
  const rows = new Map();
  for (const row of db.prepare(`
    SELECT id, directory, title, time_created AS createdAt, time_updated AS updatedAt,
           time_archived AS archivedAt
      FROM session
  `).iterate()) {
    if (!cleanId(row.id)) continue;
    const state = newTranscript(agent, row.id);
    state.createdAt = timestamp(row.createdAt);
    state.updatedAt = timestamp(row.updatedAt);
    rows.set(row.id, { ...row, state });
  }
  // The message projection has one record per model message. Its mirrored
  // event stream and session-level counters must not be added to it.
  for (const row of db.prepare(`
    SELECT id, session_id AS sessionId, time_created AS time, json_valid(data) AS valid,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.role') END AS role,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.finish') END AS finish,
           CASE WHEN json_valid(data) THEN json_type(data, '$.error') END AS errorType,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.time.completed') END AS completedAt,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.modelID') END AS model,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.input') = 'integer' THEN json_extract(data, '$.tokens.input') END END AS input,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.output') = 'integer' THEN json_extract(data, '$.tokens.output') END END AS output,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.total') = 'integer' THEN json_extract(data, '$.tokens.total') END END AS total,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.reasoning') = 'integer' THEN json_extract(data, '$.tokens.reasoning') END END AS reasoning,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.cache.read') = 'integer' THEN json_extract(data, '$.tokens.cache.read') END END AS cacheRead,
           CASE WHEN json_valid(data) THEN CASE WHEN json_type(data, '$.tokens.cache.write') = 'integer' THEN json_extract(data, '$.tokens.cache.write') END END AS cacheWrite
      FROM message ORDER BY time_created, id
  `).iterate()) {
    const state = rows.get(row.sessionId)?.state;
    if (!state) continue;
    if (!row.valid) { state.malformed++; continue; }
    const completed = timestamp(row.completedAt);
    const at = completed ?? timestamp(row.time);
    noteExecution(state, at);
    if (row.role === 'user') {
      noteTurn(state, at);
      addEvent(state, at, '收到用户消息');
      if (at === null || at < (state.statusAt ?? 0)) continue;
      state.startedAt = at;
      state.endedAt = null;
      state.status = 'active';
      state.statusAt = at;
      state.statusReason = '千问办公记录了用户消息，当前执行状态未确认';
      state.latest = '收到用户消息';
    } else if (row.role === 'assistant') {
      const usage = usageFor(row);
      if (usage) state.responses.set(row.id, { ...usage, timestamp: at, day: monitorDay(at) });
      else if (completed !== null && !row.errorType) state.malformed++;
      state.model = cleanText(textField(row.model), 100) || state.model;
      const done = completed !== null && row.finish === 'stop' && (!row.errorType || row.errorType === 'null');
      if (done) state.lastCompletedAt = Math.max(state.lastCompletedAt ?? completed, completed);
      addEvent(state, at, done ? '本轮完成' : '助手活动');
      if (at === null || at < (state.statusAt ?? 0)) continue;
      if (done) {
        state.status = 'done';
        state.statusAt = completed;
        state.endedAt = completed;
        state.statusReason = '千问办公引擎记录了本轮完成';
        state.latest = '本轮完成';
      } else {
        state.status = 'active';
        state.statusAt = at;
        state.endedAt = null;
        state.statusReason = '千问办公有近期助手活动，当前执行状态未确认';
        state.latest = '助手活动';
      }
    }
  }
  return rows;
}

function applyDesktop(state, row) {
  state.createdAt ??= timestamp(row.createdAt);
  const updatedAt = timestamp(row.updatedAt);
  if (updatedAt !== null) noteTime(state, updatedAt);
  const useTrajectoryLogs = state.logs.length === 0;
  for (const { type, time } of row.events || []) {
    const at = timestamp(time);
    noteExecution(state, at);
    if (useTrajectoryLogs) addEvent(state, at, trajectoryLabels.get(type));
  }

  const status = nativeStates.get(row.status);
  const at = timestamp(row.statusAt);
  if (status === 'done' && at !== null && state.status !== 'done') state.lastCompletedAt = Math.max(state.lastCompletedAt ?? at, at);
  if (status && at !== null && at >= (state.statusAt ?? 0)) {
    state.status = status;
    state.statusAt = at;
    state.endedAt = status === 'running' ? null : at;
    state.statusReason = '千问办公本地任务状态记录';
    state.latest = { running: '正在执行', done: '本轮完成', error: '任务失败', stopped: '任务已停止' }[status];
    noteExecution(state, at);
  }
}

function finalize(state, now, metadata, sourcePath, indexOnly) {
  if (['running', 'active'].includes(state.status) && (state.executionAt == null || now - state.executionAt > ACTIVE_WINDOW_MS || state.executionAt - now > 60000)) {
    state.status = 'unknown';
    state.statusReason = '近期没有可确认执行状态的本地记录';
    state.latest = '当前状态未知';
  }
  const session = finalizeTranscript(state, { now, metadata, sourcePath });
  session.indexOnly = indexOnly;
  session.usageBasis = '千问办公引擎按助手消息记录用量；输入含缓存读写，日期按消息完成时间，缺失时采用消息记录时间';
  return session;
}

export async function collectQwenwork({ root, desktopRoot, now = Date.now() }) {
  const errors = [];
  let desktop, harness;
  try { desktop = await readLocalDatabase(desktopRoot, ['data', 'agents.db'], readDesktop); }
  catch { errors.push('千问办公任务索引暂时无法读取'); }
  try { harness = await readLocalDatabase(root, ['.harness', 'flash-cli', 'qwenwork', 'qwenwork.db'], readHarness); }
  catch { errors.push('千问办公引擎记录暂时无法读取'); }
  const sessions = [], bound = new Set();
  const native = harness?.rows || new Map();
  const desktopRows = desktop?.rows || [];
  const bindingCounts = new Map();
  for (const row of desktopRows) if (cleanId(row.engineId)) bindingCounts.set(row.engineId, (bindingCounts.get(row.engineId) || 0) + 1);
  for (const row of desktopRows) {
    const engine = bindingCounts.get(row.engineId) === 1 ? native.get(row.engineId) : null;
    if (engine) bound.add(engine.id);
    if (row.deletedAt != null) continue;
    const state = engine?.state || newTranscript(agent, row.id);
    state.nativeId = row.id;
    applyDesktop(state, row);
    const projectDirectory = textField(row.localProjectPath) || textField(row.projectPath);
    const session = finalize(state, now, {
      title: textField(row.title) || textField(row.chatTitle) || textField(engine?.title),
      cwd: textField(engine?.directory) || textField(row.worktree) || projectDirectory,
      projectId: cleanId(row.localProjectId) || cleanId(row.projectId),
      projectName: cleanText(textField(row.localProjectName) || textField(row.projectName), 100),
      projectDirectory,
      archived: row.archivedAt != null,
    }, engine ? harness.file : desktop.file, !engine && !state.logs.length);
    sessions.push(session);
  }
  for (const entry of native.values()) {
    if (bound.has(entry.id)) continue;
    sessions.push(finalize(entry.state, now, {
      title: textField(entry.title), cwd: textField(entry.directory), archived: entry.archivedAt != null,
    }, harness.file, false));
  }
  const malformed = [...native.values()].reduce((total, row) => total + row.state.malformed, 0);
  const roots = [...new Set([desktop && desktopRoot, harness && root].filter(Boolean))];
  return {
    sessions,
    source: {
      id: agent, name: '千问办公', root: roots[0] || desktopRoot || root, roots,
      status: errors.length || malformed ? sessions.length ? 'partial' : 'error' : sessions.length ? 'ready' : roots.length ? 'empty' : 'missing',
      conversations: sessions.length, localConversations: sessions.filter(session => !session.indexOnly).length,
      malformed, oversized: 0, errors,
    },
  };
}
