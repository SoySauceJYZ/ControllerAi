import { JsonlCursor } from './jsonl.mjs';
import { addLog, cleanText, finalizeTranscript, newTranscript, noteTime, noteTurn, setStatus } from './parsers.mjs';
import { directoryEntries, keepUsage, localDirectory, modelUsage, nativeId, nativePath, nativeRows, readDatabase, smallFile, sourceResult, timestamp } from './native-sources.mjs';

const agent = 'copilot';
const name = 'GitHub Copilot';
const eventTypes = new Set(['session.start', 'session.title_changed', 'session.usage_record', 'assistant.usage', 'assistant.turn_start', 'assistant.turn_end',
  'assistant.message', 'user.message', 'session.error', 'session.interrupted', 'assistant.turn_cancelled', 'tool.execution_start']);

function consume(state, record) {
  if (!eventTypes.has(record?.type)) return;
  const { type, data = {} } = record;
  const at = timestamp(record.timestamp ?? data.startTime);
  state.records++;
  noteTime(state, at);
  if (type === 'session.start') { state.workspace ||= localDirectory(data.context?.cwd); return; }
  if (type === 'session.title_changed') { state.title = cleanText(data.title, 100) || state.title; return; }
  if (type === 'session.usage_record' || type === 'assistant.usage') {
    const usage = data.usage ?? data;
    const accounting = usage.accounting;
    if (accounting?.sourceSessionId && accounting.sourceSessionId !== state.nativeId) return;
    const id = accounting?.usageId || usage.apiCallId || record.id || `usage:${state.records}`;
    keepUsage(state, id, modelUsage(usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens, usage.reasoningTokens), at);
    state.model = cleanText(usage.responseModel || usage.model, 90) || state.model;
    return;
  }
  if (type === 'user.message') {
    noteTurn(state, at);
    if (!state.title && typeof data.content === 'string') state.title = cleanText(data.content, 100);
    return;
  }
  if (type === 'assistant.turn_start' && at !== null) {
    state.startedAt = at;
    state.endedAt = null;
    state.latest = '开始执行';
    setStatus(state, 'running', at, 'Copilot 记录了本轮开始');
    addLog(state, at, state.latest);
  } else if (type === 'assistant.turn_end' && at !== null && state.endedAt === null) {
    state.endedAt = at;
    state.latest = '本轮完成';
    setStatus(state, 'done', at, 'Copilot 记录了本轮结束');
    addLog(state, at, state.latest);
  } else if (['session.error', 'session.interrupted', 'assistant.turn_cancelled'].includes(type) && at !== null) {
    const status = type === 'session.error' ? 'error' : 'stopped';
    state.endedAt = at;
    state.latest = status === 'error' ? '执行异常' : '执行中断';
    setStatus(state, status, at, `Copilot 记录了${state.latest}`);
    addLog(state, at, state.latest);
  } else if (type === 'tool.execution_start' || type === 'assistant.message') {
    state.latest = type === 'tool.execution_start' ? '调用工具' : '助手回复';
    addLog(state, at, state.latest, type === 'tool.execution_start' ? data.toolName : undefined);
  }
}

function workspaceFields(text) {
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    const pair = /^(name|cwd|created_at|updated_at):[ \t]+(.+?)\s*$/.exec(line);
    if (!pair) continue;
    let value = pair[2];
    if (value.startsWith('"')) { try { value = JSON.parse(value); } catch { continue; } }
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replaceAll("''", "'");
    if (typeof value === 'string' && value !== 'null' && !/^[>|!&*]/.test(value)) fields[pair[1]] = value;
  }
  return fields;
}

function applyStore(db, entries) {
  const catalog = nativeRows(db, 'sessions', ['id'], ['cwd', 'summary', 'created_at', 'updated_at']);
  for (const row of catalog?.iterate() ?? []) {
    if (!nativeId(row.id)) continue;
    const entry = entries.get(row.id) ?? { state: newTranscript(agent, row.id), local: {} };
    entry.local = { ...row, ...entry.local, name: entry.local.name || row.summary };
    entries.set(row.id, entry);
  }
  const fallback = new Set([...entries.values()].filter(entry => !entry.state.responses.size).map(entry => entry.state.nativeId));
  if (!fallback.size) return;
  const usage = nativeRows(db, 'assistant_usage_events', ['id', 'session_id', 'input_tokens', 'output_tokens', 'created_at'], ['event_id', 'model', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens']);
  for (const row of usage?.iterate() ?? []) {
    if (!fallback.has(row.session_id)) continue;
    const state = entries.get(row.session_id).state;
    const at = timestamp(row.created_at);
    keepUsage(state, row.event_id ?? row.id, modelUsage(row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_write_tokens, row.reasoning_tokens), at);
    noteTime(state, at);
    state.model = cleanText(row.model, 90) || state.model;
  }
}

export async function collectCopilot({ roots, now, cursors, retained }) {
  const root = roots.copilot;
  if (!root) return null;
  const errors = [], entries = new Map();
  let malformed = 0, oversized = 0, available = false;
  try {
    const dirs = await directoryEntries(root, ['session-state']);
    available = dirs.length > 0;
    for (const dir of dirs.filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && nativeId(entry.name))) {
      try {
        const location = ['session-state', dir.name];
        const file = await nativePath(root, [...location, 'events.jsonl']);
        const local = workspaceFields(await smallFile(root, [...location, 'workspace.yaml']));
        if (!file && !Object.keys(local).length) continue;
        let state = newTranscript(agent, dir.name);
        if (file) {
          retained.add(file);
          let cursor = cursors.get(file);
          if (!cursor) {
            cursor = new JsonlCursor(() => newTranscript(agent, dir.name), consume);
            cursors.set(file, cursor);
          }
          const cached = await cursor.update(file);
          state = { ...cached, responses: new Map(cached.responses), activityDays: new Set(cached.activityDays) };
          malformed += state.malformed;
          oversized += state.oversized;
        }
        entries.set(dir.name, { state, file, local });
      } catch { errors.push('部分 Copilot 会话日志暂时无法读取'); }
    }
    const store = await nativePath(root, ['session-store.db']);
    if (store) { available = true; readDatabase(store, db => applyStore(db, entries)); }
  } catch { errors.push('Copilot 本地会话索引暂时无法读取'); }

  const sessions = [...entries.values()].map(({ state, local, file }) => {
    if (state.updatedAt === null) noteTime(state, timestamp(local.updated_at));
    state.createdAt = timestamp(local.created_at) ?? state.createdAt;
    const session = finalizeTranscript(state, { now, metadata: { cwd: localDirectory(local.cwd), title: local.name }, sourcePath: file || '' });
    session.indexOnly = !file;
    session.usagePartial ||= [...state.responses.values()].some(usage => !usage.day);
    session.usageBasis = 'GitHub Copilot 本地请求用量，缓存和推理作为明细展示';
    return session;
  });
  return sourceResult(agent, name, root, available, sessions, { errors, malformed, oversized });
}
