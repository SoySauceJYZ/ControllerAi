export { localTime } from './time.js';
import { monitorDay } from '../desktop/monitor/calendar.mjs';
import { canonicalMonitorPath, formatMonitorPath } from '../desktop/windows-path.mjs';
import { normalizeDeadline, shiftDay } from './todo-metadata.js';
export { monitorDay };
export { formatMonitorPath };

export const monitorPeriodOptions = [
  { value: 'today', label: '今日' }, { value: 'yesterday', label: '昨日' },
  { value: 'week', label: '近一周' }, { value: 'all', label: '全部' }, { value: 'custom', label: '自定义' },
];
const usageFields = ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens'];
const validCount = value => Number.isSafeInteger(value) && value >= 0;
export function monitorDateRange(period, day, custom) {
  if (period === 'custom') {
    const start = normalizeDeadline(custom?.start), end = normalizeDeadline(custom?.end);
    return start && end && start <= end ? { start, end } : null;
  }
  if (period === 'yesterday') { const date = shiftDay(day, -1); return { start: date, end: date }; }
  if (period === 'week') return { start: shiftDay(day, -6), end: day };
  return { start: day, end: day };
}
export function monitorPeriodLabel(period, range) {
  if (period === 'all') return '累计';
  if (period === 'custom' && range) {
    const short = date => date.slice(range.start.slice(0, 4) === range.end.slice(0, 4) ? 5 : 0).replaceAll('-', '/');
    return range.start === range.end ? short(range.start) : `${short(range.start)}–${short(range.end)}`;
  }
  return monitorPeriodOptions.find(option => option.value === period)?.label || '所选期间';
}

// Use day buckets from the collector. Lifetime usage is only for All.
export function sessionsForPeriod(sessions, period = 'today', day = monitorDay(Date.now()), customRange) {
  if (period === 'all') return sessions.map(session => ({ ...session, period }));
  const range = monitorDateRange(period, day, customRange);
  if (!range) return [];
  const includes = date => date && date >= range.start && date <= range.end;
  const result = [];
  for (const session of sessions) {
    const days = session.activeDays || [monitorDay(session.updatedAt)];
    const matched = new Set(days.filter(includes));
    if (session.todayUsage?.day === day && includes(day)) {
      if (session.activeToday) matched.add(day);
      else matched.delete(day);
    }
    if (!matched.size) continue;
    const daily = [...matched].map(date => session.usageByDay?.[date] || (session.todayUsage?.day === date ? session.todayUsage : null));
    const counters = Object.fromEntries(usageFields.map(field => {
      const values = daily.map(usage => usage?.[field]).filter(validCount);
      return [field, values.length ? values.reduce((total, value) => total + value, 0) : null];
    }));
    const turnValues = [...matched].map(date => session.turnsByDay?.[date]).filter(validCount);
    const creditValues = [...matched].map(date => session.creditsByDay?.[date]).filter(value => Number.isFinite(value) && value >= 0);
    result.push({
      ...session, period, range, ...counters,
      turns: turnValues.length ? turnValues.reduce((total, value) => total + value, 0) : null,
      credits: creditValues.length ? creditValues.reduce((total, value) => total + value, 0) : null,
      usagePartial: daily.some(usage => usage?.usagePartial || !validCount(usage?.totalTokens)),
      usageBasis: `按所选日期的用量记录统计（UTC+8）；${session.usageBasis || '本地记录'}`,
      logs: (session.logs || []).filter(log => includes(monitorDay(log.timestamp))),
    });
  }
  return result;
}

export const groupIsCollapsed = (groups, id) => groups[id] ?? true;

// Shared display helpers only. Native data is supplied by the desktop bridge.
// This module never imports the personal Todo/project model.
export { monitorAgents } from '../desktop/monitor/agents.mjs';

export function sessionsWithAgentUsage(sessions) {
  const agents = new Set(sessions.filter(session => hasRecordedUsage([session])).map(session => session.agent));
  return sessions.filter(session => agents.has(session.agent));
}

export function hasRecordedUsage(sessions) {
  const usage = tokenUsageFor(sessions);
  if ([usage.total, usage.input, usage.output].some(value => Number.isFinite(value) && value > 0)) return true;
  return sessions.some(session => Number.isFinite(session.credits) && session.credits > 0 || validCount(session.turns) && session.turns > 0);
}

// Display fallback: verified tokens first, then native credits, then recorded turns.
// Credits are never converted into tokens; turns are never estimated.
export function usageMetricFor(sessions) {
  const usage = tokenUsageFor(sessions);
  if ([usage.total, usage.input, usage.output].some(value => Number.isFinite(value) && value > 0)) return { kind: 'tokens', usage };
  const creditValues = sessions.map(session => session.credits).filter(value => Number.isFinite(value) && value >= 0);
  if (creditValues.length && creditValues.some(value => value > 0)) {
    return { kind: 'credits', value: creditValues.reduce((total, value) => total + value, 0), partial: creditValues.length < sessions.length };
  }
  const turnValues = sessions.map(session => session.turns).filter(validCount);
  if (turnValues.length && turnValues.some(value => value > 0)) {
    return { kind: 'turns', value: turnValues.reduce((total, value) => total + value, 0) };
  }
  return { kind: 'none', usage };
}

export function formatCredits(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  return new Intl.NumberFormat('en-US', { notation: value >= 100000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value).toLowerCase();
}

export function metricText(metric) {
  if (metric.kind === 'tokens') return { value: usageText(metric.usage), unit: 'tokens' };
  if (metric.kind === 'credits') return { value: `${metric.partial ? '≥ ' : ''}${formatCredits(metric.value)}`, unit: '积分' };
  if (metric.kind === 'turns') return { value: String(metric.value), unit: '轮' };
  return { value: '—', unit: '' };
}
export const sessionStates = {
  running: { label: '运行中', color: 'green' },
  waiting: { label: '待确认', color: 'amber' },
  error: { label: '异常', color: 'red' },
  active: { label: '近期活动', color: 'green' },
  done: { label: '本轮完成', color: 'muted' },
  stopped: { label: '已停止', color: 'muted' },
  unknown: { label: '状态未知', color: 'muted' },
  idle: { label: '空闲', color: 'muted' },
};
export function tokenUsageFor(sessions) {
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const sum = values => { const known = values.filter(valid); return { value: !values.length ? 0 : known.length ? known.reduce((total, value) => total + value, 0) : null, missing: values.length - known.length }; };
  const input = sum(sessions.map(s => s.inputTokens)), output = sum(sessions.map(s => s.outputTokens));
  const total = sum(sessions.map(s => valid(s.totalTokens) ? s.totalTokens : valid(s.inputTokens) && valid(s.outputTokens) ? s.inputTokens + s.outputTokens : null));
  const incomplete = sessions.some(s => s.usagePartial);
  return { input: input.value, output: output.value, total: total.value, reported: sessions.length - total.missing, unknown: total.missing, partial: total.missing > 0 || incomplete, inputPartial: input.missing > 0 || incomplete, outputPartial: output.missing > 0 || incomplete };
}

export const usageText = (usage, field = 'total') => `${usage[field] !== null && (field === 'total' ? usage.partial : usage[`${field}Partial`]) ? '≥ ' : ''}${formatTokens(usage[field])}`;

export function formatTokens(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value).toLowerCase();
}

export function clientProjectFor(session) {
  const directoryPath = session.projectDirectory || session.workspace;
  const raw = canonicalMonitorPath(directoryPath);
  const directory = /^[a-z]:\/$/i.test(raw) ? raw : raw.replace(/\/+$/, '') || (raw.startsWith('/') ? '/' : '');
  const identity = /^[a-z]:\//i.test(directory) || directory.startsWith('//') ? directory.toLocaleLowerCase() : directory;
  const agent = session.agent || 'unknown';
  return {
    id: `${agent}::${session.clientProjectId || identity || 'unknown-project'}`,
    agent,
    name: session.clientProjectName || directory.split('/').filter(Boolean).pop() || '未识别项目',
    directory: formatMonitorPath(directory),
    directoryPath,
  };
}

export function clientProjectsFor(sessions = []) {
  const projects = new Map();
  for (const session of sessions) {
    const project = clientProjectFor(session);
    if (!projects.has(project.id)) projects.set(project.id, project);
  }
  return [...projects.values()];
}

export function activityTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  const date = new Date(value);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(date);
  if (today === day) return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

export function elapsedText(session) {
  const start = Date.parse(session.startedAt), end = session.endedAt ? Date.parse(session.endedAt) : ['running', 'active', 'waiting'].includes(session.status) ? Date.now() : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '—';
  const seconds = Math.floor((end - start) / 1000);
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m` : seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}
