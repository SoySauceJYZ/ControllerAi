import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { monitorDay } from '../desktop/monitor/calendar.mjs';
import { consumeCodex, consumeClaude, finalizeTranscript, newTranscript } from '../desktop/monitor/parsers.mjs';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';
import { monitorDateRange, sessionsForPeriod, tokenUsageFor, usageText } from '../src/monitor-data.js';

const now = Date.parse('2026-11-17T08:00:00Z');
const today = '2026-11-17';
const old = '2026-11-16T15:59:59Z';
const current = '2026-11-16T16:00:00Z';
const usage = (input, output) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: 0, reasoning_output_tokens: 0 });
const meta = (timestamp, extra = {}) => ({ type: 'session_meta', timestamp, payload: { id: 'sample', cwd: 'D:/sample', ...extra } });
const counter = (timestamp, input, output) => ({ type: 'event_msg', timestamp, payload: { type: 'token_count', info: { total_token_usage: usage(input, output) } } });
const response = (timestamp, id, input, output, cumulative) => ({ type: 'token_usage_record', timestamp, payload: { thread_id: 'sample', response_id: id, usage: usage(input, output), ...(cumulative ? { thread_token_usage: cumulative } : {}) } });
const assistant = (timestamp, id, input, output) => ({ type: 'assistant', timestamp, sessionId: 'sample', cwd: 'D:/sample', message: { id, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 5, cache_creation_input_tokens: 3 }, stop_reason: 'end_turn' } });
const codexState = records => { const state = newTranscript('codex', 'sample'); records.forEach(record => consumeCodex(state, record)); return state; };
const finish = state => finalizeTranscript(state, { now });

test('today uses the same UTC+8 midnight for worker and renderer, with invalid timestamps excluded', () => {
  assert.equal(monitorDay(old), '2026-11-16');
  assert.equal(monitorDay(current), today);
  for (const value of [undefined, null, '', 'invalid']) assert.equal(monitorDay(value), null);
});

test('Codex daily counter increments exclude yesterday and repeated cumulative snapshots', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20), counter(current, 150, 30), counter(current, 150, 30)]));
  assert.equal(row.totalTokens, 180);
  assert.equal(row.todayUsage.totalTokens, 60);
  assert.equal(row.todayUsage.inputTokens, 50);
  assert.equal(row.todayUsage.outputTokens, 10);
  assert.equal(row.todayUsage.usagePartial, false);
  assert.equal(row.activeToday, true);
});

test('a new Codex session today may attribute its first counter, but older, forked or missing metadata cannot', () => {
  assert.equal(finish(codexState([meta(current), counter(current, 100, 20)])).todayUsage.totalTokens, 120);
  for (const records of [[meta(old), counter(current, 100, 20)], [counter(current, 100, 20)], [meta(current, { forked_from_id: 'parent' }), counter(current, 100, 20)]]) {
    const row = finish(codexState(records));
    assert.equal(row.totalTokens, 120);
    assert.equal(row.todayUsage.totalTokens, null);
    assert.equal(row.todayUsage.usagePartial, true);
  }
});

test('Codex response records and cumulative counters do not charge the same usage twice', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20), response(current, 'r1', 50, 10, usage(150, 30)), counter(current, 150, 30)]));
  assert.equal(row.todayUsage.totalTokens, 60);
  assert.equal(row.todayUsage.usagePartial, false);
});

test('delayed legacy Codex snapshots cannot reset a newer thread counter and charge its increment again', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20), response(current, 'r1', 50, 10, usage(150, 30)), counter(current, 140, 28), response(current, 'r2', 50, 10, usage(200, 40)), counter(current, 150, 30)]));
  assert.equal(row.totalTokens, 240);
  assert.equal(row.todayUsage.totalTokens, 120);
  assert.equal(row.todayUsage.usagePartial, false);
});

test('a regressed same-format counter never resets the baseline for the next snapshot', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20), counter(current, 150, 30), counter(current, 140, 28), counter(current, 200, 40)]));
  assert.equal(row.totalTokens, 240);
  assert.equal(row.todayUsage.totalTokens, 120);
  assert.equal(row.todayUsage.usagePartial, true);
});

test('a resumed legacy-only client may advance the shared counter after newer-format history', () => {
  const row = finish(codexState([meta(old), response(old, 'r0', 100, 20, usage(100, 20)), counter(current, 150, 30), counter(current, 140, 28), counter(current, 200, 40)]));
  assert.equal(row.totalTokens, 240);
  assert.equal(row.todayUsage.totalTokens, 120);
  assert.equal(row.todayUsage.usagePartial, false);
});

test('Codex without a baseline retains a known response lower bound instead of charging lifetime usage', () => {
  const row = finish(codexState([meta(old), response(current, 'r1', 50, 10, usage(100000, 3000))]));
  assert.equal(row.todayUsage.totalTokens, 60);
  assert.equal(row.todayUsage.usagePartial, true);
  assert.equal(usageText(tokenUsageFor(sessionsForPeriod([row], 'today', today))), '≥ 60');
});

test('Codex counter resets never create negative daily usage or silently claim complete coverage', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20), counter(current, 10, 2), counter('2026-11-17T01:00:00Z', 20, 5)]));
  assert.equal(row.todayUsage.totalTokens, null);
  assert.equal(row.todayUsage.usagePartial, true);
});

test('Codex response-only records are dated and deduplicated, including unknown record dates', () => {
  const row = finish(codexState([meta(old), response(old, 'r0', 1000, 200), response(current, 'r1', 10, 2), response(current, 'r1', 10, 2)]));
  assert.equal(row.totalTokens, 1212);
  assert.equal(row.todayUsage.totalTokens, 12);
  const missing = finish(codexState([meta(old), response(undefined, 'r0', 1000, 200), response(current, 'r1', 10, 2)]));
  assert.equal(missing.todayUsage.totalTokens, 12);
  assert.equal(missing.todayUsage.usagePartial, true);
});

test('Claude daily messages exclude yesterday and deduplicate fragments with cache input counted once', () => {
  const state = newTranscript('claude', 'sample');
  [assistant(old, 'old', 1000, 200), assistant(current, 'new', 10, 2), assistant(current, 'new', 10, 4)].forEach(record => consumeClaude(state, record));
  const row = finish(state);
  assert.equal(row.todayUsage.totalTokens, 22);
  assert.equal(row.todayUsage.cachedInputTokens, 5);
  assert.equal(row.todayUsage.cacheWriteTokens, 3);
  assert.equal(row.totalTokens, 1230);
});

test('a Claude message spanning midnight is attributed once to its last usage record date', () => {
  const state = newTranscript('claude', 'sample');
  [assistant(old, 'same', 10, 2), assistant(current, 'same', 10, 4)].forEach(record => consumeClaude(state, record));
  assert.equal(finalizeTranscript(state, { now: Date.parse(old) }).todayUsage.totalTokens, 0);
  const row = finish(state);
  assert.equal(row.totalTokens, 22);
  assert.equal(row.todayUsage.totalTokens, 22);
});

test('daily Claude child usage shares parent deduplication and excludes historical child messages', () => {
  const parent = newTranscript('claude', 'sample'), child = newTranscript('claude', 'child');
  consumeClaude(parent, assistant(current, 'shared', 10, 2));
  consumeClaude(child, assistant(current, 'shared', 10, 2));
  consumeClaude(child, assistant(current, 'child-only', 20, 3));
  consumeClaude(child, assistant(old, 'old', 1000, 200));
  const row = finalizeTranscript(parent, { now, childStates: [child] });
  assert.equal(row.todayUsage.totalTokens, 51);
  assert.equal(row.activeToday, true);
});

test('quick and custom ranges use inclusive UTC+8 event days and never include out-of-range lifetime usage', () => {
  const state = newTranscript('claude', 'range-example');
  const records = [
    assistant('2026-11-10T15:59:59Z', 'too-old', 100, 0),
    assistant('2026-11-10T16:00:00Z', 'first-of-week', 10, 2),
    assistant(old, 'yesterday', 20, 2),
    assistant(current, 'today', 30, 2),
    assistant('2026-11-17T16:00:00Z', 'next-day', 40, 2),
  ];
  records.forEach(record => consumeClaude(state, record));
  const row = finish(state);
  const selected = (period, custom) => sessionsForPeriod([row], period, today, custom)[0];
  assert.deepEqual(monitorDateRange('week', '2027-01-03'), { start: '2026-12-28', end: '2027-01-03' });
  assert.equal(selected('yesterday').totalTokens, 30);
  assert.equal(selected('week').totalTokens, 90);
  assert.equal(selected('week').logs.length, 3);
  assert.equal(selected('custom', { start: '2026-11-16', end: today }).totalTokens, 70);
  assert.equal(selected('custom', { start: today, end: today }).totalTokens, 40);
  assert.equal(selected('custom', { start: today, end: '2026-11-16' }), undefined);
  assert.equal(selected('custom', { start: '2026-02-30', end: today }), undefined);
  assert.equal(selected('all').totalTokens, 248);
});

test('Codex ranges count a dated response once when the next cumulative counter crosses midnight', () => {
  const prior = '2026-11-16T08:00:00Z';
  const row = finish(codexState([
    meta(prior), counter(prior, 100, 20), response(old, 'earlier', 20, 5), counter(current, 160, 35),
  ]));
  assert.equal(sessionsForPeriod([row], 'yesterday', today)[0].totalTokens, 145);
  assert.equal(sessionsForPeriod([row], 'today', today)[0].totalTokens, 50);
  assert.equal(sessionsForPeriod([row], 'week', today)[0].totalTokens, 195);
  assert.equal(sessionsForPeriod([row], 'all', today)[0].totalTokens, 195);
});

test('today view never falls back to lifetime tokens for missing daily usage, including index-only rows', () => {
  const row = finish(codexState([meta(old), counter(old, 1000, 200), counter(current, 1050, 210)]));
  const indexed = { id: 'index', indexOnly: true, updatedAt: current, totalTokens: null, inputTokens: null };
  const missing = { id: 'missing', updatedAt: current, totalTokens: 9999999, inputTokens: 999999, cachedInputTokens: 500000 };
  const history = { id: 'history', updatedAt: old, totalTokens: 99999999 };
  const rows = sessionsForPeriod([row, indexed, missing, history], 'today', today);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].totalTokens, 60);
  assert.equal(rows[1].totalTokens, null);
  assert.equal(rows[2].inputTokens, null);
  assert.equal(rows[2].cachedInputTokens, null);
  assert.equal(usageText(tokenUsageFor(rows)), '≥ 60');
  assert.equal(sessionsForPeriod([row, indexed, missing, history], 'all', today).length, 4);
  assert.equal(sessionsForPeriod([row], 'all', today)[0].totalTokens, 1260);
  assert.equal(row.totalTokens, 1260);
});

test('today list and detail logs use event dates rather than newer lifetime metadata or undated rows', () => {
  const row = finish(codexState([meta(old), counter(old, 100, 20)]));
  row.updatedAt = current;
  assert.deepEqual(sessionsForPeriod([row, {}], 'today', today), []);
  const fresh = { ...row, activeToday: true, logs: [{ timestamp: old }, { timestamp: current }, { timestamp: null }] };
  assert.equal(sessionsForPeriod([fresh], 'today', today)[0].logs.length, 1);
});

test('the collector rolls today over without new file writes and ignores touched historical logs', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-period-test-'));
  t.after(async () => {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('orbit-period-test-')) throw new Error('Invalid test cleanup');
    await rm(root, { recursive: true, force: true });
  });
  const codexRoot = path.join(root, 'codex'), claudeRoot = path.join(root, 'claude');
  const dir = path.join(codexRoot, 'sessions/2026/11/16');
  await mkdir(dir, { recursive: true }); await mkdir(claudeRoot);
  const file = path.join(dir, 'rollout-sample.jsonl');
  await writeFile(file, [meta(old), counter(old, 100, 20)].map(record => JSON.stringify(record)).join('\n') + '\n');
  await utimes(file, new Date(now), new Date(now));
  let clock = Date.parse(old);
  const collector = new MonitorCollector({ roots: { codex: codexRoot, claude: claudeRoot }, now: () => clock });
  const before = await collector.scan();
  assert.equal(before.day, '2026-11-16'); assert.equal(before.sessions[0].todayUsage.totalTokens, 120);
  clock = now;
  const after = await collector.scan();
  assert.equal(after.day, today); assert.equal(after.sessions[0].activeToday, false);
  assert.equal(after.sessions[0].todayUsage.totalTokens, 0);
  assert.equal(sessionsForPeriod(after.sessions, 'today', today).length, 0);
});
