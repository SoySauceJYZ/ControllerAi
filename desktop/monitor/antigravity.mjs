import { readdir, lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanText, finalizeTranscript, newTranscript } from './parsers.mjs';
import { monitorDay } from './calendar.mjs';
import { decodeAntigravityMetadata, mergeAntigravityUsage } from './antigravity-proto.mjs';

async function info(file, directory = false) {
  try { const value = await lstat(file); return !value.isSymbolicLink() && (directory ? value.isDirectory() : value.isFile()) ? value : null; } catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}
const iso = value => {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(typeof value === 'number' && value < 1e11 ? value * 1000 : value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
function workspace(value) {
  try {
    const uris = typeof value === 'string' ? JSON.parse(value) : value;
    const first = Array.isArray(uris) ? uris.find(uri => typeof uri === 'string') : null;
    if (!first) return '';
    const uri = new URL(first);
    return uri.protocol !== 'file:' ? '' : uri.hostname ? `\\\\${uri.hostname}${decodeURIComponent(uri.pathname).replaceAll('/', '\\')}` : decodeURIComponent(uri.pathname).replace(/^\/([a-z]:)/i, '$1');
  } catch { return ''; }
}
async function metadata(root) {
  const file = path.join(root, 'conversation_summaries.db'), rows = new Map();
  let db;
  try {
    if (!await info(file)) return rows;
    const { DatabaseSync } = await import('node:sqlite'); db = new DatabaseSync(file, { readOnly: true }); db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150');
    const columns = new Set(db.prepare('PRAGMA table_info(conversation_summaries)').all().map(row => row.name));
    const fields = ['conversation_id', 'title', 'last_modified_time', 'workspace_uris', 'project_id', 'status', 'killed', 'step_count'].filter(field => columns.has(field));
    if (!fields.includes('conversation_id')) return rows;
    for (const entry of db.prepare(`SELECT ${fields.join(', ')} FROM conversation_summaries`).iterate()) rows.set(String(entry.conversation_id), { title: cleanText(entry.title, 100), cwd: workspace(entry.workspace_uris), updatedAt: iso(entry.last_modified_time), nativeStatus: entry.status, killed: Boolean(entry.killed), stepCount: entry.step_count, sourcePath: file });
  } catch { rows.warning = 'Antigravity 会话索引暂时无法读取'; }
  finally { db?.close(); }
  return rows;
}
async function fingerprint(file) {
  const main = await info(file); if (!main) return null;
  const wal = await lstat(`${file}-wal`).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (wal?.isSymbolicLink()) throw new Error('Linked database journal is unsupported');
  return [main, wal].map(value => value ? `${value.dev}:${value.ino}:${value.size}:${value.mtimeMs}:${value.ctimeMs}` : '-').join('/');
}
async function readDatabase(file, cache) {
  const stamp = await fingerprint(file);
  if (!stamp) return null;
  if (cache.get(file)?.stamp === stamp) return cache.get(file).data;
  let db;
  const result = { candidates: [], malformed: 0, oversized: 0, records: 0, partial: false };
  try {
    const { DatabaseSync } = await import('node:sqlite'); db = new DatabaseSync(file, { readOnly: true }); db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150; BEGIN');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    if (!tables.has('steps') && !tables.has('gen_metadata')) throw new Error('Unsupported conversation schema');
    for (const kind of ['step', 'generation']) {
      const table = kind === 'step' ? 'steps' : 'gen_metadata';
      if (!tables.has(table)) continue;
      const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
      const field = kind === 'step' ? 'metadata' : 'data';
      if (!columns.has('idx') || !columns.has(field)) { result.malformed++; continue; }
      for (const row of db.prepare(`SELECT idx, CASE WHEN length(${field}) <= 33554432 THEN ${field} ELSE NULL END AS data, length(${field}) AS bytes FROM ${table} ORDER BY idx`).iterate()) {
        result.records++;
        if (row.bytes > 33554432) { result.oversized++; continue; }
        if (row.data === null) continue;
        try { result.candidates.push(...decodeAntigravityMetadata(row.data, kind, row.idx)); } catch { result.malformed++; }
      }
    }
    db.exec('COMMIT');
  } finally { db?.close(); }
  const anonymous = result.candidates.filter(value => !value.aliases.length);
  if (anonymous.length && new Set(result.candidates.map(value => value.fallbackKey.split(':')[0])).size > 1) {
    const identified = result.candidates.filter(value => value.aliases.length);
    result.candidates = identified.length ? identified : anonymous.filter(value => value.fallbackKey.startsWith('generation:'));
    result.partial = true;
  }
  // A WAL change during a read invalidates the fingerprint for the next scan.
  const after = await fingerprint(file);
  if (after === stamp) cache.set(file, { stamp, data: result });
  return result;
}

async function discovery(roots) {
  const found = new Map(), errors = [];
  async function add(root, managed) {
    if (!root || !await info(root, true)) return;
    const directory = path.basename(root) === 'conversations' ? path.dirname(root) : root;
    if (!await info(directory, true)) return;
    const key = process.platform === 'win32' ? directory.toLowerCase() : directory;
    if (!found.has(key) || managed) found.set(key, { root: directory, managed });
  }
  for (const root of [roots.antigravity, ...(roots.antigravityData || [])]) try { await add(root, false); } catch { errors.push('部分 Antigravity 数据目录无法读取'); }
  if (roots.t3) {
    try {
      const parents = [roots.t3, path.join(roots.t3, 'userdata'), path.join(roots.t3, 'userdata/providers'), path.join(roots.t3, 'userdata/providers/antigravity')];
      let available = true; for (const parent of parents) if (!await info(parent, true)) available = false;
      if (available) for (const entry of await readdir(parents.at(-1), { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || !/^[a-f0-9]{64}$/i.test(entry.name)) continue;
        await add(path.join(parents.at(-1), entry.name, 'antigravity-acp'), true);
      }
    } catch { errors.push('T3 Code 反重力托管目录暂时无法读取'); }
  }
  return { locations: [...found.values()], errors };
}

export async function collectAntigravity({ roots, cache, now }) {
  const discovered = await discovery(roots), errors = [...discovered.errors], entries = [], visited = new Set();
  let malformed = 0, oversized = 0;
  for (const location of discovered.locations) {
    const catalog = await metadata(location.root); if (catalog.warning) errors.push(catalog.warning);
    const databaseIds = new Map();
    const directory = path.join(location.root, 'conversations');
    try {
      if (await info(directory, true)) for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.isFile() && !entry.isSymbolicLink() && /^[\w-]+\.db$/i.test(entry.name)) databaseIds.set(entry.name.slice(0, -3), path.join(directory, entry.name));
      }
    } catch { errors.push('部分 Antigravity 对话目录无法读取'); }
    for (const id of new Set([...catalog.keys(), ...databaseIds.keys()])) {
      const native = { ...(catalog.get(id) || {}) }, file = databaseIds.get(id);
      let data = null, failed = false;
      if (file) {
        visited.add(file);
        try { data = await readDatabase(file, cache); malformed += data?.malformed || 0; oversized += data?.oversized || 0; }
        catch { failed = true; data = cache.get(file)?.data || null; errors.push('部分 Antigravity 用量数据库暂时无法读取'); }
        if (!native.cwd) {
          const sidecar = `${file.slice(0, -3)}.meta`;
          try { const stat = await info(sidecar); if (stat && stat.size <= 1024 * 1024) { const value = JSON.parse(await readFile(sidecar, 'utf8')); if (typeof value.cwd === 'string') native.cwd = value.cwd; } } catch { /* Optional native metadata. */ }
        }
      }
      if (data && data.records === 0 && native.stepCount === 0) continue; // Empty setup/catalog sessions have no execution history.
      entries.push({ id, native, data, file, failed, location });
    }
  }
  for (const key of cache.keys()) if (!visited.has(key)) cache.delete(key);
  // Shared request aliases deduplicate generation/step/retry copies and native
  // history copied into another profile or conversation.
  const owners = new Map();
  for (const [index, entry] of entries.entries()) {
    const previous = entries[owners.get(entry.id)];
    if (!previous || (!previous.native.cwd && entry.native.cwd) || (entry.native.updatedAt || '') > (previous.native.updatedAt || '') || (entry.location.managed && !previous.location.managed && entry.native.updatedAt === previous.native.updatedAt)) owners.set(entry.id, index);
  }
  const candidates = entries.flatMap(entry => (entry.data?.candidates || []).map(value => ({ ...value, owner: owners.get(entry.id) })));
  const unique = mergeAntigravityUsage(candidates), byId = new Map();
  for (const [owner, entry] of entries.entries()) {
    if (owners.get(entry.id) !== owner) continue;
    const copies = entries.filter(value => value.id === entry.id);
    const state = newTranscript('antigravity', entry.id), usages = unique.filter(value => value.owner === owner).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    state.workspace = entry.native.cwd || ''; state.malformed = copies.reduce((sum, copy) => sum + (copy.data?.malformed || 0) + (copy.failed || copy.data?.partial ? 1 : 0), 0); state.oversized = copies.reduce((sum, copy) => sum + (copy.data?.oversized || 0), 0);
    for (const [index, value] of usages.entries()) {
      state.responses.set(`request:${index}`, { ...value, day: monitorDay(value.timestamp) });
      if (value.timestamp !== null) { state.createdAt ??= value.timestamp; state.updatedAt = Math.max(state.updatedAt || 0, value.timestamp); state.activityDays.add(monitorDay(value.timestamp)); }
      state.model = cleanText(value.model, 100) || state.model;
      state.logs.push({ timestamp: value.timestamp === null ? null : new Date(value.timestamp).toISOString(), title: '模型用量记录', body: `${cleanText(value.model, 70) || '模型未记录'} · 输入 ${value.inputTokens} · 输出 ${value.outputTokens}` });
    }
    state.logs = state.logs.slice(-24);
    const nativeTime = entry.native.updatedAt ? Date.parse(entry.native.updatedAt) : null;
    if (nativeTime !== null) {
      state.updatedAt = Math.max(state.updatedAt || 0, nativeTime);
      state.activityDays.add(monitorDay(nativeTime));
    }
    const nativeStatus = String(entry.native.nativeStatus || '');
    if (entry.native.killed) state.status = 'stopped';
    else if (nativeStatus === 'CASCADE_RUN_STATUS_IDLE') state.status = 'idle';
    else if (nativeStatus === 'CASCADE_RUN_STATUS_RUNNING') state.status = 'running';
    state.statusReason = state.status === 'idle' ? 'Antigravity 原始会话状态为空闲' : state.status === 'running' ? 'Antigravity 原始会话状态为运行中' : state.status === 'stopped' ? 'Antigravity 记录了会话停止' : '本地记录未提供可核实的当前执行状态';
    state.latest = state.status === 'idle' ? '原客户端空闲' : state.status === 'running' ? '原客户端执行中' : usages.length ? '已读取模型用量记录' : '本地会话索引';
    const row = finalizeTranscript(state, { now, metadata: entry.native, sourcePath: entry.file || entry.native.sourcePath || '' });
    Object.assign(row, { updatedAt: state.updatedAt ? new Date(state.updatedAt).toISOString() : null, activeToday: row.activeToday || monitorDay(entry.native.updatedAt) === monitorDay(now), indexOnly: !entry.data, sourceClient: entry.location.managed ? 't3' : 'antigravity', sourceLabel: entry.location.managed ? 'T3 Code · Antigravity' : 'Antigravity', usageBasis: 'Antigravity 原始模型用量；按请求标识去重，输入含缓存读写，输出含推理子项；未使用文件修改时间推算用量日期' });
    const old = byId.get(row.id);
    if (!old || (row.totalTokens !== null && old.totalTokens === null) || (row.totalTokens ?? -1) > (old.totalTokens ?? -1) || (row.totalTokens === old.totalTokens && (row.updatedAt || '') > (old.updatedAt || ''))) byId.set(row.id, row);
  }
  const sessions = [...byId.values()], rootsRead = discovered.locations.map(location => location.root);
  return { sessions, source: { id: 'antigravity', name: 'Antigravity', root: rootsRead[0] || roots.antigravity || roots.t3 || '', roots: rootsRead, conversations: sessions.length, localConversations: sessions.filter(row => !row.indexOnly).length, errors: [...new Set(errors)].slice(0, 8), malformed, oversized, status: errors.length || malformed || oversized || entries.some(entry => entry.data?.partial) ? sessions.length ? 'partial' : 'error' : !rootsRead.length ? 'missing' : sessions.length ? 'ready' : 'empty' } };
}
