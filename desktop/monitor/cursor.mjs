import { ACTIVE_WINDOW_MS, addLog, cleanText, finalizeTranscript, newTranscript, noteTime, setStatus } from './parsers.mjs';
import { columnsFor, directoryEntries, localDirectory, nativeId, nativePath, parseObject, readDatabase, smallFile, sourceResult, timestamp } from './native-sources.mjs';

const agent = 'cursor';
const name = 'Cursor';
const statuses = new Map([['completed', ['done', '本轮完成']], ['aborted', ['stopped', '执行中断']], ['error', ['error', '执行异常']], ['generating', ['active', '近期生成']]]);

async function projectIndex(root, errors) {
  const bySession = new Map();
  const base = ['User', 'workspaceStorage'];
  for (const dir of (await directoryEntries(root, base)).filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && nativeId(entry.name))) {
    try {
      const location = [...base, dir.name];
      const file = await nativePath(root, [...location, 'state.vscdb']);
      if (!file) continue;
      const metadata = parseObject(await smallFile(root, [...location, 'workspace.json']));
      const directory = localDirectory(metadata?.folder);
      const index = readDatabase(file, db => {
        const columns = columnsFor(db, 'ItemTable');
        if (!columns.has('key') || !columns.has('value')) return null;
        return parseObject(db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('composer.composerData')?.value);
      });
      for (const entry of Array.isArray(index?.allComposers) ? index.allComposers : []) {
        const id = nativeId(entry?.composerId);
        if (!id) continue;
        const at = timestamp(entry.lastUpdatedAt ?? entry.createdAt) ?? 0;
        const previous = bySession.get(id);
        if (!previous || directory && (!previous.directory || previous.at < at)) bySession.set(id, { directory, projectId: dir.name, at });
      }
    } catch { errors.push('部分 Cursor 工作区索引暂时无法读取'); }
  }
  return bySession;
}

export async function collectCursor({ roots, now }) {
  const root = roots.cursor;
  if (!root) return null;
  const errors = [];
  try {
    const file = await nativePath(root, ['User', 'globalStorage', 'state.vscdb']);
    if (!file) return sourceResult(agent, name, root, false, []);
    const projects = await projectIndex(root, errors);
    const index = readDatabase(file, db => {
      if (!columnsFor(db, 'cursorDiskKV').has('value')) throw new Error('Cursor composer store unavailable');
      // Select the composer metadata fields only. Chat bubbles and other IDE
      // storage keys may contain text or context estimates, not billed usage.
      return db.prepare(`SELECT key, json_extract(value, '$.composerId') AS id, json_extract(value, '$.name') AS title,
        json_extract(value, '$.createdAt') AS created, json_extract(value, '$.lastUpdatedAt') AS updated,
        json_extract(value, '$.status') AS native_status, json_extract(value, '$.modelConfig.modelName') AS model,
        json_array_length(value, '$.fullConversationHeadersOnly') AS messages
        FROM cursorDiskKV WHERE key GLOB 'composerData:*' AND json_valid(value)`).all();
    });
    const sessions = [];
    for (const row of index) {
      const id = nativeId(row.id);
      if (!id || row.key !== `composerData:${id}` || !row.messages && !row.title) continue;
      const state = newTranscript(agent, id);
      const project = projects.get(id);
      const created = timestamp(row.created), updated = timestamp(row.updated) ?? created;
      noteTime(state, created);
      noteTime(state, updated);
      state.model = cleanText(row.model, 90);
      const native = statuses.get(row.native_status);
      if (native && updated !== null) {
        const [status, label] = native;
        if (status !== 'active' || now - updated <= ACTIVE_WINDOW_MS && updated - now <= 60000) {
          setStatus(state, status, updated, `Cursor 的会话记录显示${label}`);
          state.latest = label;
          addLog(state, updated, label);
        }
      }
      const session = finalizeTranscript(state, { now, sourcePath: file, metadata: { title: row.title,
        cwd: project?.directory, projectId: project?.projectId, projectDirectory: project?.directory } });
      session.usageBasis = 'Cursor 本地会话索引未提供可核实的请求 Tokens';
      sessions.push(session);
    }
    return sourceResult(agent, name, root, true, sessions, { errors });
  } catch { return sourceResult(agent, name, root, false, [], { errors: ['Cursor 本地会话索引暂时无法读取'] }); }
}
