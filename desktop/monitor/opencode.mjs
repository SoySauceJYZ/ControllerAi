import path from 'node:path';
import { addLog, cleanText, finalizeTranscript, newTranscript, noteTime, noteTurn, setStatus } from './parsers.mjs';
import { columnsFor, count, keepUsage, localDirectory, modelUsage, nativeId, nativePath, nativeRows, parseObject, readDatabase, sourceResult, timestamp } from './native-sources.mjs';

const agent = 'opencode';
const name = 'OpenCode';

function readMessages(db, table, entries) {
  const columns = columnsFor(db, table);
  if (!['id', 'session_id', 'time_created', 'data'].every(field => columns.has(field)) || table === 'session_message' && !columns.has('type')) return;
  // Read only the transcript tables and project/session indexes from the client database.
  const type = table === 'session_message' ? 'type' : "json_extract(data, '$.role')";
  for (const row of db.prepare(`SELECT id, session_id, time_created, ${type} AS kind,
    json_extract(data, '$.time.completed') AS completed, json_extract(data, '$.tokens') AS tokens,
    json_extract(data, '$.modelID') AS model_v1, json_extract(data, '$.model.id') AS model_v2,
    json_extract(data, '$.finish') AS finish, json_extract(data, '$.error.name') AS error
    FROM ${table} WHERE json_valid(data) AND ${type} IN ('user','prompt','assistant','idle','compaction')`).iterate()) {
    const entry = entries.get(row.session_id);
    if (entry && nativeId(row.id)) entry.messages.set(row.id, row);
  }
}

function readSessions(db, file, now) {
  const catalog = nativeRows(db, 'session', ['id', 'directory', 'time_created', 'time_updated'], ['project_id', 'parent_id', 'title', 'time_archived']);
  if (!catalog) throw new Error('OpenCode session schema unavailable');
  const projectRows = nativeRows(db, 'project', ['id', 'worktree'], ['name']);
  const projects = new Map((projectRows?.all() ?? []).map(row => [row.id, row]));
  const entries = new Map(catalog.all().filter(row => nativeId(row.id)).map(row => [row.id, { row, messages: new Map() }]));
  // The newer projection can mirror existing message IDs after migration.
  readMessages(db, 'message', entries);
  readMessages(db, 'session_message', entries);
  return [...entries.values()].map(({ row, messages }) => {
    const state = newTranscript(agent, row.id);
    const created = timestamp(row.time_created);
    const project = row.project_id === 'global' ? null : projects.get(row.project_id);
    let complete = true;
    let statusAt = 0;
    const history = [...messages.values()].sort((a, b) => (timestamp(a.completed ?? a.time_created) ?? 0) - (timestamp(b.completed ?? b.time_created) ?? 0));
    for (const event of history) {
      const started = timestamp(event.time_created), ended = timestamp(event.completed);
      if (row.parent_id && created !== null && started !== null && started < created) continue;
      noteTime(state, started);
      noteTime(state, ended);
      const at = ended ?? started;
      if (['user', 'prompt'].includes(event.kind)) noteTurn(state, at);
      if (event.kind === 'assistant' || event.kind === 'compaction') {
        const tokens = parseObject(event.tokens);
        const input = count(tokens?.input), output = count(tokens?.output);
        const read = count(tokens?.cache?.read), write = count(tokens?.cache?.write), reasoning = count(tokens?.reasoning);
        const usage = input === null || output === null ? null : modelUsage(input + (read ?? 0) + (write ?? 0), output + (reasoning ?? 0), read, write, reasoning);
        if (usage) keepUsage(state, event.id, usage, ended ?? started);
        else if (ended !== null && event.kind === 'assistant') complete = false;
        state.model = cleanText(event.model_v1 || event.model_v2, 90) || state.model;
      }
      if (at === null || at < statusAt) continue;
      statusAt = at;
      if (event.error) {
        const status = /abort/i.test(event.error) ? 'stopped' : 'error';
        state.endedAt = at;
        setStatus(state, status, at, status === 'stopped' ? 'OpenCode 记录了请求中断' : 'OpenCode 记录了请求异常');
        state.latest = status === 'stopped' ? '执行中断' : '执行异常';
        addLog(state, at, state.latest);
      } else if (event.kind === 'idle' || event.finish === 'stop' && ended !== null) {
        state.endedAt = at;
        setStatus(state, event.kind === 'idle' && state.status !== 'done' ? 'idle' : 'done', at,
          event.kind === 'idle' ? 'OpenCode 记录了会话空闲' : 'OpenCode 记录了正常回复结束');
        state.latest = event.kind === 'idle' ? '会话空闲' : '本轮回复完成';
        addLog(state, at, state.latest);
      } else if (event.kind === 'assistant' && started !== null || ['user', 'prompt'].includes(event.kind) && started !== null) {
        if (['user', 'prompt'].includes(event.kind)) { state.startedAt = at; state.endedAt = null; }
        setStatus(state, 'active', at, 'OpenCode 有近期请求记录');
        state.latest = event.kind === 'assistant' ? '收到模型消息' : '收到用户消息';
        addLog(state, at, state.latest);
      }
    }
    if (state.updatedAt === null) noteTime(state, timestamp(row.time_updated));
    state.createdAt = created ?? state.createdAt;
    const session = finalizeTranscript(state, { now, sourcePath: file, metadata: {
      title: row.title, cwd: localDirectory(row.directory), projectId: project?.id, projectName: project?.name,
      projectDirectory: localDirectory(project?.worktree), archived: Boolean(row.time_archived),
    } });
    session.usagePartial ||= !complete || [...state.responses.values()].some(usage => !usage.day);
    session.usageBasis = 'OpenCode 按原生模型消息统计，输入含缓存，输出含推理';
    return session;
  });
}

export async function collectOpenCode({ roots, now }) {
  const root = roots.opencode;
  if (!root) return null;
  try {
    const file = roots.opencodeDb
      ? await nativePath(path.dirname(roots.opencodeDb), [path.basename(roots.opencodeDb)])
      : await nativePath(root, ['opencode.db']);
    const sessions = file ? readDatabase(file, db => readSessions(db, file, now)) : [];
    return sourceResult(agent, name, root, Boolean(file), sessions, file && roots.opencodeDb ? { roots: [path.dirname(file)] } : {});
  } catch { return sourceResult(agent, name, root, false, [], { errors: ['OpenCode 本地会话库暂时无法读取'] }); }
}
