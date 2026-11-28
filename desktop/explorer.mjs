import { stat } from 'node:fs/promises';
import { explorerPath } from './windows-path.mjs';

export async function openMonitorLocation(snapshot, value, kind, shell) {
  const path = explorerPath(value);
  if (!path) return 'unavailable';
  const allowed = kind === 'file'
    ? snapshot.sessions.some(session => session.sourcePath === value)
    : kind === 'directory' && (
      snapshot.sessions.some(session => session.workspace === value || session.projectDirectory === value) ||
      snapshot.sources.some(source => (source.roots || [source.root]).includes(value))
    );
  if (!allowed) return 'unavailable';

  try {
    const target = await stat(path);
    if (kind === 'directory' && target.isDirectory()) return await shell.openPath(path) ? 'failed' : 'opened';
    if (kind === 'file' && target.isFile()) {
      shell.showItemInFolder(path);
      return 'opened';
    }
    return 'missing';
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'failed';
  }
}
