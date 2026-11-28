// Only decode allowlisted usage/identity/timestamp fields. Prompt and tool
// payloads remain binary and are never converted to text or sent to the UI.
// Field layout cross-checked against T3 Code's public Antigravity usage reader.
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function protobufFields(input) {
  if (!(input instanceof Uint8Array) || input.byteLength > 32 * 1024 * 1024) throw new Error('Unsupported Antigravity metadata size');
  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength), fields = new Map();
  let position = 0, entries = 0;
  const integer = () => {
    let result = 0n;
    for (let index = 0; index < 10; index++) {
      if (position >= buffer.length) throw new Error('Incomplete protobuf integer');
      const byte = buffer[position++];
      if (index === 9 && byte > 1) throw new Error('Protobuf integer overflow');
      result += BigInt(byte & 0x7f) << BigInt(index * 7);
      if (!(byte & 0x80)) return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : result;
    }
    throw new Error('Protobuf integer overflow');
  };
  while (position < buffer.length) {
    if (++entries > 100000) throw new Error('Too many protobuf fields');
    const key = integer();
    if (typeof key !== 'number' || key < 8) throw new Error('Invalid protobuf key');
    const field = Math.floor(key / 8), wire = key % 8;
    let value;
    if (wire === 0) value = integer();
    else {
      const size = wire === 1 ? 8 : wire === 5 ? 4 : wire === 2 ? integer() : null;
      if (typeof size !== 'number' || size < 0 || position + size > buffer.length) throw new Error('Invalid protobuf extent');
      if (wire === 2) value = buffer.subarray(position, position + size);
      position += size;
      if (wire !== 2) continue;
    }
    const values = fields.get(field) || []; values.push(value); fields.set(field, values);
  }
  return fields;
}
const scalar = (fields, key) => {
  const value = fields.get(key)?.[0];
  if (value === undefined) return 0; // Omitted proto3 integer fields mean zero.
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid usage counter');
  return value;
};
const bytes = (fields, key) => fields.get(key)?.find(value => value instanceof Uint8Array);
const child = (fields, key) => { const value = bytes(fields, key); return value ? protobufFields(value) : new Map(); };
const text = (fields, key) => { const value = bytes(fields, key); return value && value.length <= 1024 ? utf8.decode(value).trim() : ''; };
function time(fields) {
  const seconds = scalar(fields, 1), nanos = scalar(fields, 2);
  const result = seconds * 1000 + Math.floor(nanos / 1e6);
  return seconds > 0 && nanos < 1e9 && Number.isSafeInteger(result) && Number.isFinite(new Date(result).getTime()) ? result : null;
}

export function decodeAntigravityMetadata(input, kind, index) {
  const root = protobufFields(input), step = kind === 'step';
  if (!step && !bytes(root, 1)) throw new Error('Missing generation metadata');
  const data = step ? root : child(root, 1), model = step ? child(data, 24) : data;
  const modelName = text(model, step ? 12 : 19) || text(model, step ? 8 : 21);
  const timestamp = step ? time(child(data, 8)) ?? time(child(data, 1)) : time(child(child(data, 9), 4));
  const blocks = [];
  const primary = bytes(data, step ? 9 : 4); if (primary) blocks.push(primary);
  for (const retry of data.get(step ? 28 : 17) || []) {
    if (!(retry instanceof Uint8Array)) throw new Error('Invalid retry metadata');
    const usage = bytes(protobufFields(retry), 2); if (usage) blocks.push(usage);
  }
  return blocks.map((block, attempt) => {
    const usage = protobufFields(block), direct = scalar(usage, 2), cached = scalar(usage, 5), write = scalar(usage, 4);
    const reasoning = scalar(usage, 9), output = Math.max(scalar(usage, 3), reasoning + scalar(usage, 10));
    const inputTokens = direct + cached + write, totalTokens = inputTokens + output;
    if (!Number.isSafeInteger(totalTokens)) throw new Error('Usage total overflow');
    return { aliases: [11, 12, 7].map(key => { const value = text(usage, key); return value ? `${key}:${value}` : null; }).filter(Boolean), fallbackKey: `${kind}:${index}:${attempt}`, model: modelName || null, timestamp,
      inputTokens, outputTokens: output, totalTokens, cachedInputTokens: cached, cacheWriteTokens: write, reasoningTokens: Math.min(output, reasoning) };
  }).filter(usage => usage.totalTokens > 0);
}

export function mergeAntigravityUsage(candidates) {
  const groups = new Set(), aliases = new Map();
  for (const candidate of candidates) {
    const matches = new Set(candidate.aliases.map(alias => aliases.get(alias)).filter(Boolean));
    const group = matches.values().next().value || { ...candidate, aliases: [] };
    const members = [...matches, candidate];
    const keys = new Set([...group.aliases, ...members.flatMap(value => value.aliases)]);
    for (const field of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens']) group[field] = Math.max(group[field], ...members.map(value => value[field]));
    group.totalTokens = group.inputTokens + group.outputTokens;
    const times = [group.timestamp, ...members.map(value => value.timestamp)].filter(value => value !== null);
    group.timestamp = times.length ? Math.min(...times) : null;
    group.model ||= members.find(value => value.model)?.model || null;
    if (group.owner !== undefined) group.owner = Math.min(group.owner, ...members.map(value => value.owner).filter(value => value !== undefined));
    group.aliases = [...keys];
    matches.forEach(value => groups.delete(value)); groups.add(group); keys.forEach(key => aliases.set(key, group));
  }
  return [...groups];
}
