import { lstat, readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { monitorDay } from './calendar.mjs';
import { explorerPath } from '../windows-path.mjs';

export const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
export const nativeId = value => typeof value === 'string' && /^[\w.-]{1,170}$/.test(value) && value !== '.' && value !== '..' ? value : '';
export function timestamp(value) {
  const at = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at > 0 && at <= 8.64e15 ? at : null;
}
export function parseObject(value) {
  try {
    const data = JSON.parse(String(value));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

export function localDirectory(value) {
  if (typeof value !== 'string' || !value || value.length > 32767 || /[\x00-\x1f]/.test(value)) return '';
  if (value.startsWith('file:')) {
    try {
      const uri = new URL(value);
      if (uri.search || uri.hash || uri.username || uri.password || uri.port) return '';
      const location = decodeURIComponent(uri.pathname);
      value = uri.hostname && uri.hostname !== 'localhost' ? `//${uri.hostname}${location}` : location.replace(/^\/(?=[a-z]:\/)/i, '');
    } catch { return ''; }
  }
  return explorerPath(value) || (!/[\x00-\x1f]/.test(value) && /^\/(?!\/)/.test(value) ? value : '');
}

export async function nativePath(root, parts, directory = false) {
  if (!root) return '';
  const segments = [root, ...parts];
  let file = '';
  for (const [index, part] of segments.entries()) {
    if (index && (!part || /[<>:"/\\|?*\x00-\x1f]/.test(part) || part === '.' || part === '..')) return '';
    file = index ? path.join(file, part) : part;
    try {
      const entry = await lstat(file);
      if (entry.isSymbolicLink() || !(index < segments.length - 1 || directory ? entry.isDirectory() : entry.isFile())) return '';
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return '';
      throw error;
    }
  }
  return file;
}

export async function directoryEntries(root, parts = []) {
  const directory = await nativePath(root, parts, true);
  return directory ? readdir(directory, { withFileTypes: true }) : [];
}

export async function smallFile(root, parts, limit = 512 * 1024) {
  const file = await nativePath(root, parts);
  return file && (await lstat(file)).size <= limit ? readFile(file, 'utf8') : '';
}

export function readDatabase(file, read) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150; BEGIN');
    return read(db);
  } finally { db.close(); }
}

export const columnsFor = (db, table) => new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
export const nativeRows = (db, table, required, optional = []) => {
  const columns = columnsFor(db, table);
  if (!required.every(field => columns.has(field))) return null;
  return db.prepare(`SELECT ${[...required, ...optional.filter(field => columns.has(field))].join(', ')} FROM ${table}`);
};

export function modelUsage(input, output, read, write, reasoning) {
  if (count(input) === null || count(output) === null || !Number.isSafeInteger(input + output)) return null;
  return { inputTokens: input, outputTokens: output, totalTokens: input + output, cachedInputTokens: count(read),
    cacheWriteTokens: count(write), reasoningTokens: count(reasoning) };
}

export function keepUsage(state, key, usage, at) {
  if (!usage) return;
  const previous = state.responses.get(key);
  if (!previous || previous.timestamp === null && at !== null) state.responses.set(key, { ...usage, timestamp: at, day: monitorDay(at) });
}

export function sourceResult(id, name, root, available, sessions, issues = {}) {
  const { malformed = 0, oversized = 0, errors = [], roots } = issues;
  const partial = errors.length || malformed || oversized;
  return { sessions, source: { id, name, root, ...(roots && { roots }), malformed, oversized, errors: [...new Set(errors)],
    status: partial ? sessions.length ? 'partial' : 'error' : sessions.length ? 'ready' : available ? 'empty' : 'missing',
    conversations: sessions.length, localConversations: sessions.filter(row => !row.indexOnly).length } };
}
