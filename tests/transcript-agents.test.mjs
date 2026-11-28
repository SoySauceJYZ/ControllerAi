import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readTranscriptPage } from '../desktop/monitor/transcript.mjs';

const ts = '2026-11-26T01:15:00Z';
const jsonl = rows => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
async function root(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'controller-transcript-agents-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function put(dir, parts, content) {
  const file = path.join(dir, ...parts);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

test('WorkBuddy, MiniMax, Qoder and Copilot transcripts show real text and strip injected context', async t => {
  const dir = await root(t);
  const wb = await put(dir, ['projects', 'p', 's.jsonl'], jsonl([
    { type: 'message', role: 'user', timestamp: ts, content: [{ type: 'input_text', text: '<system-reminder data-role="user-context">OS</system-reminder>真实问题' }] },
    { type: 'message', role: 'assistant', timestamp: ts, content: [{ type: 'output_text', text: '真实回答' }] },
    { type: 'ai-title', aiTitle: 'x' },
  ]));
  const wbPage = await readTranscriptPage({ agent: 'workbuddy', sourcePath: wb }, { workbuddy: dir });
  assert.deepEqual(wbPage.messages.map(m => [m.role, m.text]), [['user', '真实问题'], ['assistant', '真实回答']]);

  const mm = await put(dir, ['v2', 'sessions', 'x', 'messages.jsonl'], jsonl([
    { message_id: 'u1', message: { role: 'user', timestamp: ts, content: [{ type: 'text', text: '<system-reminder>ctx</system-reminder>部署网站' }] } },
    { message_id: 'a1', message: { role: 'assistant', timestamp: ts, content: [{ type: 'text', text: '好的' }, { type: 'toolCall', name: 'skill' }] } },
    { message_id: 't1', message: { role: 'toolResult', content: [{ type: 'text', text: 'HIDDEN' }] } },
  ]));
  const mmPage = await readTranscriptPage({ agent: 'minimax', sourcePath: mm }, { minimax: dir });
  assert.deepEqual(mmPage.messages.map(m => [m.role, m.text]), [['user', '部署网站'], ['assistant', '好的']]);

  const qo = await put(dir, ['projects', 'p', 'q.jsonl'], jsonl([
    { type: 'user', timestamp: ts, message: { content: '你好' } },
    { type: 'assistant', timestamp: ts, message: { id: 'm1', content: [{ type: 'text', text: '你好！' }] } },
  ]));
  const qoPage = await readTranscriptPage({ agent: 'qoder', sourcePath: qo }, { qoder: dir });
  assert.deepEqual(qoPage.messages.map(m => m.text), ['你好', '你好！']);

  const cp = await put(dir, ['session-state', 'id', 'events.jsonl'], jsonl([
    { type: 'user.message', timestamp: ts, data: { content: '你好' } },
    { type: 'assistant.message', timestamp: ts, data: { messageId: 'a', content: '你好！' } },
    { type: 'tool.execution_start', timestamp: ts, data: { toolName: 'x' } },
  ]));
  const cpPage = await readTranscriptPage({ agent: 'copilot', sourcePath: cp }, { copilot: dir });
  assert.deepEqual(cpPage.messages.map(m => m.text), ['你好', '你好！']);
});

test('OpenCode and QwenWork read message/part tables; QwenWork strips injected wrappers', async t => {
  const dir = await root(t);
  const makeDb = file => {
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
      CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
    return db;
  };
  const oc = path.join(dir, 'opencode.db');
  let db = makeDb(oc);
  const created = Date.parse(ts);
  db.prepare('INSERT INTO message VALUES (?,?,?,?,?)').run('u', 's', created, created, JSON.stringify({ role: 'user', time: { created } }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)').run('p1', 'u', 's', created, created, JSON.stringify({ type: 'text', text: '你好' }));
  db.prepare('INSERT INTO message VALUES (?,?,?,?,?)').run('a', 's', created, created, JSON.stringify({ role: 'assistant', time: { created } }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)').run('p2', 'a', 's', created, created, JSON.stringify({ type: 'reasoning', text: 'HIDDEN' }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)').run('p3', 'a', 's', created, created, JSON.stringify({ type: 'text', text: '你好！' }));
  db.close();
  const ocPage = await readTranscriptPage({ agent: 'opencode', nativeId: 's', sourcePath: oc }, { opencode: dir });
  assert.deepEqual(ocPage.messages.map(m => [m.role, m.text]), [['user', '你好'], ['assistant', '你好！']]);

  const qw = path.join(dir, 'qwenwork.db');
  db = makeDb(qw);
  db.prepare('INSERT INTO message VALUES (?,?,?,?,?)').run('u', 's', created, created, JSON.stringify({ role: 'user', time: { created } }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)').run('p1', 'u', 's', created, created,
    JSON.stringify({ type: 'text', text: '<workspace_context>ctx</workspace_context>真实请求' }));
  db.close();
  const qwPage = await readTranscriptPage({ agent: 'qwenwork', nativeId: 's', sourcePath: qw }, { qwenwork: dir });
  assert.deepEqual(qwPage.messages.map(m => m.text), ['真实请求']);
});

test('Cursor reads user/assistant bubbles in composer header order', async t => {
  const dir = await root(t);
  const file = path.join(dir, 'state.vscdb');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE cursorDiskKV (key TEXT, value TEXT)');
  const insert = db.prepare('INSERT INTO cursorDiskKV VALUES (?,?)');
  insert.run('composerData:c1', JSON.stringify({ composerId: 'c1', fullConversationHeadersOnly: [{ bubbleId: 'b1' }, { bubbleId: 'b2' }] }));
  insert.run('bubbleId:c1:b1', JSON.stringify({ type: 1, text: '用户问题' }));
  insert.run('bubbleId:c1:b2', JSON.stringify({ type: 2, text: '助手回答' }));
  db.close();
  const page = await readTranscriptPage({ agent: 'cursor', nativeId: 'c1', sourcePath: file }, { cursor: dir });
  assert.deepEqual(page.messages.map(m => [m.role, m.text]), [['user', '用户问题'], ['assistant', '助手回答']]);
  assert.equal(page.next, null);
});

test('DSH decompresses zstd frames and filters internal timing notices', async t => {
  const dir = await root(t);
  const { zstdCompressSync } = await import('node:zlib');
  const frame = rows => zstdCompressSync(Buffer.from(jsonl(rows)));
  const file = path.join(dir, 'sessions', 'x', 'session.v3.jsonl.zstd');
  await mkdir(path.dirname(file), { recursive: true });
  const a = frame([{ type: 'user/message', time: ts, data: { content: [{ type: 'text', text: '第一问' }] } }]);
  const b = frame([
    { type: 'user/message', time: ts, data: { content: [{ type: 'text', text: 'Time sampled while preparing turn 1, step 1: x' }] } },
    { type: 'assistant/message', time: ts, data: { message: { content: [{ type: 'text', text: '第一答' }] } } },
  ]);
  await writeFile(file, Buffer.concat([a, b]));
  const page = await readTranscriptPage({ agent: 'dsh', sourcePath: file }, { dsh: dir });
  assert.deepEqual(page.messages.map(m => [m.role, m.text]), [['user', '第一问'], ['assistant', '第一答']]);
});