import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { codexUserMessage } from './codex-message.mjs';
import { readZcodeTranscriptPage } from './zcode-transcript.mjs';
import { extraJsonlMessage, extraBaseAllowed, locate, readMessagePartPage, readCursorPage, readDshPage } from './transcript-extra.mjs';

const PAGE_SIZE = 24;
const READ_SIZE = 128 * 1024;
const MAX_LINE_SIZE = 8 * 1024 * 1024;
const MAX_TEXT_SIZE = 24000;
const MAX_PAGE_IMAGE_SIZE = 8 * 1024 * 1024;

const EXTRA_JSONL = ['dsh', 'workbuddy', 'kimi', 'minimax', 'qwencode', 'qoder', 'copilot'];
const MESSAGE_PART = ['opencode', 'qwenwork'];

export function hasTranscriptSource(session) {
  const agent = session?.agent;
  return Boolean(!session?.indexOnly && typeof session?.sourcePath === 'string' && session.sourcePath &&
    (agent === 'codex' || agent === 'claude' || agent === 'zcode' || agent === 'cursor' ||
      EXTRA_JSONL.includes(agent) || MESSAGE_PART.includes(agent)));
}

function candidateRoots(agent, roots) {
  switch (agent) {
    case 'kimi': return [roots.kimi, roots.kimiWork, roots.kimiWork && path.join(roots.kimiWork, 'daimon/runtime/kimi-code/home')].filter(Boolean);
    case 'qoder': return [roots.qoder, roots.qoderCn].filter(Boolean);
    default: return roots[agent] ? [roots[agent]] : [];
  }
}

async function openTranscript(session, roots) {
  if (!hasTranscriptSource(session)) return null;
  const agent = session.agent;
  if (agent === 'codex' || agent === 'claude') {
    const root = roots[agent] && path.resolve(roots[agent]);
    if (!root) return null;
    const parts = path.relative(root, path.resolve(session.sourcePath)).split(path.sep);
    const base = parts.at(-1);
    const allowed = agent === 'codex'
      ? ['sessions', 'archived_sessions'].includes(parts[0]) && parts.length >= 2 && /^rollout-.*\.jsonl$/i.test(base)
      : parts[0] === 'projects' && parts.length === 3 && !/^agent-/i.test(base) && base.endsWith('.jsonl');
    if (!allowed || parts.some(part => !part || part === '..')) return null;
    const located = await locate(root, session.sourcePath);
    return located ? open(located.file, 'r') : null;
  }
  for (const root of candidateRoots(agent, roots)) {
    const located = await locate(root, session.sourcePath);
    if (located && extraBaseAllowed(agent, located.parts, located.parts.at(-1))) return open(located.file, 'r');
  }
  return null;
}

async function* completeLinesBackwards(handle, end) {
  let position = end;
  let fragments = [], size = 0, skip = true;
  const add = bytes => {
    if (skip || !bytes.length) return;
    size += bytes.length;
    if (size > MAX_LINE_SIZE) { fragments = []; skip = true; }
    else fragments.push(bytes);
  };
  while (position > 0) {
    const length = Math.min(position, READ_SIZE);
    position -= length;
    const block = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(block, 0, length, position);
    if (bytesRead !== length) throw new Error('Transcript changed while reading');
    let right = length;
    for (let i = length - 1; i >= 0; i--) {
      if (block[i] !== 10) continue;
      add(block.subarray(i + 1, right));
      if (!skip && size) yield { offset: position + i + 1, line: Buffer.concat(fragments.reverse(), size).toString('utf8') };
      right = i;
      fragments = []; size = 0; skip = false;
    }
    add(block.subarray(0, right));
  }
  if (!skip && size) yield { offset: 0, line: Buffer.concat(fragments.reverse(), size).toString('utf8') };
}

function visibleText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => ['text', 'input_text', 'output_text'].includes(part?.type) && typeof part.text === 'string')
    .map(part => part.text).join('\n\n');
}

function redactText(text) {
  return text.replace(/\b(?:sk-|sk-ant-|ghp_|gho_|github_pat_)[\w-]{16,}\b/g, '[已隐藏密钥]');
}

function displayMessage(agent, record, offset) {
  const codex = agent === 'codex';
  const item = codex ? record?.payload : record?.message;
  if (codex ? record?.type !== 'response_item' || item?.type !== 'message'
    : record?.isMeta || record?.isSidechain || record?.isCompactSummary || !['user', 'assistant'].includes(record?.type)) return null;
  const { role, content } = item || {};
  if (role !== 'user' && role !== 'assistant') return null;
  const sourceText = visibleText(content).trim();
  const codexUser = codex && role === 'user';
  if (codexUser && /^(?:<environment_context>|<user_instructions>|<system-reminder>|# AGENTS\.md instructions\b)/i.test(sourceText)) return null;
  const { text: body, questions, attachments } = codexUser ? codexUserMessage(sourceText, content) : { text: sourceText };
  if (!body && !questions && !attachments) return null;
  const text = redactText(body);
  const truncated = [text, ...(questions ?? []).flatMap(({ question, answer }) => [question, answer])].some(value => value.length > MAX_TEXT_SIZE);
  const id = !codex && typeof item.id === 'string'
    ? createHash('sha256').update(role).update(item.id).update(text).digest('hex')
    : String(offset);
  const timestamp = Date.parse(record.timestamp);
  return {
    id, role, text: text.slice(0, MAX_TEXT_SIZE), truncated,
    timestamp: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    ...(questions && { questions: questions.map(({ question, answer }) => ({
      question: redactText(question).slice(0, MAX_TEXT_SIZE), answer: redactText(answer).slice(0, MAX_TEXT_SIZE),
    })) }),
    ...(attachments && { attachments: attachments.map(attachment => ({ ...attachment, name: redactText(attachment.name) })) }),
  };
}

export function validTranscriptCursor(cursor) {
  return cursor === null || (cursor && Number.isSafeInteger(cursor.before) && cursor.before > 0 &&
    typeof cursor.fileId === 'string' && cursor.fileId.length <= 120);
}

export async function readTranscriptPage(session, roots, cursor = null) {
  if (!validTranscriptCursor(cursor)) return { status: 'unavailable' };
  const agent = session?.agent;
  if (agent === 'zcode') return readZcodeTranscriptPage(session, roots?.zcode, cursor);
  if (agent === 'opencode') return readMessagePartPage(session, roots?.opencode, cursor, { cleanUser: false });
  if (agent === 'qwenwork') return readMessagePartPage(session, roots?.qwenwork, cursor, { cleanUser: true });
  if (agent === 'cursor') return readCursorPage(session, roots?.cursor, cursor);
  if (agent === 'dsh') return readDshPage(session, roots?.dsh, cursor);
  let handle;
  try {
    handle = await openTranscript(session, roots);
    if (!handle) return { status: 'unavailable' };
    const stat = await handle.stat();
    const fileId = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
    if (cursor && (cursor.fileId !== fileId || cursor.before > stat.size)) return { status: 'changed' };
    const messages = [], seen = new Set();
    let before = null;
    let imageSize = 0;
    for await (const { offset, line } of completeLinesBackwards(handle, cursor?.before ?? stat.size)) {
      let record;
      try { record = JSON.parse(line.trim()); } catch { continue; }
      const message = agent === 'codex' || agent === 'claude' ? displayMessage(agent, record, offset) : extraJsonlMessage(agent, record, offset);
      if (!message || seen.has(message.id)) continue;
      const messageImageSize = message.attachments?.reduce((size, attachment) => size + (attachment.src?.length ?? 0), 0) ?? 0;
      if (messages.length && (messages.length === PAGE_SIZE || imageSize + messageImageSize > MAX_PAGE_IMAGE_SIZE)) {
        return { status: 'ok', messages: messages.reverse(), next: { before, fileId } };
      }
      seen.add(message.id);
      messages.push(message);
      imageSize += messageImageSize;
      before = offset;
    }
    return { status: 'ok', messages: messages.reverse(), next: null };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'unavailable' : 'error' };
  } finally { await handle?.close(); }
}
