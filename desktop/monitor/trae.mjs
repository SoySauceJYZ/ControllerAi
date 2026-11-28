import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { explorerPath } from '../windows-path.mjs';
import { JsonlCursor } from './jsonl.mjs';
import { ACTIVE_WINDOW_MS, addLog, cleanText, finalizeTranscript, newTranscript, noteTime, noteTurn, setStatus } from './parsers.mjs';

const agent = 'trae';
const clients = [['trae', 'TRAE'], ['traeCn', 'TRAE CN'], ['traeSolo', 'TRAE SOLO'], ['traeSoloCn', 'TRAE SOLO CN']];
const sessionId = value => typeof value === 'string' && /^(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value) ? value.toLowerCase() : '';
const projectId = value => typeof value === 'string' && value !== 'ungrouped' && /^[\w.-]{1,128}$/.test(value) ? value : '';
const outcomes = new Map([['completed', ['done', '本轮完成']], ['canceled', ['stopped', '执行停止']], ['cancelled', ['stopped', '执行停止']], ['aborted', ['stopped', '执行停止']], ['failed', ['error', '执行异常']], ['error', ['error', '执行异常']]]);
const logHeader = /^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)\s+\[(?:info|warning|warn|error|debug)\]\s*(?:\[(?:trae-chat-core|ai-chat)\]\s*)?\[(RealtimeInitService|RealtimeEventService|StreamDomainService|DoneHandler|FileChangeAwareness|SessionService)\]\s*(?:\[(?:local|Local)\]\s*)?(.*)$/;

function timestamp(value) {
  const at = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : Date.parse(value);
  return Number.isFinite(at) && at > 0 && at <= 8.64e15 ? at : null;
}

function localFolder(value) {
  if (typeof value !== 'string' || value.length > 32767 || /[\x00-\x1f]/.test(value)) return '';
  if (value.startsWith('file:')) {
    try {
      const uri = new URL(value);
      if (uri.search || uri.hash || uri.username || uri.password || uri.port) return '';
      const pathname = decodeURIComponent(uri.pathname);
      value = uri.hostname && uri.hostname !== 'localhost' ? `//${uri.hostname}${pathname}` : pathname.replace(/^\/(?=[a-z]:\/)/i, '');
    } catch { return ''; }
  }
  if (/[\x00-\x1f]/.test(value)) return '';
  return explorerPath(value) || (/^\/(?!\/)/.test(value) ? value : '');
}

function parseLine(line) {
  const match = logHeader.exec(line.trimEnd());
  if (!match) return null;
  const [, date, component, message] = match;
  const loggedAt = timestamp(date);
  if (loggedAt === null) return null;
  let type;
  if (component === 'RealtimeInitService') type = /^Handle event: (session_created|session_updated|session_deleted|project_created|project_updated)\s*\{/.exec(message)?.[1];
  if (component === 'RealtimeEventService') {
    if (/^Session fetched:\s*\{/.test(message)) type = 'snapshot';
    if (/^Session updated: [\w.-]+ [\w.-]+\s+\{/.test(message)) type = 'session_updated';
    if (/^Project updated: [\w.-]+\s+\{/.test(message)) type = 'project_updated';
  }
  if (component === 'StreamDomainService' && /^Stream started\s+\{/.test(message)) type = 'start';
  if (component === 'StreamDomainService' && /^Resuming stream\s+\{/.test(message)) type = 'resume';
  if (component === 'DoneHandler' && /^Stream done event received\s+\{/.test(message)) type = 'finish';
  if (component === 'FileChangeAwareness' && /^(?:diff computed|provider unavailable, precompute queued|dispatching precompute to provider)\s+\{/.test(message)) type = 'project_link';
  if (component === 'SessionService' && /^switchToSession setSwitchSessionLoading\((?:true|false)\)\s+\{/.test(message)) type = 'seen';
  if (!type) return null;

  const data = JSON.parse(message.slice(message.indexOf('{')));
  const id = sessionId(data.chat_session_id ?? data.sessionId);
  const project = projectId(data.local_project_id) || projectId(data.project_id ?? data.projectId);
  if (type === 'project_created' || type === 'project_updated') {
    const title = typeof data.name === 'string' ? cleanText(data.name, 100) : '';
    return project && title ? { type: 'project', at: timestamp(data.updated_at) ?? loggedAt, id: project, alias: projectId(data.project_id), title } : null;
  }
  if (!id) return null;
  if (type === 'start' || type === 'resume' || type === 'finish') {
    const outcome = outcomes.get(data.status);
    if (type === 'finish' && !outcome) return null;
    return { type, id, at: loggedAt, outcome, messageId: projectId(data.agentMessageId ?? data.userMessageId) };
  }
  if (type === 'seen' || type === 'project_link' || type === 'session_deleted') return { type, id, at: loggedAt, project };
  const createdAt = timestamp(data.created_at);
  const at = timestamp(data.updated_at) ?? createdAt ?? (type === 'snapshot' ? null : loggedAt);
  const workspace = localFolder(data.workspace_path) || localFolder(data.local_folder) || localFolder(data.main_folder);
  return { type, id, at, createdAt, project, workspace, directory: localFolder(data.main_folder), title: typeof data.title === 'string' ? cleanText(data.title, 100) : '' };
}

async function directories(directory) {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return [];
    return (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => entry.name);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

async function rendererFiles(root) {
  const logRoot = path.join(root, 'logs');
  const scope = await lstat(root).catch(error => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
  if (!scope?.isDirectory() || scope.isSymbolicLink()) return [];
  const files = [];
  for (const run of (await directories(logRoot)).filter(name => /^\d{8}T\d{6}$/.test(name))) {
    const folder = path.join(logRoot, run);
    for (const window of (await directories(folder)).filter(name => /^window\d+$/.test(name))) {
      const file = path.join(folder, window, 'renderer.log');
      try {
        const info = await lstat(file);
        if (info.isFile() && !info.isSymbolicLink()) files.push(file);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return files;
}

function buildSessions(records, now) {
  const projects = new Map(), states = new Map(), events = new Set();
  records.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  for (const event of records) {
    const { type, id, at, sourcePath, sourceLabel, messageId } = event;
    if (type === 'project') {
      projects.set(id, event);
      if (event.alias) projects.set(event.alias, event);
      continue;
    }
    const executionEvent = type === 'start' || type === 'resume' || type === 'finish';
    if (executionEvent) {
      const key = JSON.stringify([id, type, messageId || at]);
      if (events.has(key)) continue;
      events.add(key);
    }
    let state = states.get(id);
    if (!state) {
      state = newTranscript(agent, id);
      states.set(id, state);
    }
    if (type === 'session_deleted') { state.deleted = true; continue; }
    if (type === 'session_created') state.deleted = false;
    if (type === 'project_link') { state.projectId ||= event.project; continue; }
    if (event.project) state.projectId = event.project;
    if (event.title) state.title = event.title;
    if (event.workspace) state.workspace = event.workspace;
    if (event.directory) state.projectDirectory = event.directory;
    noteTime(state, event.createdAt ?? null);
    if (type !== 'seen') noteTime(state, at);
    if (type !== 'seen' || !state.sourcePath) Object.assign(state, { sourcePath, sourceLabel });
    if (type === 'start') {
      noteTurn(state, at);
      state.startedAt = at;
      state.endedAt = null;
      state.latest = '开始执行';
      setStatus(state, 'running', at, 'TRAE 记录了会话开始响应');
      addLog(state, at, state.latest);
    } else if (type === 'resume' && state.status === 'unknown') {
      state.latest = '恢复会话连接';
      setStatus(state, 'active', at, 'TRAE 记录了会话恢复连接');
      addLog(state, at, state.latest);
    } else if (type === 'finish') {
      const [status, label] = event.outcome;
      if (state.status !== 'running') state.startedAt = null;
      state.endedAt = at;
      state.latest = label;
      if (status === 'done') state.lastCompletedAt = at;
      setStatus(state, status, at, `TRAE 记录了${label}`);
      addLog(state, at, label);
    }
  }

  const sessions = [];
  for (const state of states.values()) {
    if (state.deleted || !state.sourcePath) continue;
    if (['running', 'active'].includes(state.status) && (now - state.statusAt > ACTIVE_WINDOW_MS || state.statusAt - now > 60000)) {
      setStatus(state, 'unknown', state.statusAt, '近期没有 TRAE 执行日志，无法确认当前状态');
    }
    const project = projects.get(state.projectId);
    const row = finalizeTranscript(state, { now, sourcePath: state.sourcePath, metadata: {
      projectId: project?.id || state.projectId, projectName: project?.title, projectDirectory: state.projectDirectory,
    } });
    row.sourceLabel = state.sourceLabel;
    row.usageBasis = 'TRAE 本地执行日志未记录可核实的 Tokens；对话轮数按执行开始记录统计';
    if (!state.logs.length) { row.latest = '已从 TRAE 日志识别会话'; row.statusReason = '未找到明确的会话执行记录'; }
    sessions.push(row);
  }
  return sessions;
}

export async function collectTrae({ roots, cursors, retained, now, onProgress }) {
  const configured = clients.filter(([id]) => roots[id]);
  if (!configured.length) return null;
  const source = { id: agent, name: 'TRAE', root: roots[configured[0][0]], roots: [], status: 'missing', conversations: 0, localConversations: 0, errors: [], malformed: 0, oversized: 0 };
  const records = [], seen = new Set();
  for (const [id, label] of configured) {
    try {
      const root = roots[id];
      const files = await rendererFiles(root);
      if (files.length) source.roots.push(root);
      for (const [index, file] of files.entries()) {
        if (seen.has(file)) continue;
        seen.add(file);
        retained.add(file);
        try {
          let cursor = cursors.get(file);
          if (!cursor) {
            cursor = new JsonlCursor(() => ({ events: [], malformed: 0, oversized: 0 }), (state, event) => {
              if (event) state.events.push(event);
            }, { parseLine });
            cursors.set(file, cursor);
          }
          const state = await cursor.update(file);
          for (const event of state.events) records.push({ ...event, sourcePath: file, sourceLabel: label });
          source.malformed += state.malformed;
          source.oversized += state.oversized;
        } catch { source.errors.push('部分 TRAE 运行日志暂时无法读取'); }
        if ((index + 1) % 5 === 0) onProgress({ agent, completed: index + 1, total: files.length });
      }
    } catch { source.errors.push('部分 TRAE 日志目录暂时无法读取'); }
  }
  const sessions = buildSessions(records, now);
  source.roots = [...new Set(source.roots)];
  source.errors = [...new Set(source.errors)];
  source.conversations = source.localConversations = sessions.length;
  if (source.errors.length || source.malformed || source.oversized) source.status = sessions.length ? 'partial' : 'error';
  else if (source.roots.length) source.status = sessions.length ? 'ready' : 'empty';
  return { source, sessions };
}
