import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isConversationId } from './conversation-link.mjs';

const drivers = { codex: 'codex', claude: 'claudeAgent', antigravity: 'antigravity' };

export async function attachT3ConversationTargets(root, sessions) {
  const eligible = sessions.filter(session => Object.hasOwn(drivers, session.agent) &&
    isConversationId(session.nativeId) && (session.agent !== 'antigravity' || session.sourceClient === 't3'));
  if (!root || !eligible.length) return;

  const directory = path.join(root, 'userdata');
  const identityFile = path.join(directory, 'environment-id');
  const databaseFile = path.join(directory, 'statev2.sqlite');
  let db;
  try {
    if (!(await lstat(root)).isDirectory() || !(await lstat(directory)).isDirectory()) return;
    const identity = await lstat(identityFile);
    if (!identity.isFile() || identity.size > 128 || !(await lstat(databaseFile)).isFile()) return;
    const journal = await lstat(`${databaseFile}-wal`).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (journal && !journal.isFile()) return;
    const environmentId = (await readFile(identityFile, 'utf8')).trim();
    if (!isConversationId(environmentId)) return;

    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(databaseFile, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150');
    const targets = new Map();
    const query = db.prepare(`
      WITH provider_refs AS (
        SELECT p.thread_id, p.driver, CASE WHEN json_valid(p.payload_json)
          THEN p.payload_json END AS valid_payload
        FROM orchestration_v2_projection_provider_threads p
        JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
        WHERE p.driver IN ('codex', 'claudeAgent', 'antigravity') AND t.deleted_at IS NULL
      )
      SELECT thread_id, driver, json_extract(valid_payload, '$.nativeThreadRef.nativeId') AS native_id
      FROM provider_refs
      WHERE json_extract(valid_payload, '$.nativeThreadRef.driver') = driver
        AND json_extract(valid_payload, '$.nativeThreadRef.strength') = 'strong'
    `);
    for (const { thread_id: threadId, driver, native_id: nativeId } of query.iterate()) {
      if (!isConversationId(threadId) || !isConversationId(nativeId)) continue;
      const key = `${driver}:${nativeId.toLowerCase()}`;
      if (!targets.has(key)) targets.set(key, threadId);
      else if (targets.get(key) !== threadId) targets.set(key, null);
    }
    for (const session of eligible) {
      const threadId = targets.get(`${drivers[session.agent]}:${session.nativeId.toLowerCase()}`);
      if (threadId) session.t3Conversation = { environmentId, threadId };
    }
  } catch {
    // An older or unavailable index leaves the provider's own action intact.
  } finally { db?.close(); }
}
