import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';

const PAGE_SIZE = 24;
const MAX_TEXT_SIZE = 24000;
const redact = text => text.replace(/\b(?:sk-|sk-ant-|ghp_|gho_|github_pat_)[\w-]{16,}\b/g, '[已隐藏密钥]');

// Remove well-defined injected context wrappers so only the genuine user
// request and assistant replies reach the chat view. Plain instruction lists
// that are not wrapped are left to the per-agent filters below.
export function stripInjected(text) {
  return text
    .replace(/<system-reminder\b[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<environment_context\b[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<workspace_context\b[\s\S]*?<\/workspace_context>/gi, '')
    .replace(/<user_instructions\b[\s\S]*?<\/user_instructions>/gi, '')
    .replace(/<user-pasted-text\b[\s\S]*?<\/user-pasted-text>/gi, '')
    .replace(/<pasted_content\b[\s\S]*?<\/pasted_content>/gi, '')
    .trim();
}

const textOf = content => typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter(p => ['text', 'input_text', 'output_text'].includes(p?.type) && typeof p.text === 'string' && !p.thought).map(p => p.text).join('\n\n') : '';

function finish(role, raw, timestamp, id) {
  const body = redact(raw.trim());
  if (!body) return null;
  const at = Date.parse(timestamp);
  return {
    id, role, text: body.slice(0, MAX_TEXT_SIZE), truncated: body.length > MAX_TEXT_SIZE,
    timestamp: Number.isFinite(at) ? new Date(at).toISOString() : null,
  };
}
const hash = (role, key, text) => createHash('sha256').update(role).update(String(key)).update(text).digest('hex');

// JSONL agents beyond Codex/Claude. Returns a display message or null.
export function extraJsonlMessage(agent, record, offset) {
  if (!record || typeof record !== 'object') return null;
  const ts = record.timestamp ?? record.time;
  if (agent === 'dsh') {
    if (record.type === 'user/message') {
      const raw = stripInjected(textOf(record.data?.content));
      if (/^Time sampled while preparing\b/.test(raw)) return null;
      return finish('user', raw, ts, String(offset));
    }
    if (record.type === 'assistant/message') return finish('assistant', textOf(record.data?.message?.content), ts, String(offset));
    return null;
  }
  if (agent === 'workbuddy') {
    if (record.type !== 'message' || !['user', 'assistant'].includes(record.role)) return null;
    const raw = textOf(record.content);
    return finish(record.role, record.role === 'user' ? stripInjected(raw) : raw, ts, String(offset));
  }
  if (agent === 'kimi') {
    if (record.type === 'agent.message.appended') {
      const m = record.message?.message || {};
      if (!['user', 'assistant'].includes(m.role)) return null;
      const raw = textOf(m.content);
      return finish(m.role, m.role === 'user' ? stripInjected(raw) : raw, ts, hash(m.role, record.message?.meta?.messageId || m.id || offset, raw));
    }
    const envelope = record.message || record;
    if (envelope.type === 'TurnBegin') return finish('user', stripInjected(textOf(envelope.payload?.user_input)), ts, String(offset));
    return null;
  }
  if (agent === 'minimax') {
    const m = record.message;
    if (!m || !['user', 'assistant'].includes(m.role)) return null;
    const raw = textOf(m.content);
    return finish(m.role, m.role === 'user' ? stripInjected(raw) : raw, m.timestamp ?? ts, hash(m.role, record.message_id || offset, raw));
  }
  if (agent === 'qwencode' || agent === 'qoder') {
    if (!['user', 'assistant'].includes(record.type) || record.isMeta || record.isSidechain) return null;
    const raw = textOf(record.message?.parts ?? record.message?.content);
    return finish(record.type, record.type === 'user' ? stripInjected(raw) : raw, ts, hash(record.type, record.uuid || record.message?.id || offset, raw));
  }
  if (agent === 'copilot') {
    if (record.type === 'user.message') return finish('user', stripInjected(String(record.data?.content ?? '')), ts, String(offset));
    if (record.type === 'assistant.message') return finish('assistant', String(record.data?.content ?? ''), ts, hash('assistant', record.data?.messageId || offset, String(record.data?.content ?? '')));
    return null;
  }
  return null;
}

// Relative-path basename rules for the extra JSONL agents (sourcePath is
// trusted from the collector snapshot; we still block escape and symlinks).
export function extraBaseAllowed(agent, parts, base) {
  const name = base.toLowerCase();
  switch (agent) {
    case 'dsh': return parts[0] === 'sessions' && /^session\.v[34]\.jsonl(?:\.zstd)?$/.test(name);
    case 'workbuddy': return parts[0] === 'projects' && parts.length === 3 && name.endsWith('.jsonl');
    case 'kimi': return parts[0] === 'sessions' && name === 'wire.jsonl' && (parts.length === 3 || parts.length === 5);
    case 'minimax': return parts[0] === 'v2' && parts[1] === 'sessions' && name === 'messages.jsonl';
    case 'qwencode': return parts[0] === 'projects' && parts.includes('chats') && name.endsWith('.jsonl');
    case 'qoder': return parts[0] === 'projects' && name.endsWith('.jsonl');
    case 'copilot': return parts[0] === 'session-state' && name === 'events.jsonl';
    default: return false;
  }
}

export async function locate(root, sourcePath) {
  if (!root) return null;
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(sourcePath);
  const parts = path.relative(resolvedRoot, resolved).split(path.sep);
  if (!parts.length || parts.some(p => !p || p === '..')) return null;
  let file = resolvedRoot;
  let info = await lstat(file);
  if (!info.isDirectory() || info.isSymbolicLink()) return null;
  for (let i = 0; i < parts.length; i++) {
    file = path.join(file, parts[i]);
    info = await lstat(file);
    if (info.isSymbolicLink() || !(i === parts.length - 1 ? info.isFile() : info.isDirectory())) return null;
  }
  return { file, info, parts };
}

function openDb(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150; BEGIN');
  return db;
}

// OpenCode / QwenWork share a message+part transcript schema (no sequence
// column; order by rowid). QwenWork user parts carry injected wrappers.
export async function readMessagePartPage(session, root, cursor, { cleanUser = false } = {}) {
  let db;
  try {
    const located = await locate(root, session.sourcePath);
    if (!located) return { status: 'unavailable' };
    const fileId = `${located.info.dev}:${located.info.ino}:${located.info.birthtimeMs}`;
    if (cursor && cursor.fileId !== fileId) return { status: 'changed' };
    db = openDb(located.file);
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!tables.has('message') || !tables.has('part')) return { status: 'unavailable' };
    const messages = [];
    let before = null, exhausted = true;
    const rows = db.prepare('SELECT id, data, time_created, rowid AS rid FROM message WHERE session_id = ? AND rowid < ? ORDER BY rowid DESC');
    const parts = db.prepare('SELECT data FROM part WHERE message_id = ? ORDER BY time_created, id');
    for (const row of rows.iterate(session.nativeId, cursor?.before ?? Number.MAX_SAFE_INTEGER)) {
      before = row.rid;
      let data; try { data = JSON.parse(row.data); } catch { continue; }
      if (!['user', 'assistant'].includes(data?.role)) continue;
      const raw = parts.all(row.id).map(p => { try { return JSON.parse(p.data); } catch { return null; } })
        .filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n\n');
      const body = cleanUser && data.role === 'user' ? stripInjected(raw) : raw;
      const message = finish(data.role, body, data.time?.created ?? row.time_created, hash(data.role, row.id, body));
      if (!message) continue;
      messages.push(message);
      if (messages.length === PAGE_SIZE) { exhausted = false; break; }
    }
    return { status: 'ok', messages: messages.reverse(), next: exhausted || before === null ? null : { before, fileId } };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'error' };
  } finally { try { db?.close(); } catch { /* cleanup */ } }
}

// DSH appends independently zstd-compressed JSONL frames. Decompress the whole
// file (small) and page the decoded lines from the end.
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
function decodeDsh(buffer) {
  if (!buffer.subarray(0, 4).equals(ZSTD_MAGIC)) return buffer.toString('utf8');
  const starts = [];
  let at = buffer.indexOf(ZSTD_MAGIC);
  while (at >= 0) { starts.push(at); at = buffer.indexOf(ZSTD_MAGIC, at + 1); }
  let out = '';
  for (let i = 0; i < starts.length; i++) {
    const segment = buffer.subarray(starts[i], starts[i + 1] ?? buffer.length);
    try { out += zstdDecompressSync(segment, { maxOutputLength: 16 * 1024 * 1024 }).toString('utf8'); } catch { /* skip truncated frame */ }
  }
  return out;
}

export async function readDshPage(session, root, cursor) {
  try {
    const located = await locate(root, session.sourcePath);
    if (!located) return { status: 'unavailable' };
    const fileId = `${located.info.dev}:${located.info.ino}:${located.info.birthtimeMs}`;
    if (cursor && cursor.fileId !== fileId) return { status: 'changed' };
    const lines = decodeDsh(await readFile(located.file)).split('\n').filter(Boolean);
    const total = lines.length;
    const consumed = cursor?.before ?? 0;
    const messages = [];
    let index = Math.max(0, total - consumed);
    while (index > 0 && messages.length < PAGE_SIZE) {
      index--;
      let record; try { record = JSON.parse(lines[index]); } catch { continue; }
      const message = extraJsonlMessage('dsh', record, index);
      if (message) messages.push(message);
    }
    return { status: 'ok', messages: messages.reverse(), next: index > 0 ? { before: total - index, fileId } : null };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'error' };
  }
}

// Cursor stores user/assistant bubbles keyed by composer header order.
export async function readCursorPage(session, root, cursor) {
  let db;
  try {
    const located = await locate(root, session.sourcePath);
    if (!located) return { status: 'unavailable' };
    const fileId = `${located.info.dev}:${located.info.ino}:${located.info.birthtimeMs}`;
    if (cursor && cursor.fileId !== fileId) return { status: 'changed' };
    db = openDb(located.file);
    const row = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?').get(`composerData:${session.nativeId}`);
    if (!row) return { status: 'ok', messages: [], next: null };
    let headers; try { headers = JSON.parse(row.value).fullConversationHeadersOnly || []; } catch { headers = []; }
    const total = headers.length;
    const consumed = cursor?.before ?? 0;
    const start = Math.max(0, total - consumed);
    const messages = [];
    let index = start;
    const bubble = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?');
    while (index > 0 && messages.length < PAGE_SIZE) {
      index--;
      const id = headers[index]?.bubbleId;
      if (!id) continue;
      const b = bubble.get(`bubbleId:${session.nativeId}:${id}`);
      if (!b) continue;
      let v; try { v = JSON.parse(b.value); } catch { continue; }
      const role = v.type === 1 ? 'user' : v.type === 2 ? 'assistant' : null;
      if (!role || typeof v.text !== 'string' || !v.text.trim()) continue;
      const message = finish(role, v.text, v.createdAt ?? v.lastUpdatedAt, hash(role, id, v.text));
      if (message) messages.push(message);
    }
    return { status: 'ok', messages: messages.reverse(), next: index > 0 ? { before: total - index, fileId } : null };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'error' };
  } finally { try { db?.close(); } catch { /* cleanup */ } }
}