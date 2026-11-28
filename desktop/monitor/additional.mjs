import { readdir, lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { JsonlCursor } from './jsonl.mjs';
import { ZstdJsonlCursor } from './zstd-jsonl.mjs';
import { consumeDsh, consumeWorkbuddy, consumeKimi, finalizeTranscript, newTranscript } from './parsers.mjs';
import { monitorAgents } from './agents.mjs';
import { collectAntigravity } from './antigravity.mjs';
import { collectQwenwork } from './qwenwork.mjs';
import { collectZcode } from './zcode.mjs';
import { collectMiniMax } from './minimax.mjs';
import { collectTrae } from './trae.mjs';
import { collectOpenCode } from './opencode.mjs';
import { collectCopilot } from './copilot.mjs';
import { collectCursor } from './cursor.mjs';
import { collectCodingCli } from './coding-cli.mjs';

const adapters = { opencode: collectOpenCode, copilot: collectCopilot, cursor: collectCursor, qwencode: collectCodingCli, qoder: collectCodingCli };

async function ordinary(file, directory = false) {
  try { const info = await lstat(file); return !info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()); } catch { return false; }
}
async function json(file) {
  if (!await ordinary(file) || (await lstat(file)).size > 4 * 1024 * 1024) return null;
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}
async function inventory(root, accept, maxDepth = 4) {
  const files = [];
  async function walk(directory, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && accept(entry.name, path.relative(root, file).split(path.sep))) files.push(file);
    }
  }
  if (await ordinary(root, true)) await walk(root, 0);
  return files;
}
const iso = value => {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(typeof value === 'number' && value < 1e11 ? value * 1000 : value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

async function workbuddyMetadata(root) {
  const records = new Map(), file = path.join(root, 'workbuddy.db');
  if (!await ordinary(file)) return records;
  let db;
  try {
    const { DatabaseSync } = await import('node:sqlite'); db = new DatabaseSync(file, { readOnly: true }); db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150');
    const columns = new Set(db.prepare('PRAGMA table_info(sessions)').all().map(row => row.name));
    const fields = ['id', 'cwd', 'title', 'custom_title', 'status', 'created_at', 'updated_at', 'last_activity_at', 'deleted_at', 'project_id', 'model'].filter(field => columns.has(field));
    if (!fields.includes('id')) return records;
    for (const row of db.prepare(`SELECT ${fields.join(', ')} FROM sessions`).all()) {
      if (row.deleted_at) continue;
      records.set(row.id, { title: row.custom_title || row.title, cwd: row.cwd, model: row.model, projectId: row.project_id || null, createdAt: iso(row.created_at), updatedAt: iso(row.last_activity_at || row.updated_at), nativeStatus: row.status });
    }
  } catch { records.warning = 'WorkBuddy 本地索引暂时无法读取'; }
  finally { db?.close(); }
  return records;
}

async function kimiDirectories(root) {
  const records = new Map(), metadata = await json(path.join(root, 'kimi.json'));
  for (const item of metadata?.work_dirs || []) {
    if (typeof item.path !== 'string') continue;
    const hash = createHash('md5').update(item.path).digest('hex');
    records.set(item.kaos && item.kaos !== 'local' ? `${item.kaos}_${hash}` : hash, item.path);
  }
  const projects = await json(path.join(root, 'projects.json'));
  for (const [id, item] of Object.entries(projects?.projects || {})) if (typeof item.root === 'string') records.set(id, item.root);
  return records;
}

export async function collectAdditional({ roots, cursors, retained, now, onProgress, antigravityCache = new Map() }) {
  const sessions = [], sources = [];
  for (const agent of monitorAgents.filter(agent => !['codex', 'claude'].includes(agent.id))) {
    if (adapters[agent.id]) {
      const result = await adapters[agent.id]({ roots, agent: agent.id, cursors, retained, now, onProgress });
      if (result) { sessions.push(...result.sessions); sources.push(result.source); }
      continue;
    }
    if (agent.id === 'trae') {
      const result = await collectTrae({ roots, cursors, retained, now, onProgress });
      if (result) { sessions.push(...result.sessions); sources.push(result.source); }
      continue;
    }
    if (agent.id === 'minimax') {
      if (!roots.minimax) continue;
      const result = await collectMiniMax({ root: roots.minimax, cursors, retained, now, onProgress });
      sessions.push(...result.sessions);
      sources.push(result.source);
      continue;
    }
    if (agent.id === 'zcode' || agent.id === 'qwenwork') {
      const root = roots[agent.id];
      if (!root) continue;
      const result = agent.id === 'zcode' ? await collectZcode({ root, now })
        : await collectQwenwork({ root, desktopRoot: roots.qwenworkDesktop, cursors, retained, now });
      sessions.push(...result.sessions);
      sources.push(result.source);
      continue;
    }
    if (agent.id === 'antigravity') {
      if (!roots.antigravity && !roots.t3 && !roots.antigravityData?.length) continue;
      try { const result = await collectAntigravity({ roots, cache: antigravityCache, now }); sessions.push(...result.sessions); sources.push(result.source); }
      catch { sources.push({ ...agent, root: roots.antigravity || roots.t3 || '', status: 'error', conversations: 0, localConversations: 0, errors: ['反重力本地来源暂时无法读取'], malformed: 0, oversized: 0 }); }
      continue;
    }
    const root = roots[agent.id];
    if (!root && !(agent.id === 'kimi' && roots.kimiWork)) continue;
    const candidates = agent.id === 'kimi' ? [root, roots.kimiWork, roots.kimiWork && path.join(roots.kimiWork, 'daimon/runtime/kimi-code/home')].filter(Boolean) : [root];
    const availableRoots = [];
    for (const candidate of [...new Set(candidates)]) if (await ordinary(candidate, true)) availableRoots.push(candidate);
    const source = { ...agent, root: root || roots.kimiWork, roots: candidates, status: availableRoots.length ? 'ready' : 'missing', conversations: 0, localConversations: 0, errors: [], malformed: 0, oversized: 0 };
    const byId = new Map();
    try {
      for (const candidate of availableRoots) {
        const base = path.join(candidate, agent.id === 'workbuddy' ? 'projects' : 'sessions');
        const files = await inventory(base, (name, parts) => agent.id === 'dsh' ? /^session\.v[34]\.jsonl(?:\.zstd)?$/.test(name) && parts.length <= 3 : agent.id === 'workbuddy' ? name.endsWith('.jsonl') && parts.length === 2 : name === 'wire.jsonl' && (parts.length === 3 || parts.length === 5 && parts[2] === 'agents'));
        const metadata = agent.id === 'workbuddy' ? await workbuddyMetadata(candidate) : new Map();
        const directories = agent.id === 'kimi' ? await kimiDirectories(candidate) : new Map();
        if (metadata.warning) source.errors.push(metadata.warning);
        let completed = 0;
        const loaded = [];
        for (const file of files) {
          retained.add(file);
          try {
            const parts = path.relative(base, file).split(path.sep);
            const v2 = agent.id === 'kimi' && parts.length === 5;
            const fallback = agent.id === 'workbuddy' ? path.basename(file, '.jsonl') : v2 ? parts[1] : path.basename(path.dirname(file)).replace(/^session-/, '');
            let cursor = cursors.get(file);
            if (!cursor) { const Reader = file.endsWith('.zstd') ? ZstdJsonlCursor : JsonlCursor; cursor = new Reader(() => newTranscript(agent.id, fallback), agent.id === 'dsh' ? consumeDsh : agent.id === 'workbuddy' ? consumeWorkbuddy : consumeKimi); cursors.set(file, cursor); }
            const state = await cursor.update(file);
            const native = metadata.get(state.nativeId) || {};
            if (agent.id === 'kimi') {
              const sessionDirectory = v2 ? path.join(base, parts[0], parts[1]) : path.dirname(file);
              const stored = await json(path.join(sessionDirectory, 'state.json'));
              native.cwd = directories.get(parts[0]) || stored?.workDir || '';
              native.title = stored?.custom_title || stored?.title || '';
              native.projectId = v2 ? parts[0] : null;
            }
            loaded.push({ state, native, file, group: v2 ? `${parts[0]}/${parts[1]}` : null, child: v2 && parts[3] !== 'main' });
            source.malformed += state.malformed; source.oversized += state.oversized;
          } catch { source.errors.push('部分会话文件暂时无法读取'); }
          if (++completed % 5 === 0) onProgress({ agent: agent.id, completed, total: files.length });
        }
        for (const { state, native, file, group, child } of loaded) {
            if (child && loaded.some(entry => !entry.child && entry.group === group)) continue;
            const children = child ? [] : loaded.filter(entry => entry.child && entry.group === group).map(entry => entry.state);
            const row = finalizeTranscript(state, { now, metadata: native, sourcePath: file, childStates: children });
            if (agent.id === 'workbuddy' && native.nativeStatus === 'completed') { row.status = 'done'; row.statusReason = 'WorkBuddy 原生索引记录了会话完成'; }
            if (agent.id === 'workbuddy' && native.nativeStatus === 'error') { row.status = 'error'; row.statusReason = 'WorkBuddy 原生索引记录了执行错误'; }
            const previous = byId.get(row.id);
            if (!previous || (row.updatedAt || '') > (previous.updatedAt || '')) byId.set(row.id, row);
        }
      }
    } catch { source.errors.push('本地会话目录暂时无法读取'); }
    source.conversations = byId.size; source.localConversations = [...byId.values()].filter(row => !row.indexOnly).length;
    if (source.errors.length || source.malformed || source.oversized) source.status = byId.size ? 'partial' : 'error';
    else if (availableRoots.length && !byId.size) source.status = 'empty';
    source.errors = [...new Set(source.errors)].slice(0, 8);
    sources.push(source); sessions.push(...byId.values());
  }
  return { sources, sessions };
}
