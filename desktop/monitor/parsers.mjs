import { createHash } from 'node:crypto';
import { monitorDay } from './calendar.mjs';

export const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
export const cleanText = (value, length = 180) => String(value ?? '').replace(/\b(?:sk-|sk-ant-)[a-zA-Z0-9_-]{16,}\b/g, '[已隐藏密钥]').replace(/\s+/g, ' ').trim().slice(0, length);
const textContent = content => typeof content === 'string' ? content : Array.isArray(content) ? content.filter(part => ['text', 'input_text', 'output_text'].includes(part?.type)).map(part => part.text || '').join(' ') : '';
const timestamp = value => { const date = typeof value === 'number' ? value : Date.parse(value); return Number.isFinite(date) ? date : null; };
const usageFields = ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens'];
const zeroUsage = () => Object.fromEntries(usageFields.map(field => [field, 0]));

export function newTranscript(agent, nativeId) {
  return { agent, nativeId, title: '', titleRank: 0, workspace: '', model: '', createdAt: null, updatedAt: null, status: 'unknown', statusAt: null, statusReason: '日志没有明确的执行状态', latest: '暂无执行记录', startedAt: null, endedAt: null, lastCompletedAt: null, usage: null, responses: new Map(), counterDays: new Map(), counterBridges: [], counterBaseline: null, hasCounter: false, usageTimestampUnknown: false, activityDays: new Set(), pendingQuestions: new Set(), logs: [], malformed: 0, oversized: 0, records: 0, forkedFrom: null, turnDays: new Map(), credits: new Map() };
}

// One turn is one recorded user prompt or explicit execution start. Never estimate.
export function noteTurn(state, at) {
  const day = monitorDay(at);
  state.turnDays.set(day, (state.turnDays.get(day) || 0) + 1);
}

// Credits are a native billing unit, kept separate from tokens and never converted.
export function recordCredits(state, key, value, at) {
  if (!key || !Number.isFinite(value) || value < 0) return;
  const previous = state.credits.get(key);
  if (!previous) state.credits.set(key, { value, timestamp: at, day: monitorDay(at) });
  else {
    previous.value = Math.max(previous.value, value);
    if (at !== null && (previous.timestamp === null || at >= previous.timestamp)) { previous.timestamp = at; previous.day = monitorDay(at); }
  }
}

export function addLog(state, at, title, body = '') {
  state.logs.push({ timestamp: at ? new Date(at).toISOString() : null, title, body: cleanText(body, 260) });
  if (state.logs.length > 24) state.logs.shift();
}
export function setStatus(state, status, at, reason) {
  if (status === 'done' && at > (state.lastCompletedAt ?? 0) && (state.status !== 'done' || state.statusAt === null)) state.lastCompletedAt = at;
  state.status = status; state.statusAt = at; state.statusReason = reason;
}
export function noteTime(state, at) {
  if (at === null) return;
  state.activityDays.add(monitorDay(at));
  if (state.createdAt === null || at < state.createdAt) state.createdAt = at;
  if (state.updatedAt === null || at > state.updatedAt) state.updatedAt = at;
}
function title(state, value, rank) {
  const candidate = cleanText(value, 100);
  if (candidate && rank >= state.titleRank) { state.title = candidate; state.titleRank = rank; }
}
function codexUsage(value) {
  if (!value || count(value.input_tokens) === null || count(value.output_tokens) === null) return null;
  return { inputTokens: value.input_tokens, outputTokens: value.output_tokens, totalTokens: value.input_tokens + value.output_tokens, cachedInputTokens: count(value.cached_input_tokens), cacheWriteTokens: count(value.cache_write_input_tokens), reasoningTokens: count(value.reasoning_output_tokens) };
}
function claudeUsage(value) {
  if (!value) return null;
  const direct = count(value.input_tokens), output = count(value.output_tokens);
  const read = count(value.cache_read_input_tokens) ?? 0, write = count(value.cache_creation_input_tokens) ?? 0;
  return { inputTokens: direct === null ? null : direct + read + write, outputTokens: output, totalTokens: direct === null || output === null ? null : direct + read + write + output, cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: null };
}
function recordUsage(state, key, usage, at) {
  if (!usage) return;
  const previous = state.responses.get(key);
  if (!previous) state.responses.set(key, { ...usage, timestamp: at, day: monitorDay(at) });
  else {
    for (const field of usageFields) { const value = usage[field]; if (value !== null) previous[field] = previous[field] === null ? value : Math.max(previous[field], value); }
    previous.totalTokens = previous.inputTokens === null || previous.outputTokens === null ? null : previous.inputTokens + previous.outputTokens;
    if (at !== null && (previous.timestamp === null || at >= previous.timestamp)) { previous.timestamp = at; previous.day = monitorDay(at); }
  }
}

function recordCounter(state, usage, at, source = 'event') {
  if (!usage) return;
  // New Codex response counters and legacy token_count events can both be
  // written for one response. Legacy events may arrive later with an older
  // counter. A delayed legacy snapshot must not reset the shared high-water
  // mark, while a newer legacy-only client may still advance that counter.
  const previous = state.counterBaseline;
  const monotonic = !previous || (usage.inputTokens >= previous.usage.inputTokens && usage.outputTokens >= previous.usage.outputTokens);
  if (state.counterSource === 'thread' && source === 'event' && !monotonic) return;
  if (source === 'thread' || !state.counterSource) state.counterSource = source;
  state.hasCounter = true;
  if (monotonic) { state.usage = usage; state.counterBaseline = { usage, timestamp: at }; }
  const day = monitorDay(at);
  if (!day) { state.usageTimestampUnknown = true; return; }
  const entry = state.counterDays.get(day) || { ...zeroUsage(), known: false, partial: false };
  let delta = null;
  if (previous && monotonic) {
    delta = Object.fromEntries(usageFields.map(field => [field, count(usage[field]) !== null && count(previous.usage[field]) !== null && usage[field] >= previous.usage[field] ? usage[field] - previous.usage[field] : null]));
  } else if (!previous && monitorDay(state.sessionStartedAt) === day && !state.forkedFrom) delta = usage;
  else entry.partial = true;
  if (delta) {
    for (const field of usageFields) entry[field] = entry[field] === null || delta[field] === null ? null : entry[field] + delta[field];
    entry.totalTokens = entry.inputTokens + entry.outputTokens; entry.known = true;
    entry.lastCounterAt = Math.max(entry.lastCounterAt ?? at, at);
    if (previous?.timestamp != null && at > previous.timestamp && monitorDay(previous.timestamp) !== day) {
      state.counterBridges.push({ from: previous.timestamp, to: at, day, delta });
    }
  }
  state.counterDays.set(day, entry);
}

function counterDeductions(bridges, responses) {
  const deductions = new Map();
  if (!bridges.length) return deductions;
  // A counter crossing midnight can include earlier dated responses. Keep
  // those on their response date and take them out of the later increment.
  const ordered = [...responses.values()].filter(usage => usage.day && usage.timestamp != null)
    .sort((a, b) => a.timestamp - b.timestamp);
  let index = 0;
  for (const { from, to, day, delta } of bridges) {
    const earlier = zeroUsage();
    while (index < ordered.length && ordered[index].timestamp <= to) {
      const usage = ordered[index++];
      if (usage.timestamp <= from || usage.day === day) continue;
      for (const field of usageFields) earlier[field] += usage[field] ?? 0;
    }
    const total = deductions.get(day) || zeroUsage();
    for (const field of usageFields) total[field] += Math.min(earlier[field], delta[field] ?? 0);
    deductions.set(day, total);
  }
  return deductions;
}

function usageOnDay(state, dated, hasResponses, missingDate, day, deduction) {
  let usage = aggregateResponseUsage(dated);
  let partial = missingDate;
  if (state.agent === 'codex' && state.hasCounter) {
    const entry = state.counterDays.get(day);
    const counterUsage = entry?.known
      ? Object.fromEntries(usageFields.map(field => [field, entry[field] === null ? null : Math.max(0, entry[field] - (deduction?.[field] || 0))]))
      : !entry?.partial ? zeroUsage() : null;
    partial ||= Boolean(entry?.partial || state.usageTimestampUnknown);
    const after = new Map([...dated].filter(([, value]) => entry?.lastCounterAt == null || value.timestamp > entry.lastCounterAt));
    partial ||= after.size > 0;
    if (counterUsage || usage) {
      const covered = after.size ? aggregateResponseUsage(new Map([...dated].filter(([key]) => !after.has(key)))) : usage;
      const later = aggregateResponseUsage(after);
      usage = Object.fromEntries(usageFields.map(field => {
        const values = [counterUsage?.[field], covered?.[field]].filter(value => count(value) !== null);
        const first = values.length ? Math.max(...values) : null;
        return [field, first === null && later?.[field] == null ? null : (first ?? 0) + (later?.[field] ?? 0)];
      }));
      usage.totalTokens = usage.inputTokens === null || usage.outputTokens === null ? null : usage.inputTokens + usage.outputTokens;
    }
  } else if (!usage && hasResponses) usage = zeroUsage();
  if (partial && usage?.totalTokens === 0) usage = null;
  return { ...Object.fromEntries(usageFields.map(field => [field, usage?.[field] ?? null])), day, usagePartial: partial || state.malformed > 0 || state.oversized > 0 };
}

export function consumeCodex(state, record) {
  if (!record || typeof record !== 'object') return;
  state.records++;
  const at = timestamp(record.timestamp); noteTime(state, at);
  const payload = record.payload || {};
  if (record.type === 'session_meta') {
    state.nativeId = String(payload.id || payload.session_id || state.nativeId);
    state.sessionStartedAt = timestamp(payload.timestamp) ?? at;
    state.workspace ||= typeof payload.cwd === 'string' ? payload.cwd : '';
    state.forkedFrom = payload.forked_from_id || null;
    return;
  }
  if (record.type === 'turn_context') { state.workspace ||= payload.cwd || ''; state.model = cleanText(payload.model, 100) || state.model; return; }
  if (record.type === 'token_usage_record') {
    if (payload.thread_id && payload.thread_id !== state.nativeId) return;
    const cumulative = codexUsage(payload.thread_token_usage);
    if (cumulative) recordCounter(state, cumulative, at, 'thread');
    recordUsage(state, payload.response_id || `record:${record.ordinal ?? record.timestamp}`, codexUsage(payload.usage), at);
    return;
  }
  if (record.type === 'event_msg') {
    const type = payload.type;
    if (type === 'token_count') { const usage = codexUsage(payload.info?.total_token_usage); if (usage) recordCounter(state, usage, at); return; }
    if (['task_started', 'turn_started'].includes(type)) {
      state.startedAt = timestamp(payload.started_at) ?? at; state.endedAt = null;
      setStatus(state, 'running', at, 'Codex 记录了执行开始，尚未记录结束'); state.latest = '正在执行'; addLog(state, at, '开始执行');
    } else if (['task_complete', 'task_completed', 'turn_complete', 'turn_completed'].includes(type)) {
      state.endedAt = at; setStatus(state, 'done', at, 'Codex 记录了本轮执行结束'); state.latest = '本轮执行完成'; addLog(state, at, '本轮完成');
    } else if (type === 'turn_aborted' || type === 'shutdown_complete') {
      state.endedAt = at; setStatus(state, 'stopped', at, 'Codex 记录了中断或关闭'); state.latest = '执行已停止'; addLog(state, at, '执行停止');
    } else if (['exec_approval_request', 'apply_patch_approval_request', 'request_permissions', 'request_user_input', 'elicitation_request'].includes(type)) {
      setStatus(state, 'waiting', at, 'Codex 日志记录了许可或用户交互请求'); state.latest = '等待原客户端中的用户交互'; addLog(state, at, '请求用户交互');
    } else if (type === 'error' || type === 'turn_failed') {
      setStatus(state, 'error', at, 'Codex 记录了执行错误'); state.latest = cleanText(payload.message || payload.error?.message) || '执行异常'; addLog(state, at, '执行异常', state.latest);
    } else if (type === 'user_message') {
      noteTurn(state, at);
      if (!state.title) title(state, payload.message, 1);
    } else if (type === 'exec_command_begin' || type === 'mcp_tool_call_begin') {
      setStatus(state, 'running', at, 'Codex 记录了工具执行开始'); state.latest = '正在执行工具'; addLog(state, at, '工具开始');
    } else if (type === 'item_completed' || type === 'item_started') {
      const item = payload.item || {};
      if (item.type === 'UserMessage' || item.type === 'user_message') { if (!state.title) title(state, textContent(item.content), 1); }
      // Item activity is observable, but cannot reconstruct a missing turn start.
      if (state.status === 'unknown') setStatus(state, 'active', at, 'Codex 近期记录了会话活动，缺少本轮开始/结束标记');
    }
    return;
  }
  if (record.type === 'response_item') {
    if (payload.type === 'message' && payload.role === 'user' && !state.title) {
      const text = textContent(payload.content);
      if (text && !/^\s*(<|# (?:AGENTS|Instructions|Environment))/i.test(text)) title(state, text, 1);
    }
    if (['function_call', 'custom_tool_call'].includes(payload.type)) {
      const name = cleanText(payload.name || '工具', 70);
      state.latest = `调用工具：${name}`; addLog(state, at, '调用工具', name);
      if (['unknown', 'waiting'].includes(state.status)) setStatus(state, 'active', at, '日志显示后续工具活动，但缺少明确的执行生命周期');
    } else if (payload.type === 'function_call_output' && state.status === 'waiting') {
      setStatus(state, 'active', at, '交互请求之后已收到工具结果');
    } else if (payload.type === 'message' && payload.role === 'assistant') {
      state.latest = cleanText(textContent(payload.content)) || '助手已回复';
      addLog(state, at, '助手回复', state.latest);
      if (payload.phase === 'final_answer') { state.endedAt = at; setStatus(state, 'done', at, 'Codex 记录了最终回复'); }
    }
  }
}

export function consumeClaude(state, record) {
  if (!record || typeof record !== 'object') return;
  state.records++;
  const at = timestamp(record.timestamp); noteTime(state, at);
  state.nativeId = String(record.sessionId || state.nativeId);
  state.workspace ||= typeof record.cwd === 'string' ? record.cwd : '';
  if (record.type === 'custom-title') { title(state, record.customTitle, 3); return; }
  if (record.type === 'ai-title' || record.type === 'summary') { title(state, record.aiTitle || record.summary, 2); return; }
  const message = record.message || {};
  if (record.type === 'assistant') {
    state.model = cleanText(message.model, 100) || state.model;
    const usage = claudeUsage(message.usage);
    const key = message.id || record.requestId || record.uuid || createHash('sha256').update(JSON.stringify(record)).digest('hex');
    recordUsage(state, key, usage, at);
    const content = Array.isArray(message.content) ? message.content : [];
    const tools = content.filter(part => part.type === 'tool_use');
    for (const tool of tools) if (tool.name === 'AskUserQuestion') state.pendingQuestions.add(tool.id);
    const text = cleanText(textContent(message.content));
    state.latest = tools.length ? `调用工具：${cleanText(tools.map(tool => tool.name).join('、'), 100)}` : text || '助手已回复';
    if (['end_turn', 'stop_sequence'].includes(message.stop_reason)) {
      state.endedAt = at; setStatus(state, 'done', at, 'Claude Code 的最后助手消息记录了本轮结束');
    } else if (state.pendingQuestions.size) setStatus(state, 'waiting', at, 'Claude Code 请求 AskUserQuestion，尚未记录用户回答');
    else setStatus(state, 'active', at, 'Claude Code 近期有助手或工具活动；仅凭会话日志无法确认是否仍在执行或等待许可');
    addLog(state, at, tools.length ? '调用工具' : '助手回复', tools.length ? tools.map(tool => tool.name).join('、') : text);
  } else if (record.type === 'user') {
    const content = Array.isArray(message.content) ? message.content : [];
    const results = content.filter(part => part.type === 'tool_result');
    for (const result of results) state.pendingQuestions.delete(result.tool_use_id);
    const text = textContent(message.content);
    if (/\[Request interrupted by user/i.test(text)) {
      state.endedAt = at; setStatus(state, 'stopped', at, 'Claude Code 记录了用户中断'); state.latest = '用户已中断'; addLog(state, at, '用户中断');
    } else if (results.length) {
      setStatus(state, state.pendingQuestions.size ? 'waiting' : 'active', at, '工具已返回；无法仅凭转录确认当前执行态'); state.latest = '工具结果已返回'; addLog(state, at, '工具返回');
    } else if (text) {
      if (!record.isMeta) noteTurn(state, at);
      if (!state.title) title(state, text, 1);
      state.startedAt = at; state.endedAt = null; state.latest = '收到用户消息';
      setStatus(state, 'active', at, 'Claude Code 记录了新用户消息；缺少明确运行状态'); addLog(state, at, '用户消息');
    }
  } else if (record.type === 'system' && ['api_error', 'error', 'turn_error'].includes(record.subtype)) {
    setStatus(state, 'error', at, 'Claude Code 记录了 API 或执行错误'); state.latest = cleanText(record.error?.message || record.message) || '执行异常'; addLog(state, at, '执行异常', state.latest);
  } else if (record.type === 'system' && ['turn_duration', 'stop'].includes(record.subtype)) {
    state.endedAt = at; setStatus(state, 'done', at, 'Claude Code 记录了本轮结束');
  }
}

export function aggregateResponseUsage(responses) {
  if (!responses.size) return null;
  const result = {};
  for (const field of usageFields) {
    const values = [...responses.values()].map(usage => usage[field]);
    result[field] = values.every(value => count(value) !== null) ? values.reduce((sum, value) => sum + value, 0) : null;
  }
  return result;
}

export function consumeDsh(state, record) {
  if (!record || typeof record !== 'object') return;
  state.records++;
  if (record.type === 'session') {
    state.nativeId = String(record.id || state.nativeId); state.workspace = typeof record.cwd === 'string' ? record.cwd : '';
    state.sessionStartedAt = timestamp(record.createdAt); state.forkedFrom = record.parentSession || null;
    noteTime(state, state.sessionStartedAt); return;
  }
  const at = timestamp(record.time), data = record.data || {};
  // Inherited events predate the new branch; they are not new consumption.
  if (state.forkedFrom && at !== null && state.sessionStartedAt !== null && at < state.sessionStartedAt) return;
  noteTime(state, at);
  if (record.type === 'session/title' && typeof data.title === 'string') title(state, data.title, 3);
  if (record.type === 'request/context') state.model = cleanText(typeof data.model === 'string' ? data.model : data.model?.id, 100) || state.model;
  if (record.type === 'user/message') { noteTurn(state, at); if (!state.title) title(state, textContent(data.content), 1); }
  if (record.type === 'assistant/message') {
    const value = data.usage;
    if (value && count(value.inputTokens) !== null && count(value.outputTokens) !== null) {
      const read = count(value.cacheReadTokens) ?? 0, write = count(value.cacheWriteTokens) ?? 0;
      const input = value.inputTokens + read + write;
      recordUsage(state, data.message?.id || `${data.turn}:${data.step}`, { inputTokens: input, outputTokens: value.outputTokens, totalTokens: input + value.outputTokens, cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: null }, at);
    }
    state.latest = cleanText(textContent(data.message?.content)) || '助手已回复'; addLog(state, at, '助手回复', state.latest);
  }
  if (record.type === 'turn/start') { state.startedAt = at; state.endedAt = null; state.latest = '正在执行'; setStatus(state, 'running', at, 'DeepSeek Harness 记录了本轮开始'); addLog(state, at, '开始执行'); }
  if (record.type === 'tool/call') { state.latest = `调用工具：${cleanText(data.name, 70)}`; addLog(state, at, '调用工具', data.name); }
  if (record.type === 'turn/end') {
    const reason = data.reason?.kind || data.reason;
    const status = ['completed', 'complete', 'finished'].includes(reason) ? 'done' : ['cancelled', 'canceled', 'interrupted', 'aborted'].includes(reason) ? 'stopped' : ['error', 'failed'].includes(reason) ? 'error' : 'unknown';
    state.endedAt = at; state.latest = status === 'done' ? '本轮执行完成' : status === 'error' ? '执行异常' : '本轮已结束'; setStatus(state, status, at, 'DeepSeek Harness 记录了本轮结束'); addLog(state, at, '本轮结束');
  }
  if (['user/question', 'approval/request'].includes(record.type)) { setStatus(state, 'waiting', at, 'DeepSeek Harness 请求用户交互'); state.latest = '等待原客户端中的用户交互'; }
}

export function consumeWorkbuddy(state, record) {
  if (!record || typeof record !== 'object') return;
  state.records++; const at = timestamp(record.timestamp); noteTime(state, at);
  state.nativeId = String(record.sessionId || state.nativeId); state.workspace ||= typeof record.cwd === 'string' ? record.cwd : '';
  if (record.type === 'ai-title') { title(state, record.aiTitle, 3); return; }
  const provider = record.providerData || {}, raw = provider.rawUsage, normalized = provider.usage;
  let value = null;
  if (raw && count(raw.prompt_tokens) !== null && count(raw.completion_tokens) !== null) value = { inputTokens: raw.prompt_tokens, outputTokens: raw.completion_tokens, totalTokens: raw.prompt_tokens + raw.completion_tokens, cachedInputTokens: count(raw.prompt_tokens_details?.cached_tokens) ?? count(raw.prompt_cache_hit_tokens) ?? count(raw.cache_read_input_tokens), cacheWriteTokens: count(raw.prompt_tokens_details?.cached_creation_tokens) ?? count(raw.prompt_cache_write_tokens) ?? count(raw.cache_creation_input_tokens), reasoningTokens: count(raw.completion_tokens_details?.reasoning_tokens) ?? count(raw.completion_thinking_tokens) };
  else if (normalized && count(normalized.inputTokens) !== null && count(normalized.outputTokens) !== null) value = { inputTokens: normalized.inputTokens, outputTokens: normalized.outputTokens, totalTokens: normalized.inputTokens + normalized.outputTokens, cachedInputTokens: count(normalized.inputTokensDetails?.[0]?.cached_tokens), cacheWriteTokens: null, reasoningTokens: count(normalized.outputTokensDetails?.[0]?.reasoning_tokens) };
  else if (record.message?.usage) value = codexUsage(record.message.usage);
  if (value) recordUsage(state, provider.messageId || provider.conversationRequestId || record.id || `record:${state.records}`, value, at);
  state.model = cleanText(provider.requestModelName || provider.model, 100) || state.model;
  if (record.type === 'message') {
    const text = textContent(record.content);
    if (record.role === 'user') { noteTurn(state, at); if (!state.title) title(state, text, 1); state.startedAt = at; state.endedAt = null; state.latest = '收到用户消息'; setStatus(state, 'active', at, 'WorkBuddy 记录了新用户消息'); }
    else if (record.role === 'assistant') {
      state.latest = cleanText(text) || '助手已回复'; addLog(state, at, '助手回复', state.latest);
      if (record.status === 'completed') { state.endedAt = at; setStatus(state, 'done', at, 'WorkBuddy 记录了助手回复完成'); }
      else if (provider.error) setStatus(state, 'error', at, 'WorkBuddy 记录了执行错误');
      else setStatus(state, 'active', at, 'WorkBuddy 近期记录了助手活动，无法确认当前执行态');
    }
  }
  if (record.type === 'function_call') { state.latest = `调用工具：${cleanText(record.name, 70)}`; addLog(state, at, '调用工具', record.name); setStatus(state, 'active', at, 'WorkBuddy 记录了工具调用；无法仅凭转录确认是否仍在执行'); }
}

export function consumeKimi(state, record) {
  if (!record || typeof record !== 'object') return;
  if (record.type === 'metadata') { state.sessionStartedAt = timestamp(record.created_at); return; }
  if (record.type === 'forked') { state.responses.clear(); state.activityDays.clear(); noteTime(state, timestamp(record.time)); return; }
  if (typeof record.type === 'string' && /^(?:human\.)?agent\./.test(record.type)) {
    state.records++;
    const at = timestamp(record.time ?? record.ts ?? record.timestamp); noteTime(state, at);
    const kind = record.type.replace(/^human\./, '');
    if (kind === 'agent.turn.started') { noteTurn(state, at); state.startedAt = at; state.endedAt = null; setStatus(state, 'running', at, 'Kimi 记录了本轮开始'); state.latest = '正在执行'; addLog(state, at, '开始执行'); }
    if (kind === 'agent.turn.ended') { state.endedAt = at; const status = record.outcome === 'done' ? 'done' : record.outcome === 'failed' ? 'error' : record.outcome === 'aborted' ? 'stopped' : 'unknown'; setStatus(state, status, at, 'Kimi 记录了本轮结束'); state.latest = status === 'done' ? '本轮执行完成' : '本轮已结束'; addLog(state, at, '本轮结束'); }
    if (kind === 'agent.message.appended') {
      const entry = record.message || {}, message = entry.message || {}, meta = entry.meta || {};
      if (message.role === 'user' && !state.title) title(state, textContent(message.content), 1);
      if (message.role === 'assistant') {
        const value = meta.usage;
        if (value && count(value.inputOther) !== null && count(value.output) !== null) {
          const read = count(value.inputCacheRead) ?? 0, write = count(value.inputCacheCreation) ?? 0, input = value.inputOther + read + write;
          recordUsage(state, meta.messageId || message.id || meta.key || `record:${state.records}`, { inputTokens: input, outputTokens: value.output, totalTokens: input + value.output, cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: null }, at);
        }
        state.model = cleanText(meta.model?.model, 100) || state.model; state.latest = cleanText(textContent(message.content)) || '助手已回复'; addLog(state, at, '助手回复', state.latest);
      }
    }
    return;
  }
  state.records++;
  const at = timestamp(typeof record.timestamp === 'number' ? record.timestamp * 1000 : record.timestamp); noteTime(state, at);
  const envelope = record.message || record, type = envelope.type, data = envelope.payload || {};
  if (type === 'TurnBegin') { noteTurn(state, at); if (!state.title) title(state, textContent(data.user_input), 1); state.kimiTurn = (state.kimiTurn || 0) + 1; state.kimiStep = 0; state.startedAt = at; state.endedAt = null; state.latest = '正在执行'; setStatus(state, 'running', at, 'Kimi 记录了本轮开始'); addLog(state, at, '开始执行'); }
  if (type === 'StepBegin') { state.kimiStep = data.n; state.kimiAttempt = 0; }
  if (type === 'StepRetry') state.kimiAttempt = data.next_attempt;
  if (type === 'StatusUpdate' && data.token_usage) {
    const value = data.token_usage, read = count(value.input_cache_read) ?? 0, write = count(value.input_cache_creation) ?? 0;
    if (count(value.input_other) !== null && count(value.output) !== null) {
      const input = value.input_other + read + write;
      const key = `${state.kimiTurn}:${state.kimiStep}:${state.kimiAttempt || 0}`;
      recordUsage(state, key, { inputTokens: input, outputTokens: value.output, totalTokens: input + value.output, cachedInputTokens: read, cacheWriteTokens: write, reasoningTokens: null }, at);
    }
  }
  if (type === 'TurnEnd') { state.endedAt = at; state.latest = '本轮执行完成'; setStatus(state, 'done', at, 'Kimi 记录了本轮结束'); addLog(state, at, '本轮完成'); }
  if (type === 'StepInterrupted') { state.endedAt = at; setStatus(state, 'stopped', at, 'Kimi 记录了步骤中断'); state.latest = '执行已中断'; }
  if (type === 'ApprovalRequest') { setStatus(state, 'waiting', at, 'Kimi 记录了用户许可请求'); state.latest = '等待原客户端中的用户交互'; }
  if (type === 'ApprovalResponse') setStatus(state, 'active', at, 'Kimi 记录了许可响应，无法确认当前执行态');
  if (type === 'ToolCall') { state.latest = `调用工具：${cleanText(data.function?.name || data.name, 70)}`; addLog(state, at, '调用工具', state.latest); }
}

export function finalizeTranscript(state, { now = Date.now(), metadata = {}, childStates = [], sourcePath = '', warnings = [] } = {}) {
  const responses = new Map(state.responses);
  for (const child of childStates) for (const [key, usage] of child.responses) {
    const old = responses.get(key);
    if (!old) responses.set(key, usage);
    else {
      const combined = Object.fromEntries(usageFields.map(field => [field, old[field] === null ? usage[field] : usage[field] === null ? old[field] : Math.max(old[field], usage[field])]));
      combined.totalTokens = combined.inputTokens === null || combined.outputTokens === null ? null : combined.inputTokens + combined.outputTokens;
      const latest = (old.timestamp ?? -Infinity) >= (usage.timestamp ?? -Infinity) ? old : usage;
      combined.timestamp = latest.timestamp; combined.day = latest.day;
      responses.set(key, combined);
    }
  }
  const usage = state.agent === 'codex' ? state.usage || aggregateResponseUsage(responses) : aggregateResponseUsage(responses);
  let status = state.status, reason = state.statusReason;
  if (['running', 'active', 'waiting'].includes(status) && (state.updatedAt === null || now - state.updatedAt > ACTIVE_WINDOW_MS || state.updatedAt - now > 60000)) {
    status = 'unknown'; reason = '开始或交互记录之后长时间没有新日志，无法确认当前状态';
  }
  if (childStates.some(child => child.updatedAt && now - child.updatedAt < ACTIVE_WINDOW_MS && child.updatedAt - now <= 60000 && ['running', 'active'].includes(child.status))) {
    if (status !== 'running') { status = 'active'; reason = '子代理近期有日志更新；不代表主对话一定仍在执行'; }
  }
  const lastAt = Math.max(state.updatedAt || 0, ...childStates.map(child => child.updatedAt || 0)) || null;
  const day = monitorDay(now);
  const activeDays = new Set([state, ...childStates].flatMap(transcript => [...transcript.activityDays]).filter(Boolean));
  const responsesByDay = new Map();
  for (const [key, usage] of responses) {
    if (!responsesByDay.has(usage.day)) responsesByDay.set(usage.day, new Map());
    responsesByDay.get(usage.day).set(key, usage);
    if (usage.day) activeDays.add(usage.day);
  }
  const deductions = counterDeductions(state.counterBridges, responses);
  const childPartial = childStates.some(child => child.oversized > 0 || child.malformed > 0);
  const usageByDay = Object.fromEntries([...new Set([day, ...activeDays])].map(date => {
    const usage = usageOnDay(state, responsesByDay.get(date) || new Map(), responses.size > 0, responsesByDay.has(null), date, deductions.get(date));
    usage.usagePartial ||= childPartial;
    return [date, usage];
  }));
  let turns = 0;
  const turnsByDay = {};
  for (const [date, value] of state.turnDays) { turns += value; if (date) turnsByDay[date] = (turnsByDay[date] || 0) + value; }
  let credits = 0;
  const creditsByDay = {};
  for (const entry of state.credits.values()) { credits += entry.value; if (entry.day) creditsByDay[entry.day] = (creditsByDay[entry.day] || 0) + entry.value; }
  return {
    id: `${state.agent}:${state.nativeId}`, nativeId: state.nativeId, agent: state.agent,
    title: cleanText(metadata.title, 100) || state.title || `未命名对话 ${state.nativeId.slice(0, 8)}`,
    workspace: metadata.cwd || state.workspace || '', clientProjectId: metadata.projectId || null, clientProjectName: metadata.projectName || null, projectDirectory: metadata.projectDirectory || null,
    model: state.model || metadata.model || null, status, statusReason: reason,
    latest: state.latest, createdAt: state.createdAt ? new Date(state.createdAt).toISOString() : null, updatedAt: lastAt ? new Date(lastAt).toISOString() : null,
    startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : null, endedAt: state.endedAt ? new Date(state.endedAt).toISOString() : null,
    lastCompletedAt: state.lastCompletedAt ? new Date(state.lastCompletedAt).toISOString() : null,
    inputTokens: usage?.inputTokens ?? null, outputTokens: usage?.outputTokens ?? null, totalTokens: usage?.totalTokens ?? null,
    cachedInputTokens: usage?.cachedInputTokens ?? null, cacheWriteTokens: usage?.cacheWriteTokens ?? null, reasoningTokens: usage?.reasoningTokens ?? null,
    usagePartial: state.oversized > 0 || state.malformed > 0 || childStates.some(child => child.oversized > 0 || child.malformed > 0),
    usageBasis: state.agent === 'codex' ? 'Codex 原始累计用量；缓存和推理是输入/输出的子项，不重复相加' : state.agent === 'claude' ? `Claude Code 按消息去重；输入含缓存读取和写入${childStates.length ? '，已合并子代理用量' : ''}` : state.agent === 'workbuddy' ? 'WorkBuddy 按模型消息去重；缓存已包含在输入中' : '按模型消息去重；输入含缓存读取和写入',
    subagentCount: childStates.length, archived: Boolean(metadata.archived), sourcePath, logs: state.logs, warnings,
    activeDays: [...activeDays], usageByDay, activeToday: activeDays.has(day), todayUsage: usageByDay[day],
    turns: state.turnDays.size ? turns : null, turnsByDay, credits: state.credits.size ? credits : null, creditsByDay,
  };
}
