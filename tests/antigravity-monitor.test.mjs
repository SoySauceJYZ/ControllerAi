import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { protobufFields, decodeAntigravityMetadata, mergeAntigravityUsage } from '../desktop/monitor/antigravity-proto.mjs';
import { MonitorCollector } from '../desktop/monitor/collector.mjs';

const now = Date.parse('2026-11-18T08:00:00Z'), old = now - 86400000, id = '00000000-0000-4000-8000-000000000001';
const integer = input => { let value = BigInt(input), bytes = []; do { const byte = Number(value & 127n); value >>= 7n; bytes.push(byte | (value ? 128 : 0)); } while (value); return Buffer.from(bytes); };
const v = (field, value) => Buffer.concat([integer(field * 8), integer(value)]);
const b = (field, value) => { const data = typeof value === 'string' ? Buffer.from(value) : value; return Buffer.concat([integer(field * 8 + 2), integer(data.length), data]); };
const proto = (...fields) => Buffer.concat(fields);
const time = at => proto(v(1, Math.floor(at / 1000)), v(2, at % 1000 * 1e6));
const usage = (request = 'request-one', extra = []) => proto(v(1, 9876), v(2, 100), v(3, 20), v(4, 10), v(5, 50), v(9, 7), v(10, 13), ...(request ? [b(11, request), b(7, `trace-${request}`)] : []), ...extra);
const generation = (bill = usage(), at = now, retry) => proto(b(1, proto(v(3, 9876), b(4, bill), ...(at === null ? [] : [b(9, b(4, time(at)))]), b(19, 'Fixture Model'), ...(retry ? [b(17, b(2, retry))] : []))), b(90, 'PROMPT-CANARY-NOT-FOR-THE-UI'));
const step = (bill = usage(), at = now, retry) => proto(...(at === null ? [] : [b(1, time(at)), b(8, time(at))]), b(9, bill), b(24, proto(v(1, 9876), b(12, 'Fixture Model'))), ...(retry ? [b(28, b(2, retry))] : []));

async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-antigravity-test-'));
  t.after(async () => { if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('orbit-antigravity-test-')) throw new Error('Invalid cleanup'); await rm(root, { recursive: true, force: true }); });
  return root;
}
async function database(root, { session = id, rows = [[generation(), step()]], date = now } = {}) {
  await mkdir(path.join(root, 'conversations'), { recursive: true });
  const file = path.join(root, 'conversations', `${session}.db`), db = new DatabaseSync(file);
  db.exec('CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB); CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB)');
  rows.forEach(([gen, metadata], index) => { if (gen) db.prepare('INSERT INTO gen_metadata VALUES (?,?)').run(index, gen); if (metadata) db.prepare('INSERT INTO steps VALUES (?,?)').run(index, metadata); }); db.close();
  const summaries = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
  summaries.exec('CREATE TABLE IF NOT EXISTS conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, workspace_uris TEXT, last_modified_time TEXT, status TEXT, step_count INTEGER)');
  summaries.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?)').run(session, 'Synthetic conversation', '["file:///D:/Native/Fixture"]', new Date(date).toISOString(), 'CASCADE_RUN_STATUS_IDLE', rows.length); summaries.close();
  return file;
}
const managed = root => path.join(root, 'userdata/providers/antigravity', 'f'.repeat(64), 'antigravity-acp');

test('protobuf parsing rejects truncated, oversized integer and invalid wire data instead of inventing zero counters', () => {
  for (const input of [Buffer.from([8, 128]), Buffer.from([0]), Buffer.from([11]), Buffer.from([10, 8, 1]), Buffer.from([8, ...Array(10).fill(255)])]) assert.throws(() => protobufFields(input));
  const extended = proto(usage(), integer(80 * 8 + 1), Buffer.alloc(8), integer(81 * 8 + 5), Buffer.alloc(4));
  assert.equal(protobufFields(extended).get(2)[0], 100);
});

test('Antigravity input includes cache once and reasoning remains inside output', () => {
  const [bill] = decodeAntigravityMetadata(generation(), 'generation', 0);
  assert.equal(bill.inputTokens, 160); assert.equal(bill.outputTokens, 20); assert.equal(bill.totalTokens, 180); assert.equal(bill.reasoningTokens, 7); assert.equal(bill.timestamp, now);
  const [alternate] = decodeAntigravityMetadata(step(proto(v(2, 100), v(9, 7), v(10, 13))), 'step', 0);
  assert.equal(alternate.outputTokens, 20);
});

test('step, generation and retry copies deduplicate through shared request aliases', () => {
  const candidates = [...decodeAntigravityMetadata(generation(usage(), now, usage('retry')), 'generation', 0), ...decodeAntigravityMetadata(step(usage(), now, usage('retry')), 'step', 1)];
  const result = mergeAntigravityUsage(candidates);
  assert.equal(result.length, 2); assert.equal(result.reduce((sum, row) => sum + row.totalTokens, 0), 360);
  assert.ok(!JSON.stringify(result).includes('PROMPT-CANARY'));
});

test('alias bridges merge earlier groups and retain the earliest owner/timestamp', () => {
  const base = decodeAntigravityMetadata(generation(), 'generation', 0)[0];
  const result = mergeAntigravityUsage([{ ...base, aliases: ['11:a'], timestamp: old, owner: 0 }, { ...base, aliases: ['7:b'], owner: 1 }, { ...base, aliases: ['11:a', '7:b'], owner: 2 }]);
  assert.equal(result.length, 1); assert.equal(result[0].totalTokens, 180); assert.equal(result[0].owner, 0); assert.equal(result[0].timestamp, old);
});

test('T3 managed profiles are discovered and surfaced under Antigravity with real metadata and usage', async t => {
  const root = await temporary(t), file = await database(managed(root));
  await writeFile(path.join(root, 'userdata/client-settings.json'), 'SETTINGS-CANARY-DO-NOT-READ');
  await writeFile(path.join(root, 'userdata/providers/antigravity', 'f'.repeat(64), 'oauth_creds.json'), 'CREDENTIAL-CANARY-DO-NOT-READ');
  const before = await readFile(file), collector = new MonitorCollector({ roots: { t3: root }, now: () => now }), snapshot = await collector.scan();
  assert.equal(snapshot.sources[0].status, 'ready'); assert.equal(snapshot.sessions.length, 1);
  const row = snapshot.sessions[0];
  assert.equal(row.agent, 'antigravity'); assert.equal(row.sourceClient, 't3'); assert.equal(row.sourceLabel, 'T3 Code · Antigravity'); assert.equal(row.workspace, 'D:/Native/Fixture'); assert.equal(row.totalTokens, 180); assert.equal(row.todayUsage.totalTokens, 180); assert.equal(row.status, 'idle');
  assert.ok(before.equals(await readFile(file))); assert.ok(!JSON.stringify(snapshot).includes('CREDENTIAL-CANARY')); assert.equal(collector.antigravityCache.size, 1);
});

test('T3 jumps map an exact provider ID to a unique existing app thread', async t => {
  const root = await temporary(t);
  const environmentId = '00000000-0000-4000-8000-000000000008';
  const threadId = '00000000-0000-4000-8000-000000000009';
  const otherThreadId = '00000000-0000-4000-8000-000000000010';
  await database(managed(root));
  await writeFile(path.join(root, 'userdata/environment-id'), `${environmentId}\n`);
  const file = path.join(root, 'userdata/statev2.sqlite');
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, deleted_at TEXT); CREATE TABLE orchestration_v2_projection_provider_threads (thread_id TEXT, driver TEXT, payload_json TEXT)');
    const addThread = db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)');
    addThread.run(threadId, null);
    addThread.run(otherThreadId, '2026-11-01');
    const addRef = db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?)');
    const ref = JSON.stringify({ nativeThreadRef: { nativeId: id, driver: 'antigravity', strength: 'strong' } });
    addRef.run(threadId, 'antigravity', ref);
    addRef.run(otherThreadId, 'antigravity', ref);
    addRef.run(threadId, 'antigravity', '{incomplete json');
    addRef.run(threadId, 'antigravity', '{"nativeThreadRef":"unrecognized format"}');
    const collector = new MonitorCollector({ roots: { t3: root }, now: () => now });
    const known = (await collector.scan()).sessions[0];
    assert.deepEqual(known.t3Conversation, { environmentId, threadId });
    assert.equal(known.totalTokens, 180);

    db.exec('UPDATE orchestration_v2_projection_threads SET deleted_at=NULL');
    const ambiguous = (await collector.scan()).sessions[0];
    assert.equal(ambiguous.t3Conversation, undefined);
    assert.equal(ambiguous.totalTokens, 180);
  } finally { db.close(); }
});

test('today uses model-event dates and never reassigns lifetime usage using DB modification or summary dates', async t => {
  const root = await temporary(t), file = await database(root, { rows: [[generation(usage('yesterday'), old), step(usage('yesterday'), old)], [generation(usage('today')), step(usage('today'))]] });
  await utimes(file, new Date(now + 86400000), new Date(now + 86400000));
  const snapshot = await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].totalTokens, 360); assert.equal(snapshot.sessions[0].todayUsage.totalTokens, 180);
});

test('missing event timestamps preserve lifetime usage but keep daily attribution unknown', async t => {
  const root = await temporary(t); await database(root, { rows: [[generation(usage(), null), step(usage(), null)]] });
  const row = (await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan()).sessions[0];
  assert.equal(row.totalTokens, 180); assert.equal(row.todayUsage.totalTokens, null); assert.equal(row.todayUsage.usagePartial, true);
});

test('database and WAL changes invalidate the read cache without touching original history', async t => {
  const root = await temporary(t), file = await database(root), collector = new MonitorCollector({ roots: { antigravity: root }, now: () => now });
  await collector.scan(); const writer = new DatabaseSync(file);
  try {
    writer.exec('PRAGMA journal_mode=WAL'); writer.prepare('INSERT INTO gen_metadata VALUES (?,?)').run(1, generation(usage('second')));
    const snapshot = await collector.scan(); assert.equal(snapshot.sessions[0].totalTokens, 360);
    assert.equal((await collector.scan()).sessions[0].totalTokens, 360);
  } finally { writer.close(); }
});

test('malformed metadata marks known usage as partial and does not erase valid rows', async t => {
  const root = await temporary(t); await database(root, { rows: [[generation(), step()], [Buffer.from([0]), null]] });
  const snapshot = await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].totalTokens, 180); assert.equal(snapshot.sessions[0].usagePartial, true); assert.equal(snapshot.sources[0].status, 'partial');
});

test('identifier-free overlapping metadata stays a partial lower bound instead of charging both tables', async t => {
  const root = await temporary(t); await database(root, { rows: [[generation(usage(null)), step(usage(null))]] });
  const snapshot = await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions[0].totalTokens, 180); assert.equal(snapshot.sessions[0].usagePartial, true);
});

test('duplicate profiles and inherited request copies do not increase total consumption', async t => {
  const root = await temporary(t), standalone = path.join(root, 'standalone'), t3 = path.join(root, 't3');
  await database(standalone); await database(managed(t3));
  const duplicate = await new MonitorCollector({ roots: { antigravity: standalone, t3 }, now: () => now }).scan();
  assert.equal(duplicate.sessions.length, 1); assert.equal(duplicate.sessions[0].totalTokens, 180);
  await database(managed(t3), { session: '00000000-0000-4000-8000-000000000002', rows: [[generation(), step()], [generation(usage('branch-own')), step(usage('branch-own'))]] });
  const branches = await new MonitorCollector({ roots: { antigravity: standalone, t3 }, now: () => now }).scan();
  assert.equal(branches.sessions.reduce((sum, row) => sum + (row.totalTokens || 0), 0), 360);
});

test('empty managed catalog sessions are omitted while summary-only conversations remain unknown', async t => {
  const root = await temporary(t); await database(root, { rows: [] });
  const snapshot = await new MonitorCollector({ roots: { antigravity: root }, now: () => now }).scan();
  assert.equal(snapshot.sessions.length, 0); assert.equal(snapshot.sources[0].status, 'empty');
});

test('different copies of the same conversation retain all unique requests in one monitored row', async t => {
  const root = await temporary(t), standalone = path.join(root, 'standalone'), t3 = path.join(root, 't3');
  await database(standalone, { rows: [[generation(usage('shared')), step(usage('shared'))], [generation(usage('native-only')), step(usage('native-only'))]] });
  await database(managed(t3), { rows: [[generation(usage('shared')), step(usage('shared'))], [generation(usage('managed-only')), step(usage('managed-only'))]] });
  const snapshot = await new MonitorCollector({ roots: { antigravity: standalone, t3 }, now: () => now }).scan();
  assert.equal(snapshot.sessions.length, 1); assert.equal(snapshot.sessions[0].totalTokens, 540); assert.equal(snapshot.sessions[0].todayUsage.totalTokens, 540); assert.equal(snapshot.sessions[0].sourceClient, 't3');
});
