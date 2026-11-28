import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isClaudeDesktopSessionId, isConversationId } from './conversation-link.mjs';

async function ordinaryEntries(directory) {
  try {
    if (!(await lstat(directory)).isDirectory()) return [];
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

export async function attachClaudeDesktopTargets(roots = [], sessions) {
  const eligible = sessions.filter(session => session.agent === 'claude' && isConversationId(session.nativeId));
  if (!eligible.length || !roots.length) return;
  const wanted = new Set(eligible.map(session => session.nativeId.toLowerCase()));
  const targets = new Map();

  for (const root of new Set(roots)) {
    for (const account of await ordinaryEntries(root)) {
      if (!account.isDirectory()) continue;
      const accountPath = path.join(root, account.name);
      for (const org of await ordinaryEntries(accountPath)) {
        if (!org.isDirectory()) continue;
        const orgPath = path.join(accountPath, org.name);
        for (const entry of await ordinaryEntries(orgPath)) {
          if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
          const desktopId = entry.name.slice(0, -5);
          if (!isClaudeDesktopSessionId(desktopId)) continue;
          const file = path.join(orgPath, entry.name);
          try {
            const info = await lstat(file);
            if (!info.isFile() || info.size > 1024 * 1024) continue;
            const { sessionId, cliSessionId, isArchived, sshConfig } = JSON.parse(await readFile(file, 'utf8'));
            if (sessionId !== desktopId || !isConversationId(cliSessionId) || isArchived || sshConfig) continue;
            const key = cliSessionId.toLowerCase();
            if (!wanted.has(key)) continue;
            if (!targets.has(key)) targets.set(key, desktopId);
            else if (targets.get(key) !== desktopId) targets.set(key, null);
          } catch { /* A missing or changing session catalog entry is optional. */ }
        }
      }
    }
  }

  for (const session of eligible) {
    const desktopId = targets.get(session.nativeId.toLowerCase());
    if (desktopId) session.claudeDesktopId = desktopId;
  }
}
