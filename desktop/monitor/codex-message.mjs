const IMAGE_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const MAX_IMAGE_SIZE = 6 * 1024 * 1024;
const REPLY_START = '<send_user_message_question_reply>';
const REPLY_END = '</send_user_message_question_reply>';

function embeddedPng(source) {
  if (typeof source !== 'string' || source.length > MAX_IMAGE_SIZE || !source.startsWith(IMAGE_PREFIX)) return null;
  const encoded = source.slice(IMAGE_PREFIX.length);
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const header = Buffer.from(encoded.slice(0, 32), 'base64');
  if (header.length < 24 || header.toString('hex', 0, 8) !== PNG_SIGNATURE ||
      header.readUInt32BE(8) !== 13 || header.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 24_000_000) return null;
  return { src: source, width, height };
}

function questionReplies(text) {
  if (!text.startsWith(REPLY_START) || !text.endsWith(REPLY_END)) return null;
  try {
    const replies = JSON.parse(text.slice(REPLY_START.length, -REPLY_END.length));
    if (Array.isArray(replies)) return replies
      .filter(reply => typeof reply?.question === 'string' && typeof reply.answer === 'string')
      .slice(0, 16).map(({ question, answer }) => ({ question, answer }));
  } catch {
    // A partial or invalid receipt has no user-visible fields.
  }
  return [];
}

function withoutImageMarkers(text) {
  const marker = /(?:^|\r?\n)[ \t]*<image name=\[Image #\d+\] path="[^"\r\n]*">[ \t\r\n]*<\/image>(?=[ \t]*(?:\r?\n|$))/g;
  let start = -1, end = 0;
  for (const match of text.matchAll(marker)) {
    if (start < 0 || text.slice(end, match.index).trim()) start = match.index;
    end = match.index + match[0].length;
  }
  return (start >= 0 && !text.slice(end).trim() ? text.slice(0, start) : text).trim();
}

export function codexUserMessage(text, content) {
  const questions = questionReplies(text);
  if (questions) return questions.length ? { text: '', questions } : { text: '问答回执暂不可读。' };

  const attachments = [];
  if (/^# Files mentioned by the user:[ \t]*\r?\n/.test(text)) {
    const request = /^## My request:[ \t]*\r?$/m.exec(text);
    if (request) {
      const files = text.slice(0, request.index);
      for (const [, name, image] of files.matchAll(/^## ([^:\r\n]{1,255}):[^\r\n]*(?:\r?\nImage attachment: (true)\b)?/gm)) {
        attachments.push({ name: name.trim(), image: Boolean(image) });
        if (attachments.length === 24) break;
      }
      text = withoutImageMarkers(text.slice(request.index + request[0].length));
    }
  }

  const imageParts = Array.isArray(content) ? content.filter(part => part?.type === 'input_image') : [];
  const declaredImages = attachments.filter(attachment => attachment.image);
  const matchInOrder = declaredImages.length === imageParts.length;
  for (const [index, part] of imageParts.slice(0, 24).entries()) {
    const image = embeddedPng(part.image_url);
    if (matchInOrder) Object.assign(declaredImages[index], image);
    else attachments.push({ name: `图片 ${index + 1}`, image: true, ...image });
  }
  return attachments.length ? { text, attachments } : { text };
}
