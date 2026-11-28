import { readdir, lstat, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { JsonlCursor } from './jsonl.mjs';
import { cleanText, consumeClaude, consumeCodex, finalizeTranscript, newTranscript } from './parsers.mjs';
import { monitorDay } from './calendar.mjs';
import { collectAdditional } from './additional.mjs';
import { attachT3ConversationTargets } from './t3-links.mjs';
import { attachClaudeDesktopTargets } from './claude-desktop-links.mjs';

export function defaultRoots(env = process.env, home = os.homedir()) {
  const expand = value => path.resolve(value.replace(/^~[\\/]/, `${home}${path.sep}`));
  const roaming = env.APPDATA || path.join(home, 'AppData/Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData/Local');
  const claudeDesktop = [
    path.join(roaming, 'Claude/claude-code-sessions'),
    path.join(local, 'Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude-code-sessions'),
  ];
  return {
    codex: path.resolve(env.CODEX_HOME || path.join(home, '.codex')),
    claude: path.resolve(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')),
    claudeDesktop,
    dsh: path.resolve(env.DSH_HOME || path.join(home, '.dsh')),
    workbuddy: path.resolve(env.WORKBUDDY_HOME || path.join(home, '.workbuddy')),
    antigravity: path.resolve(env.ANTIGRAVITY_HOME || path.join(home, '.gemini/antigravity')),
    antigravityData: env.ANTIGRAVITY_DATA_DIR?.split(',').map(value => value.trim()).filter(Boolean).map(expand) || [],
    t3: path.resolve(env.ORBIT_T3_HOME || path.join(home, '.t3')),
    kimi: path.resolve(env.KIMI_SHARE_DIR || env.KIMI_HOME || path.join(home, '.kimi')),
    kimiWork: path.resolve(env.KIMI_WORK_HOME || path.join(roaming, 'kimi-desktop/daimon-share')),
    zcode: expand(env.ZCODE_HOME || env.ZCODE_DATA_BASE_DIR || path.join(home, '.zcode')),
    qwenwork: expand(env.ORBIT_QWENWORK_HOME || path.join(home, '.qwenworkcn')),
    qwenworkDesktop: expand(env.ORBIT_QWENWORK_DESKTOP_HOME || path.join(roaming, 'QwenWorkCN')),
    minimax: expand(env.MINIMAX_DATA_DIR?.trim() || env.MAVIS_DATA_DIR?.trim() || path.join(home, '.minimax')),
    trae: expand(env.ORBIT_TRAE_HOME || path.join(roaming, 'Trae')),
    traeCn: expand(env.ORBIT_TRAE_CN_HOME || path.join(roaming, 'Trae CN')),
    traeSolo: expand(env.ORBIT_TRAE_SOLO_HOME || path.join(roaming, 'TRAE SOLO')),
    traeSoloCn: expand(env.ORBIT_TRAE_SOLO_CN_HOME || path.join(roaming, 'TRAE SOLO CN')),
    opencode: expand(env.ORBIT_OPENCODE_HOME || path.join(env.XDG_DATA_HOME || path.join(home, '.local/share'), 'opencode')),
    opencodeDb: env.OPENCODE_DB && env.OPENCODE_DB !== ':memory:' ? expand(env.OPENCODE_DB) : undefined,
    copilot: expand(env.COPILOT_HOME || path.join(home, '.copilot')),
    cursor: expand(env.ORBIT_CURSOR_HOME || path.join(roaming, 'Cursor')),
    qwencode: expand(env.QWEN_HOME || path.join(home, '.qwen')),
    qoder: expand(env.QODER_CONFIG_DIR || path.join(home, '.qoder')),
    qoderCn: expand(env.ORBIT_QODER_CN_HOME || path.join(home, '.qoder-cn')),
  };
}

async function inventory(root, kind) {
  const files = [], indexes = [], errors = [];
  let available = true;
  try { const info = await lstat(root); if (!info.isDirectory() || info.isSymbolicLink()) return { files, indexes, errors: ['数据目录不是普通目录'], available: false }; }
  catch (error) { return { files, indexes, errors: [error.code === 'ENOENT' ? '未找到客户端数据目录' : `无法读取目录 (${error.code || 'IO'})`], available: false }; }
  const walk = async (directory, depth = 0) => {
    if (depth > 6) return;
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') errors.push(`部分目录无法读取 (${error.code || 'IO'})`); return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { await walk(file, depth + 1); continue; }
      if (!entry.isFile()) continue;
      const relative = path.relative(root, file).split(path.sep);
      if (kind === 'claude' && entry.name === 'sessions-index.json' && relative.length === 3) { indexes.push(file); continue; }
      if (!entry.name.endsWith('.jsonl')) continue;
      if (kind === 'codex' && !/^rollout-.*\.jsonl$/i.test(entry.name)) continue;
      if (kind === 'claude' && !(relative.length === 3 || (relative.length === 5 && relative[3] === 'subagents' && /^agent-.*\.jsonl$/i.test(entry.name)))) continue;
      if (kind === 'claude' && relative.length === 3 && /^agent-/.test(entry.name)) continue;
      files.push({ file, childOf: kind === 'claude' && relative.length === 5 ? path.join(root, relative[0], relative[1], `${relative[2]}.jsonl`) : null, projectFolder: kind === 'claude' ? relative[1] : null });
    }
  };
  if (kind === 'codex') { await walk(path.join(root, 'sessions')); await walk(path.join(root, 'archived_sessions')); }
  else await walk(path.join(root, 'projects'));
  return { files, indexes, errors, available };
}

async function codexMetadata(root) {
  const records = new Map();
  let names;
  try { names = await readdir(root); } catch { return records; }
  const databases = names.filter(name => /^state_\d+\.sqlite$/.test(name)).sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]));
  if (!databases.length) return records;
  let database;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    database = new DatabaseSync(path.join(root, databases[0]), { readOnly: true });
    database.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150');
    const columns = new Set(database.prepare('PRAGMA table_info(threads)').all().map(column => column.name));
    const wanted = ['id', 'title', 'cwd', 'project_id', 'model', 'archived', 'source', 'has_user_event', 'created_at', 'updated_at', 'created_at_ms', 'updated_at_ms'].filter(column => columns.has(column));
    if (!wanted.includes('id')) return records;
    const projects = new Map();
    try {
      for (const project of database.prepare('SELECT id, name FROM projects').all()) projects.set(project.id, { name: project.name, roots: [] });
      for (const entry of database.prepare('SELECT project_id, path FROM project_roots ORDER BY position').all()) projects.get(entry.project_id)?.roots.push(entry.path);
    } catch { /* Older Codex versions do not have a native project catalog. */ }
    for (const row of database.prepare(`SELECT ${wanted.join(', ')} FROM threads`).all()) {
      const project = projects.get(row.project_id);
      let internal = false;
      try { internal = JSON.parse(row.source)?.subagent?.other === 'guardian'; } catch { /* Plain source names are normal. */ }
      const iso = (ms, seconds) => { const value = Number.isSafeInteger(ms) && ms > 0 ? ms : Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : NaN; const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : null; };
      records.set(row.id, { title: cleanText(row.title, 100), cwd: row.cwd, model: row.model, archived: row.archived === 1, projectId: project ? row.project_id : null, projectName: project ? cleanText(project.name, 100) : null, projectDirectory: project?.roots[0] || null, createdAt: iso(row.created_at_ms, row.created_at), updatedAt: iso(row.updated_at_ms, row.updated_at), indexVisible: !internal && (row.has_user_event !== 0 || Boolean(row.title)) });
    }
  } catch { records.warning = 'Codex 本地索引暂时无法读取'; }
  finally { try { database?.close(); } catch { /* Read-only connection cleanup. */ } }
  return records;
}

async function claudeMetadata(indexes) {
  const records = new Map();
  for (const file of indexes) {
    try {
      if ((await stat(file)).size > 4 * 1024 * 1024) continue;
      const data = JSON.parse(await readFile(file, 'utf8'));
      for (const entry of data.entries || []) if (typeof entry.sessionId === 'string') records.set(entry.sessionId, { title: cleanText(entry.summary || entry.firstPrompt, 100), cwd: entry.projectPath || data.originalPath });
    } catch { /* Optional history indexes may be concurrently replaced. */ }
  }
  return records;
}

export class MonitorCollector {
  constructor({ roots = defaultRoots(), now = () => Date.now(), onProgress = () => {} } = {}) {
    this.roots = roots; this.now = now; this.onProgress = onProgress; this.cursors = new Map(); this.antigravityCache = new Map(); this.revision = 0;
  }
  async scan() {
    const sessions = [], sources = [];
    const retained = new Set();
    for (const agent of ['codex', 'claude']) {
      const root = this.roots[agent];
      if (!root) continue;
      const found = await inventory(root, agent);
      const metadata = agent === 'codex' ? await codexMetadata(root) : await claudeMetadata(found.indexes);
      const source = { id: agent, name: agent === 'codex' ? 'Codex' : 'Claude Code', root, status: found.available ? 'ready' : 'missing', conversations: 0, errors: [...found.errors], malformed: 0, oversized: 0 };
      if (metadata.warning) source.errors.push(metadata.warning);
      const entries = new Map();
      let completed = 0;
      for (const entry of found.files) {
        retained.add(entry.file);
        let cursor = this.cursors.get(entry.file);
        if (!cursor) {
          const fallbackId = path.basename(entry.file, '.jsonl').match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i)?.[0] || path.basename(entry.file, '.jsonl');
          cursor = new JsonlCursor(() => newTranscript(agent, fallbackId), agent === 'codex' ? consumeCodex : consumeClaude);
          this.cursors.set(entry.file, cursor);
        }
        try {
          const state = await cursor.update(entry.file);
          entries.set(entry.file, { ...entry, state });
          source.malformed += state.malformed; source.oversized += state.oversized;
        } catch (error) { source.errors.push(`会话文件无法读取：${path.basename(entry.file)} (${error.code || 'IO'})`); }
        completed++;
        if (completed % 5 === 0) this.onProgress({ agent, completed, total: found.files.length });
      }
      const byId = new Map();
      for (const entry of entries.values()) {
        if (entry.childOf) continue;
        const children = [...entries.values()].filter(child => child.childOf === entry.file).map(child => child.state);
        const nativeMetadata = metadata.get(entry.state.nativeId) || {};
        const warnings = [];
        if (entry.state.malformed || entry.state.oversized) warnings.push(`有 ${entry.state.malformed} 条损坏记录、${entry.state.oversized} 条超大记录未解析`);
        const row = finalizeTranscript(entry.state, { now: this.now(), metadata: nativeMetadata, childStates: children, sourcePath: entry.file, warnings });
        if (agent === 'claude' && !row.workspace) { row.clientProjectId = `directory:${entry.projectFolder}`; row.clientProjectName = '未识别项目'; }
        const previous = byId.get(row.id);
        // Current and archived copies of the same native conversation are not
        // separate conversations and must not double-charge their usage.
        if (!previous || (row.updatedAt || '') > (previous.updatedAt || '') || (row.updatedAt === previous.updatedAt && !entry.file.includes('archived_sessions'))) byId.set(row.id, row);
      }
      source.localConversations = byId.size;
      if (agent === 'codex') for (const [nativeId, nativeMetadata] of metadata) {
        if (!nativeMetadata.indexVisible || byId.has(`codex:${nativeId}`)) continue;
        const row = finalizeTranscript(newTranscript('codex', String(nativeId)), { now: this.now(), metadata: nativeMetadata });
        const indexedDay = monitorDay(nativeMetadata.updatedAt);
        Object.assign(row, { indexOnly: true, createdAt: nativeMetadata.createdAt, updatedAt: nativeMetadata.updatedAt, activeDays: indexedDay ? [indexedDay] : [], activeToday: indexedDay === monitorDay(this.now()), latest: '仅有本地索引，执行日志未在本机找到', statusReason: '本机没有该对话的执行日志，无法确认执行状态', usageBasis: '本机没有该对话的用量记录' });
        byId.set(row.id, row);
      }
      source.conversations = byId.size;
      if ((source.errors.length || source.malformed || source.oversized) && found.available) source.status = byId.size ? 'partial' : 'error';
      else if (!byId.size && found.available) source.status = 'empty';
      source.errors = [...new Set(source.errors)].slice(0, 8);
      sources.push(source); sessions.push(...byId.values());
    }
    const additional = await collectAdditional({ roots: this.roots, cursors: this.cursors, retained, now: this.now(), onProgress: this.onProgress, antigravityCache: this.antigravityCache });
    sources.push(...additional.sources); sessions.push(...additional.sessions);
    await Promise.all([
      attachT3ConversationTargets(this.roots.t3, sessions),
      attachClaudeDesktopTargets(this.roots.claudeDesktop, sessions),
    ]);
    for (const file of this.cursors.keys()) if (!retained.has(file)) this.cursors.delete(file);
    sessions.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return { revision: ++this.revision, loading: false, day: monitorDay(this.now()), readAt: new Date(this.now()).toISOString(), sources, sessions };
  }
}
