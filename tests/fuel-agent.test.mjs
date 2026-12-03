import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_CONFIG_STORAGE, agentChatBase, agentEndpoint, agentModelsEndpoint, buildAgentSystemPrompt, buildParseMessages, isValidImageDataUrl, loadAgentConfig, missingDraftFields, parseAgentReply, parseModelList, sanitizeChatMessages, saveAgentConfig } from '../src/fuel-agent.js';
import { normalizeDraftRecord, normalizeVehicle } from '../src/fuel-data.js';

const vehicle = (overrides = {}) => normalizeVehicle({ id: 'veh-1', name: '测试车', energy: 'fuel', ...overrides });
const memoryStorage = () => {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
};

test('agent config round-trips and incomplete config is rejected', () => {
  const storage = memoryStorage();
  assert.equal(loadAgentConfig(storage), null);
  saveAgentConfig({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'm' }, storage);
  assert.deepEqual(loadAgentConfig(storage), { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'm' });
  assert.ok(storage.getItem(AGENT_CONFIG_STORAGE));
  storage.setItem(AGENT_CONFIG_STORAGE, JSON.stringify({ baseUrl: 'https://x', apiKey: '', model: 'm' }));
  assert.equal(loadAgentConfig(storage), null);
  storage.setItem(AGENT_CONFIG_STORAGE, 'broken');
  assert.equal(loadAgentConfig(storage), null);
});

test('endpoint validation accepts http and https, rejects other schemes', () => {
  assert.equal(agentEndpoint('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(agentEndpoint('https://api.example.com/v1/chat/completions/'), 'https://api.example.com/v1/chat/completions');
  assert.equal(agentEndpoint('http://localhost:11434/v1'), 'http://localhost:11434/v1/chat/completions');
  assert.equal(agentEndpoint('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/chat/completions');
  assert.equal(agentEndpoint('http://192.168.1.20:8000/v1'), 'http://192.168.1.20:8000/v1/chat/completions');
  for (const value of ['https://user:pass@api.example.com', 'https://api.example.com/v1?x=1', 'ftp://api.example.com', 'not a url', '', null]) {
    assert.equal(agentEndpoint(value), null, String(value));
  }
});

test('models endpoint derives /v1/models from the same base', () => {
  assert.equal(agentModelsEndpoint('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/models');
  assert.equal(agentModelsEndpoint('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1/models');
  assert.equal(agentModelsEndpoint('http://localhost:11434/v1/'), 'http://localhost:11434/v1/models');
  assert.equal(agentModelsEndpoint('http://192.168.1.20:8000/v1'), 'http://192.168.1.20:8000/v1/models');
  assert.equal(agentModelsEndpoint('ftp://api.example.com/v1'), null);
  assert.equal(agentModelsEndpoint('garbage'), null);
});

test('parseModelList reads OpenAI shapes, dedupes and caps', () => {
  assert.deepEqual(parseModelList({ data: [{ id: 'a' }, { id: 'b' }, { id: 'a' }, { id: '' }, null] }), ['a', 'b']);
  assert.deepEqual(parseModelList(['x', 'y', 'x']), ['x', 'y']);
  assert.deepEqual(parseModelList({ object: 'list' }), []);
  assert.deepEqual(parseModelList(null), []);
  const many = { data: Array.from({ length: 250 }, (_, i) => ({ id: `m${i}` })) };
  assert.equal(parseModelList(many).length, 200);
});

test('parse prompt carries vehicle context, history cap and honesty rules', () => {
  const messages = buildParseMessages({
    vehicle: vehicle({ energy: 'hybrid', tankCapacity: 50, batteryCapacity: 20 }),
    lastOdometer: 60000, now: '2026-12-01T10:00:00.000Z',
    history: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `h${i}` })),
    text: '加满了 40 升',
  });
  assert.equal(messages[0].role, 'system');
  assert.ok(messages[0].content.includes('测试车'));
  assert.ok(messages[0].content.includes('60000'));
  assert.ok(messages[0].content.includes('绝不猜测'));
  assert.equal(messages.filter(m => m.role !== 'system').length, 9);
  assert.equal(messages[messages.length - 1].content, '加满了 40 升');
  const ev = buildParseMessages({ vehicle: vehicle({ energy: 'ev' }), lastOdometer: null, now: 'x', text: 't' });
  assert.ok(ev[0].content.includes('charge'));
});

test('vision messages carry data-URL images and the image honesty rule', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  const messages = buildParseMessages({ vehicle: vehicle(), lastOdometer: null, now: 'x', text: '看小票', images: [{ id: 'i', dataUrl: png }] });
  const user = messages[messages.length - 1];
  assert.equal(user.content[0].type, 'text');
  assert.equal(user.content[1].image_url.url, png);
  assert.ok(messages[0].content.includes('读不清的数字不要猜'));
  const plain = buildParseMessages({ vehicle: vehicle(), lastOdometer: null, now: 'x', text: 't' });
  assert.equal(typeof plain[plain.length - 1].content, 'string');
});

test('follow-up turns keep recent photos within the image budget', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  const img = id => ({ id, dataUrl: png });
  const history = [
    { role: 'user', content: '第一批', images: [img('a'), img('b')] },
    { role: 'assistant', content: '收到' },
    { role: 'user', content: '第二批', images: [img('c'), img('d'), img('e')] },
    { role: 'assistant', content: '好的' },
  ];
  const messages = buildParseMessages({ vehicle: vehicle(), lastOdometer: null, now: 'x', history, text: '继续' });
  const imageParts = messages.filter(m => Array.isArray(m.content)).flatMap(m => m.content.filter(p => p.type === 'image_url'));
  assert.equal(imageParts.length, 4);
  // Newest message keeps its photos first; the older one is trimmed by the budget.
  const second = messages.find(m => Array.isArray(m.content) && m.content[0].text === '第二批');
  const first = messages.find(m => Array.isArray(m.content) && m.content[0].text === '第一批');
  assert.equal(second.content.filter(p => p.type === 'image_url').length, 3);
  assert.equal(first.content.filter(p => p.type === 'image_url').length, 1);
  const noImages = buildParseMessages({ vehicle: vehicle(), lastOdometer: null, now: 'x', history: [{ role: 'user', content: '纯文本' }], text: 't' });
  assert.ok(noImages.every(m => typeof m.content === 'string'));
});

test('sanitizeChatMessages accepts text and local vision parts, rejects remote URLs', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  const ok = sanitizeChatMessages([
    { role: 'system', content: 's' },
    { role: 'user', content: [{ type: 'text', text: 't' }, { type: 'image_url', image_url: { url: png } }] },
  ]);
  assert.equal(ok.length, 2);
  assert.equal(ok[1].content[1].image_url.url, png);
  assert.equal(sanitizeChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }]), null);
  assert.equal(sanitizeChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/gif;base64,aGVsbG8=' } }] }]), null);
  assert.equal(sanitizeChatMessages([{ role: 'user', content: 42 }]), null);
  assert.equal(sanitizeChatMessages([]), null);
  const manyImages = { role: 'user', content: [{ type: 'text', text: 't' }, ...Array.from({ length: 6 }, () => ({ type: 'image_url', image_url: { url: png } }))] };
  assert.equal(sanitizeChatMessages([manyImages])[0].content.filter(part => part.type === 'image_url').length, 4);
});

test('parseAgentReply extracts raw and fenced JSON into honest drafts', () => {
  const v = vehicle();
  const payload = { records: [{ kind: 'fuel', at: '2026-12-01T09:00:00.000Z', odometer: 60821, volume: 40, pricePerUnit: 7.6, amount: 304, fuelBefore: 10, fuelAfter: 100 }], reply: '已提取 1 条加油记录。' };
  const raw = parseAgentReply(JSON.stringify(payload), v);
  assert.equal(raw.drafts.length, 1);
  assert.equal(raw.drafts[0].odometer, 60821);
  assert.equal(raw.reply, '已提取 1 条加油记录。');
  const fenced = parseAgentReply(`说明文字\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n后缀`, v);
  assert.equal(fenced.drafts.length, 1);
  const partial = parseAgentReply(JSON.stringify({ records: [{ kind: 'fuel', volume: 40 }], reply: '缺里程' }), v);
  assert.equal(partial.drafts[0].odometer, null);
  assert.equal(partial.drafts[0].at, null);
  const broken = parseAgentReply('我无法回答', v);
  assert.equal(broken.drafts.length, 0);
  assert.ok(broken.error);
  assert.equal(broken.reply, '我无法回答');
});

test('drafts respect the vehicle energy type and count cap', () => {
  const fuelVehicle = vehicle();
  const mixed = { records: [{ kind: 'fuel', volume: 40 }, { kind: 'charge', kwh: 10 }], reply: '' };
  assert.equal(parseAgentReply(JSON.stringify(mixed), fuelVehicle).drafts.length, 1);
  const evVehicle = vehicle({ energy: 'ev' });
  assert.equal(parseAgentReply(JSON.stringify(mixed), evVehicle).drafts[0].kind, 'charge');
  const many = { records: Array.from({ length: 15 }, () => ({ kind: 'fuel', volume: 1 })), reply: '' };
  assert.equal(parseAgentReply(JSON.stringify(many), fuelVehicle).drafts.length, 10);
  assert.equal(parseAgentReply(JSON.stringify({ records: [{ kind: 'diesel' }], reply: '' }), fuelVehicle).error, '记录与车辆能源类型不符或格式无效');
});

test('normalizeDraftRecord allows missing odometer/time but validates fields', () => {
  const draft = normalizeDraftRecord({ kind: 'fuel', volume: '40', fuelAfter: 150 }, 'veh-1');
  assert.equal(draft.odometer, null);
  assert.equal(draft.at, null);
  assert.equal(draft.volume, 40);
  assert.equal(draft.fuelAfter, null);
  assert.equal(normalizeDraftRecord({ kind: 'x' }, 'veh-1'), null);
  assert.equal(normalizeDraftRecord(null, 'veh-1'), null);
});

test('missingDraftFields lists exactly what the dialog will require', () => {
  const v = vehicle();
  const complete = { kind: 'fuel', at: '2026-12-01T09:00:00Z', odometer: 1, volume: 40, amount: 300, fuelBefore: 10, fuelAfter: 100 };
  assert.deepEqual(missingDraftFields(complete, v), []);
  assert.deepEqual(missingDraftFields({ ...complete, odometer: null }, v), ['总里程']);
  const hybrid = vehicle({ energy: 'hybrid' });
  assert.deepEqual(missingDraftFields(complete, hybrid), ['剩余电量%']);
  const ev = vehicle({ energy: 'ev' });
  assert.deepEqual(missingDraftFields({ kind: 'charge', at: null, odometer: null, kwh: null, chargeAmount: null, socStart: null, socEnd: null }, ev), ['日期时间', '总里程', '充电电量', '充电金额', '开始/结束SOC%']);
});

test('agentChatBase strips the completions suffix for SDK clients', () => {
  assert.equal(agentChatBase('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1');
  assert.equal(agentChatBase('https://api.example.com/v1/chat/completions/'), 'https://api.example.com/v1');
  assert.equal(agentChatBase('http://192.168.1.20:8000'), 'http://192.168.1.20:8000');
  assert.equal(agentChatBase('ftp://x'), null);
});

test('agent system prompt carries tools and honesty rules', () => {
  const prompt = buildAgentSystemPrompt({ vehicle: vehicle({ energy: 'hybrid', tankCapacity: 50, batteryCapacity: 10 }), lastOdometer: 61000, now: '2026-12-01T10:00:00+08:00', imageCount: 3 });
  for (const needle of ['inspect_image', 'query_records', 'submit_drafts', '禁止复用', '请核对', '61000', '3 张图片', 'fuel 和 charge']) {
    assert.ok(prompt.includes(needle), needle);
  }
  const ev = buildAgentSystemPrompt({ vehicle: vehicle({ energy: 'ev' }), lastOdometer: null, now: 'x', imageCount: 0 });
  assert.ok(ev.includes('允许的记录类型：charge'));
});

test('isValidImageDataUrl enforces scheme and size caps', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  assert.equal(isValidImageDataUrl(png), true);
  assert.equal(isValidImageDataUrl(png, 10), false);
  assert.equal(isValidImageDataUrl('data:image/gif;base64,aGVsbG8='), false);
  assert.equal(isValidImageDataUrl('https://x/y.png'), false);
  assert.equal(isValidImageDataUrl(null), false);
});