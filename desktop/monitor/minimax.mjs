import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { monitorDay } from './calendar.mjs';
import { JsonlCursor } from './jsonl.mjs';
import { addLog, cleanText, finalizeTranscript, newTranscript, noteTime, noteTurn, setStatus } from './parsers.mjs';

const agent = 'minimax';
const name = 'MiniMax Code';
const timestamp = value => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const safeId = value => typeof value === 'string' && /^[\w.-]{1,170}$/.test(value);
const terminalStates = new Map([['completed', ['done', '本轮完成']], ['failed', ['error', '执行异常']], ['aborted', ['stopped', '执行停止']]]);
const indexStates = new Map([['idle', ['idle', '空闲']], ['error', ['error', '执行异常']], ['interrupted', ['stopped', '执行中断']], ['aborted', ['stopped', '执行停止']], ['finished', ['done', '本轮完成']]]);
const columnsFor = (db, table) => new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));

async function ordinaryFile(root, parts) {
  let entry = root;
  try {
    for (const part of ['', ...parts]) {
      entry = path.join(entry, part);
      const info = await lstat(entry);
      if (info.isSymbolicLink() || !(part === parts.at(-1) ? info.isFile() : info.isDirectory())) return '';
    }
    return entry;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return '';
    throw error;
  }
}

function withDatabase(file, read) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150; BEGIN');
    return read(db);
  } finally { db.close(); }
}

function readCatalog(db) {
  const fields = ['session_id', 'title', 'status', 'archived', 'visibility', 'workspace_dir', 'project_workspace_dir', 'project_id', 'created_at_ms', 'updated_at_ms', 'history_relative_dir'];
  const columns = columnsFor(db, 'local_runtime_sessions');
  if (!columns.has('session_id')) throw new Error('MiniMax session index unavailable');
  const rows = db.prepare(`SELECT ${fields.filter(field => columns.has(field)).join(', ')} FROM local_runtime_sessions`).all()
    .filter(row => safeId(row.session_id) && row.visibility !== 'hidden');
  const projectColumns = columnsFor(db, 'local_runtime_projects');
  const projects = projectColumns.has('project_id') && projectColumns.has('workspace_dir')
    ? db.prepare(`SELECT project_id, workspace_dir, ${projectColumns.has('display_name') ? 'display_name' : 'NULL AS display_name'} FROM local_runtime_projects`).all() : [];
  const eventColumns = columnsFor(db, 'local_runtime_session_agent_state');
  const events = ['session_id', 'turn_id', 'terminal_outcome', 'updated_at_ms'].every(field => eventColumns.has(field))
    ? db.prepare('SELECT session_id, turn_id, terminal_outcome, updated_at_ms FROM local_runtime_session_agent_state').all() : [];
  return { rows, projects: new Map(projects.map(row => [row.project_id, row])), events: new Map(events.map(row => [row.session_id, row])) };
}

function historyParts(row) {
  const id = `session_${Buffer.from(row.session_id).toString('base64url').slice(0, 180)}`;
  let directory = row.history_relative_dir;
  const created = timestamp(row.created_at_ms);
  if (!directory && created) {
    const [date, clock] = new Date(created).toISOString().split('T');
    directory = `${date.replaceAll('-', '/')}/${clock.slice(0, -1).replace(/[:.]/g, '-')}-${id}`;
  }
  if (typeof directory !== 'string' || !/^\d{4}\/\d{2}\/\d{2}\/\d{2}-\d{2}-\d{2}-\d{3}-session_[\w-]{1,180}$/.test(directory) || !directory.endsWith(`-${id}`)) return null;
  return ['v2', 'sessions', ...directory.split('/'), 'messages.jsonl'];
}

function tokenUsage(value) {
  const input = count(value?.input), output = count(value?.output);
  const read = count(value?.cacheRead) ?? 0, write = count(value?.cacheWrite) ?? 0;
  if (input === null || output === null || !Number.isSafeInteger(input + output + read + write)) return null;
  return { inputTokens: input + read + write, outputTokens: output, totalTokens: input + output + read + write,
    cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: count(value.reasoning) };
}

function consumeMessage(state, record) {
  const message = record?.message;
  if (!['user', 'assistant', 'toolResult'].includes(message?.role)) return;
  state.records++;
  const at = timestamp(message.timestamp);
  if (at !== null && at >= (state.updatedAt ?? 0) && safeId(record.turn_id)) state.minimaxTurn = record.turn_id;
  noteTime(state, at);
  if (message.role === 'user') {
    noteTurn(state, at);
    if (!state.title && Array.isArray(message.content)) state.title = cleanText(message.content.filter(part => part?.type === 'text').map(part => part.text).join(' '), 100);
    addLog(state, at, '收到用户消息');
    return;
  }
  if (message.role === 'toolResult') {
    state.latest = '工具已返回';
    addLog(state, at, state.latest, message.toolName);
    return;
  }

  const usage = tokenUsage(message.usage);
  const response = typeof message.responseId === 'string' && message.responseId.length <= 256 && message.responseId;
  const key = response ? `response:${message.provider ?? ''}:${response}` : safeId(record.message_id) ? `message:${record.message_id}` : `record:${state.records}`;
  const previous = state.responses.get(key);
  if (usage && (!previous || (previous.timestamp === null && at !== null))) state.responses.set(key, { ...usage, timestamp: at, day: monitorDay(at) });
  if (!usage) (state.minimaxMissingUsage ??= new Set()).add(monitorDay(at));
  state.model = cleanText(message.model, 100) || state.model;
  const tools = Array.isArray(message.content) ? message.content.filter(part => part?.type === 'toolCall').map(part => part.name).filter(Boolean) : [];
  state.latest = tools.length ? '调用工具' : '助手已回复';
  addLog(state, at, state.latest, tools.join('、'));
}

function readUsageFallback(db, entries) {
  const columns = columnsFor(db, 'local_runtime_token_usage');
  if (!['id', 'session_id', 'framework_type', 'ts', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'].every(field => columns.has(field))) return;
  const query = db.prepare(`SELECT id, ts, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    ${columns.has('model') ? 'model' : 'NULL AS model'}, ${columns.has('reasoning_tokens') ? 'reasoning_tokens' : 'NULL AS reasoning_tokens'}
    FROM local_runtime_token_usage WHERE session_id = ? AND framework_type = 'pi-agent' ORDER BY ts, id`);
  for (const { state } of entries) {
    for (const row of query.iterate(state.nativeId)) {
      const usage = tokenUsage({ input: row.input_tokens, output: row.output_tokens, cacheRead: row.cache_read_tokens, cacheWrite: row.cache_write_tokens, reasoning: row.reasoning_tokens });
      if (!usage) continue;
      const at = timestamp(row.ts);
      state.responses.set(`usage:${row.id}`, { ...usage, timestamp: at, day: monitorDay(at) });
      state.model = cleanText(row.model, 100) || state.model;
      noteTime(state, at);
    }
  }
}

function applyLifecycle(state, indexed, event) {
  const at = timestamp(event?.updated_at_ms);
  const currentTurn = event && (!state.minimaxTurn || state.minimaxTurn === event.turn_id || at >= (state.updatedAt ?? 0));
  const terminal = currentTurn && terminalStates.get(event.terminal_outcome);
  if (terminal && at !== null) {
    const [status, label] = terminal;
    state.endedAt = at;
    setStatus(state, status, at, `${name} 记录了${label}`);
    addLog(state, at, label);
    state.latest = label;
    noteTime(state, at);
  } else if (indexed.status === 'started' && currentTurn && event.terminal_outcome == null && at !== null) {
    setStatus(state, 'running', at, `${name} 记录了本轮开始`);
    noteTime(state, at);
  } else if (indexStates.has(indexed.status)) {
    const [status, label] = indexStates.get(indexed.status);
    const indexAt = timestamp(indexed.updated_at_ms);
    setStatus(state, status, indexAt, `${name} 会话索引记录为${label}`);
    if (status !== 'idle') state.endedAt = indexAt;
  } else if (state.records && state.updatedAt !== null) setStatus(state, 'active', state.updatedAt, `${name} 有近期会话记录`);
  if (state.updatedAt === null) noteTime(state, timestamp(indexed.updated_at_ms));
}

export async function collectMiniMax({ root, cursors, retained, now, onProgress }) {
  const source = { id: agent, name, root, status: 'missing', conversations: 0, localConversations: 0, errors: [], malformed: 0, oversized: 0 };
  const entries = [];
  let projects, events;
  try {
    const index = await ordinaryFile(root, ['v2', 'sqlite', 'runtime-state.sqlite']);
    if (!index) return { source, sessions: [] };
    const catalog = withDatabase(index, readCatalog);
    ({ projects, events } = catalog);
    for (const [offset, indexed] of catalog.rows.entries()) {
      const parts = historyParts(indexed);
      let file = '', state = newTranscript(agent, indexed.session_id);
      try {
        file = parts ? await ordinaryFile(root, parts) : '';
        if (file) {
          let cursor = cursors.get(file);
          if (!cursor) {
            cursor = new JsonlCursor(() => newTranscript(agent, indexed.session_id), consumeMessage);
            cursors.set(file, cursor);
          }
          retained.add(file);
          const cached = await cursor.update(file);
          state = { ...cached, logs: [...cached.logs], activityDays: new Set(cached.activityDays) };
          if (!state.responses.size) state.responses = new Map();
        }
      } catch { source.errors.push('部分 MiniMax Code 会话日志暂时无法读取'); file = ''; }
      entries.push({ indexed, state, file });
      if ((offset + 1) % 5 === 0) onProgress({ agent, completed: offset + 1, total: catalog.rows.length });
    }

    // The usage table mirrors committed assistant messages. Use it only for
    // sessions with no usable message usage, never add it to the JSONL totals.
    const fallback = entries.filter(({ state }) => !state.responses.size);
    if (fallback.length) withDatabase(index, db => readUsageFallback(db, fallback));
  } catch { source.errors.push('MiniMax Code 本地索引暂时无法读取'); }

  const sessions = entries.map(({ indexed, state, file }) => {
    applyLifecycle(state, indexed, events.get(indexed.session_id));
    const project = projects.get(indexed.project_id);
    const row = finalizeTranscript(state, { now, sourcePath: file, metadata: {
      title: indexed.title, cwd: indexed.workspace_dir, archived: indexed.archived === 1,
      projectId: indexed.project_id == null ? null : String(indexed.project_id), projectName: project?.display_name,
      projectDirectory: project?.workspace_dir || indexed.project_workspace_dir,
    } });
    row.createdAt = timestamp(indexed.created_at_ms) ? new Date(indexed.created_at_ms).toISOString() : row.createdAt;
    row.usageBasis = 'MiniMax Code 本地模型用量，按消息去重并按记录日期统计，输入含缓存读取和写入';
    const missing = state.minimaxMissingUsage;
    if (missing?.size || [...state.responses.values()].some(usage => usage.day === null)) row.usagePartial = true;
    for (const day of missing ?? []) {
      const daily = row.usageByDay[day];
      if (!daily) continue;
      daily.usagePartial = true;
      if (daily.totalTokens === 0) for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens']) daily[field] = null;
    }
    row.indexOnly = !file;
    source.malformed += state.malformed;
    source.oversized += state.oversized;
    return row;
  });
  source.conversations = sessions.length;
  source.localConversations = sessions.filter(row => !row.indexOnly).length;
  source.status = source.errors.length || source.malformed || source.oversized ? sessions.length ? 'partial' : 'error' : sessions.length ? 'ready' : 'empty';
  source.errors = [...new Set(source.errors)];
  return { source, sessions };
}
