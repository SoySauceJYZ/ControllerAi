import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const PAGE_SIZE = 24;
const MAX_TEXT_SIZE = 24000;
// Same secret redaction as the JSONL transcript reader.
const redact = text => text.replace(/\b(?:sk-|sk-ant-|ghp_|gho_|github_pat_)[\w-]{16,}\b/g, '[已隐藏密钥]');

async function databaseFile(root) {
  if (!root) return null;
  const parts = ['cli', 'db', 'db.sqlite'];
  let file = path.resolve(root);
  let info = await lstat(file);
  if (!info.isDirectory() || info.isSymbolicLink()) return null;
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part);
    info = await lstat(file);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) return null;
  }
  return { file, info };
}

export async function readZcodeTranscriptPage(session, root, cursor = null) {
  let db;
  try {
    const located = await databaseFile(root);
    if (!located) return { status: 'unavailable' };
    const { file, info } = located;
    const fileId = `${info.dev}:${info.ino}:${info.birthtimeMs}`;
    if (cursor && cursor.fileId !== fileId) return { status: 'changed' };
    db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150; BEGIN');
    // Only the native message/part transcript fields are read. Synthetic and
    // model-only messages are injected context; reasoning and tool parts stay out.
    const messages = [];
    let before = null, exhausted = true;
    const rows = db.prepare('SELECT id, sequence, data, time_created FROM message WHERE session_id = ? AND sequence < ? ORDER BY sequence DESC');
    const parts = db.prepare('SELECT data FROM part WHERE message_id = ? ORDER BY sequence');
    for (const row of rows.iterate(session.nativeId, cursor?.before ?? Number.MAX_SAFE_INTEGER)) {
      before = row.sequence;
      let data;
      try { data = JSON.parse(row.data); } catch { continue; }
      if (data?.synthetic === true || data?.visibility === 'model-only' || !['user', 'assistant'].includes(data?.role)) continue;
      const text = parts.all(row.id).map(part => { try { return JSON.parse(part.data); } catch { return null; } })
        .filter(part => part?.type === 'text' && !part.synthetic && typeof part.text === 'string')
        .map(part => part.text).join('\n\n').trim();
      if (!text) continue;
      const body = redact(text);
      const created = Number.isSafeInteger(data.time?.created) && data.time.created > 0 ? data.time.created : row.time_created;
      messages.push({
        id: createHash('sha256').update(data.role).update(row.id).update(body).digest('hex'),
        role: data.role, text: body.slice(0, MAX_TEXT_SIZE), truncated: body.length > MAX_TEXT_SIZE,
        timestamp: Number.isSafeInteger(created) && created > 0 ? new Date(created).toISOString() : null,
      });
      if (messages.length === PAGE_SIZE) { exhausted = false; break; }
    }
    return { status: 'ok', messages: messages.reverse(), next: exhausted || before === 0 ? null : { before, fileId } };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'error' };
  } finally { try { db?.close(); } catch { /* Read-only connection cleanup. */ } }
}