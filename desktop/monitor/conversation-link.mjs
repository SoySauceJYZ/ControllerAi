export function isConversationId(value) {
  return typeof value === 'string' && value.length === 36 && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
}

export function isClaudeDesktopSessionId(value) {
  return typeof value === 'string' && value === value.trim() && /^local_[A-Za-z\d-]{1,64}$/.test(value);
}

export function conversationAppTargets(session) {
  if (!isConversationId(session?.nativeId)) return [];
  const targets = [];
  if (session.agent === 'codex') {
    targets.push({ id: 'codex', name: 'Codex', url: `codex://threads/${session.nativeId}` });
  }
  if (session.agent === 'workbuddy') {
    targets.push({ id: 'workbuddy', name: 'WorkBuddy', url: `workbuddy://chat/${session.nativeId}` });
  }
  if (session.agent === 'claude' && isClaudeDesktopSessionId(session.claudeDesktopId)) {
    targets.push({ id: 'claude', name: 'Claude Desktop', url: `claude://code/continue?session=${encodeURIComponent(session.claudeDesktopId)}` });
  }
  if (['codex', 'claude'].includes(session.agent) || (session.agent === 'antigravity' && session.sourceClient === 't3')) {
    const { environmentId, threadId } = session.t3Conversation || {};
    if (isConversationId(environmentId) && isConversationId(threadId)) {
      targets.push({ id: 't3', name: 'T3 Code', url: `t3code://threads/${environmentId}/${threadId}` });
    }
  }
  return targets;
}

export async function openClientConversation(session, app, shell, targetId) {
  const targets = conversationAppTargets(session);
  const target = targetId === undefined ? targets[0] : targets.find(target => target.id === targetId);
  if (!target) return 'unavailable';
  try {
    if (!app.getApplicationNameForProtocol(target.url)) return 'missing';
    await shell.openExternal(target.url);
    return 'opened';
  } catch {
    return 'failed';
  }
}
