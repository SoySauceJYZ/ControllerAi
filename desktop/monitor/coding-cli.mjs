import path from 'node:path';
import { JsonlCursor } from './jsonl.mjs';
import { addLog, cleanText, finalizeTranscript, newTranscript, noteTime, noteTurn, recordCredits, setStatus } from './parsers.mjs';
import { count, directoryEntries, keepUsage, localDirectory, modelUsage, nativeId, nativePath, sourceResult, timestamp } from './native-sources.mjs';

const outcomes = new Map([['completed', ['done', '本轮完成']], ['cancelled', ['stopped', '执行中断']], ['error', ['error', '执行异常']]]);

function qwenUsage(value) {
  const prompt = count(value?.promptTokenCount), candidates = count(value?.candidatesTokenCount);
  if (prompt === null || candidates === null) return null;
  const input = prompt + (count(value.toolUsePromptTokenCount) ?? 0);
  const thought = count(value.thoughtsTokenCount);
  let output = candidates + (thought ?? 0);
  if (value.totalTokenCount === input + candidates) output = candidates;
  return modelUsage(input, output, value.cachedContentTokenCount, value.cacheCreationInputTokens, thought);
}

function qoderUsage(value) {
  const input = count(value?.input_tokens), output = count(value?.output_tokens);
  if (input === null || output === null) return null;
  const read = count(value.cache_read_input_tokens), write = count(value.cache_creation_input_tokens);
  return modelUsage(input + (read ?? 0) + (write ?? 0), output, read, write, null);
}

function consume(state, record) {
  if (!record || typeof record !== 'object') return;
  const qwen = state.agent === 'qwencode';
  const { type, subtype, message, systemPayload } = record;
  if (!['assistant', 'user', 'tool_result', 'system', 'session_meta', 'progress'].includes(type) || record.isSidechain) return;
  const id = nativeId(record.sessionId);
  if (id && id !== state.nativeId) return;
  state.records++;
  state.workspace = localDirectory(record.cwd) || state.workspace;
  const at = timestamp(record.timestamp);
  const terminal = qwen && type === 'system' && subtype === 'turn_result' ? outcomes.get(systemPayload?.state) : null;
  const stop = !qwen && type === 'progress' && record.data?.type === 'hook_progress' && record.data.hookEvent === 'Stop';
  if (terminal || stop) {
    const [status, label] = terminal || ['done', '本轮结束'];
    const ended = timestamp(systemPayload?.endedAt) ?? at;
    if (ended === null || ended < (state.statusAt ?? 0)) return;
    noteTime(state, ended);
    state.endedAt = ended;
    state.startedAt = timestamp(systemPayload?.startedAt) ?? state.startedAt;
    state.latest = label;
    if (status === 'done') state.lastCompletedAt = ended;
    setStatus(state, status, ended, `${qwen ? 'Qwen Code' : 'Qoder'} 记录了${label}`);
    addLog(state, ended, label);
    return;
  }
  if (type === 'system' && subtype === 'custom_title') { state.title = cleanText(systemPayload?.customTitle, 100) || state.title; return; }
  if (type === 'session_meta') {
    const metadata = record.data?.content;
    state.title = cleanText(metadata?.title, 100) || state.title;
    state.workspace ||= localDirectory(metadata?.cwd);
    noteTime(state, at);
    return;
  }
  if (type === 'assistant') {
    noteTime(state, at);
    const usage = qwen ? qwenUsage(record.usageMetadata) : qoderUsage(message?.usage ?? record.usage);
    const key = qwen ? (record.uuid || `record:${state.records}`) : (message?.id || record.uuid || `record:${state.records}`);
    keepUsage(state, key, usage, at);
    if (!qwen) recordCredits(state, key, message?.usage?.credits ?? message?.credits ?? record.usage?.credits, at);
    state.model = cleanText(record.model || message?.model, 90) || state.model;
    if (at !== null && at >= (state.statusAt ?? 0) && state.endedAt === null) {
      state.latest = '收到模型消息';
      setStatus(state, 'active', at, '会话有近期模型消息');
      addLog(state, at, state.latest);
    }
    return;
  }
  if (type !== 'user' || record.isMeta || (qwen && subtype && !['mid_turn_user_message', 'agent_launch_prompt'].includes(subtype))) return;
  const parts = qwen ? message?.parts : message?.content;
  const text = typeof parts === 'string' ? parts : Array.isArray(parts) ? parts.filter(part => !part?.thought && typeof part?.text === 'string').map(part => part.text).join(' ') : '';
  if (!text.trim()) return;
  noteTime(state, at);
  noteTurn(state, at);
  state.title ||= cleanText(text, 100);
  if (at !== null && at >= (state.statusAt ?? 0)) {
    state.startedAt = at;
    state.endedAt = null;
    state.latest = '收到用户消息';
    setStatus(state, 'active', at, '会话有近期用户消息');
    addLog(state, at, state.latest);
  }
}

async function transcripts(root, qwen) {
  const files = [];
  for (const folder of await directoryEntries(root, ['projects'])) {
    if (!folder.isDirectory() || folder.isSymbolicLink()) continue;
    const base = ['projects', folder.name];
    const candidates = qwen ? [[...base, 'chats']] : [base, [...base, 'transcript']];
    for (const parts of candidates) {
      for (const entry of await directoryEntries(root, parts)) {
        if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.jsonl')) continue;
        const id = nativeId(path.basename(entry.name, '.jsonl'));
        if (!id) continue;
        const file = await nativePath(root, [...parts, entry.name]);
        if (file) files.push({ file, id, project: folder.name });
      }
    }
  }
  return files;
}

export async function collectCodingCli({ roots, agent, now, cursors, retained, onProgress }) {
  const qwen = agent === 'qwencode';
  const name = qwen ? 'Qwen Code' : 'Qoder';
  const root = roots[agent] || (!qwen && roots.qoderCn);
  if (!root) return null;
  const locations = [...new Set([root, !qwen && roots.qoderCn].filter(Boolean))];
  const detected = [], byId = new Map(), errors = [];
  let malformed = 0, oversized = 0;
  for (const location of locations) {
    try {
      if (!await nativePath(location, ['projects'], true)) continue;
      detected.push(location);
      const files = await transcripts(location, qwen);
      for (const [index, { file, id, project }] of files.entries()) {
        try {
          retained.add(file);
          let cursor = cursors.get(file);
          if (!cursor) {
            cursor = new JsonlCursor(() => newTranscript(agent, id), consume);
            cursors.set(file, cursor);
          }
          const state = await cursor.update(file);
          malformed += state.malformed;
          oversized += state.oversized;
          if (!state.records) continue;
          const row = finalizeTranscript(state, { now, sourcePath: file, metadata: { projectId: state.workspace ? null : project } });
          row.usagePartial ||= [...state.responses.values()].some(usage => !usage.day);
          row.usageBasis = qwen ? 'Qwen Code 按模型消息统计，用量来自 usageMetadata' : 'Qoder 按本地模型消息统计；Tokens 缺失或为 0 时显示积分，积分不折算 Tokens';
          if (!qwen && location === roots.qoderCn) row.sourceLabel = 'Qoder CN';
          const previous = byId.get(row.id);
          if (!previous || (row.updatedAt ?? '') > (previous.updatedAt ?? '') || row.updatedAt === previous.updatedAt && (row.totalTokens ?? -1) > (previous.totalTokens ?? -1)) byId.set(row.id, row);
        } catch { errors.push(`部分 ${name} 会话日志无法读取`); }
        if ((index + 1) % 5 === 0) onProgress({ agent, completed: index + 1, total: files.length });
      }
    } catch { errors.push(`${name} 会话目录暂时无法读取`); }
  }
  return sourceResult(agent, name, root, detected.length > 0, [...byId.values()], { errors, malformed, oversized, roots: detected });
}
