import { normalizeDraftRecord } from './fuel-data.js';

export const AGENT_CONFIG_STORAGE = 'orbit-fuel-agent-v1';

export function loadAgentConfig(storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(AGENT_CONFIG_STORAGE));
    if (!saved || typeof saved !== 'object') return null;
    const baseUrl = typeof saved.baseUrl === 'string' ? saved.baseUrl.trim() : '';
    const apiKey = typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '';
    const model = typeof saved.model === 'string' ? saved.model.trim() : '';
    if (!baseUrl || !apiKey || !model) return null;
    return { baseUrl, apiKey, model };
  } catch { return null; }
}

export function saveAgentConfig(config, storage = localStorage) {
  storage.setItem(AGENT_CONFIG_STORAGE, JSON.stringify(config));
}

// OpenAI-compatible endpoint. The user owns the endpoint, so plain HTTP is
// allowed for LAN/internal servers as well as HTTPS; other schemes are rejected.
function validAgentUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) return null;
  let url;
  try { url = new URL(baseUrl.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return url;
}

export function agentEndpoint(baseUrl) {
  const url = validAgentUrl(baseUrl);
  if (!url) return null;
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return `${url.origin}${path}`;
}

export function agentModelsEndpoint(baseUrl) {
  const url = validAgentUrl(baseUrl);
  if (!url) return null;
  let path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/chat/completions')) path = path.slice(0, -'/chat/completions'.length);
  if (!path.endsWith('/models')) path += '/models';
  return `${url.origin}${path}`;
}

// Base URL for SDK clients that append /chat/completions themselves (pi-ai).
export function agentChatBase(baseUrl) {
  const endpoint = agentEndpoint(baseUrl);
  return endpoint ? endpoint.slice(0, -'/chat/completions'.length) : null;
}

// OpenAI list-models shape {data:[{id}]}; tolerate a bare array as well.
export function parseModelList(payload) {
  const raw = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  const seen = new Set();
  const models = [];
  for (const item of raw) {
    const id = typeof item === 'string' ? item : typeof item?.id === 'string' ? item.id : null;
    if (!id || !id.trim() || seen.has(id)) continue;
    seen.add(id);
    models.push(id.slice(0, 120));
    if (models.length >= 200) break;
  }
  return models;
}

const SCHEMA = `{"records":[{"kind":"fuel 或 charge","at":"ISO8601 或 null","odometer":数字或null,"volume":升或null,"pricePerUnit":元/升或null,"amount":元或null,"paidAmount":实付元或null,"fuelBefore":0-100或null,"fuelAfter":0-100或null,"socAt":0-100或null,"kwh":度或null,"chargePrice":元/度或null,"chargeAmount":元或null,"socStart":0-100或null,"socEnd":0-100或null,"fuelAt":0-100或null,"fuelGrade":"92/95/98/0号柴油/其他 或 null","station":"站名或null","missedPrevious":false,"note":"备注"}],"reply":"给用户的中文回复"}`;

export function buildParseMessages({ vehicle, lastOdometer, now, history = [], text, images = [] }) {
  const allowed = vehicle.energy === 'ev' ? 'charge' : vehicle.energy === 'fuel' ? 'fuel' : 'fuel 和 charge';
  const system = [
    '你是 ControllerAi 的能耗记录助手，把用户的自然语言补能描述提取成结构化记录。',
    `当前车辆：${vehicle.name}，能源类型 ${vehicle.energy}（允许的记录类型：${allowed}）${vehicle.tankCapacity !== null ? `，油箱 ${vehicle.tankCapacity}L` : ''}${vehicle.batteryCapacity !== null ? `，电池 ${vehicle.batteryCapacity}kWh` : ''}。`,
    lastOdometer !== null ? `上次记录里程 ${lastOdometer} 公里，仅供核对，用户未报新里程时 odometer 必须为 null 并在 reply 中询问。` : '尚无历史里程，用户未报里程时 odometer 必须为 null 并询问。',
    `当前时间：${now}。相对日期（今天/昨天/上周五）据此换算成 ISO8601；用户未提时间则 at 为 null。`,
    '铁律：用户没说的数字一律 null，绝不猜测或编造里程、百分比、价格、数量。「加满」→ fuelAfter=100；「充满」→ socEnd=100。金额=单价×数量可计算得出。优惠/实付只在用户提及时填写。',
    ...(images.length ? ['用户附带了图片（可能是加油机屏幕、小票、仪表盘或充电桩屏幕）：从图中读取数字填入对应字段，图中没有的字段仍为 null，读不清的数字不要猜。'] : []),
    `只输出一个 JSON 对象（不要代码围栏外的文字），格式：${SCHEMA}`,
    '一次输入可含多条记录。reply 用简短中文说明提取结果；缺必填字段（里程、加油量/充电电量、金额、油量/SOC 百分比）时列出缺失项并追问。混动车加油记录需要 fuelBefore/fuelAfter/socAt，充电记录需要 socStart/socEnd/fuelAt；纯油车不需要 SOC 字段，纯电车不需要油量字段。',
  ].join('\n');
  const messages = [{ role: 'system', content: system }];
  // Follow-up turns must still see recent photos: carry images from the newest
  // user messages within a fixed budget so "继续" can keep reading the same shots.
  const recent = history.slice(-8);
  let imageBudget = 4;
  const prepared = [];
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i];
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string' || !item.content.trim()) continue;
    let images = [];
    if (item.role === 'user' && Array.isArray(item.images) && imageBudget > 0) {
      images = item.images.filter(image => typeof image?.dataUrl === 'string').slice(0, imageBudget);
      imageBudget -= images.length;
    }
    prepared.unshift({ role: item.role, content: item.content.slice(0, 4000), images });
  }
  for (const item of prepared) {
    messages.push(item.images.length
      ? { role: item.role, content: [{ type: 'text', text: item.content }, ...item.images.map(image => ({ type: 'image_url', image_url: { url: image.dataUrl } }))] }
      : { role: item.role, content: item.content });
  }
  messages.push({
    role: 'user',
    content: images.length
      ? [{ type: 'text', text }, ...images.map(image => ({ type: 'image_url', image_url: { url: image.dataUrl } }))]
      : text,
  });
  return messages;
}

const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function isValidImageDataUrl(value, maxLength = 600000) {
  return typeof value === 'string' && value.length <= maxLength && IMAGE_DATA_URL.test(value);
}

// System prompt for the pi agent loop. Unlike the old single-shot prompt, the
// agent may inspect originals and query history before committing drafts.
export function buildAgentSystemPrompt({ vehicle, lastOdometer, now, imageCount = 0 }) {
  const allowed = vehicle.energy === 'ev' ? 'charge' : vehicle.energy === 'fuel' ? 'fuel' : 'fuel 和 charge';
  return [
    '你是 ControllerAi 的能耗记录智能体，把用户的自然语言/截图补能描述提取成结构化记录。你可以分多步调用工具，先核实再提交，不要一次猜完。',
    `当前车辆：${vehicle.name}，能源类型 ${vehicle.energy}（允许的记录类型：${allowed}）${vehicle.tankCapacity !== null && vehicle.tankCapacity !== undefined ? `，油箱 ${vehicle.tankCapacity}L` : ''}${vehicle.batteryCapacity !== null && vehicle.batteryCapacity !== undefined ? `，电池 ${vehicle.batteryCapacity}kWh` : ''}。`,
    lastOdometer !== null && lastOdometer !== undefined ? `上次记录里程 ${lastOdometer} 公里，仅供核对。` : '尚无历史里程。',
    `当前时间：${now}。相对日期（今天/昨天/上周五）据此换算成 ISO8601；用户未提时间则 at 为 null。`,
    `用户本轮附带 ${imageCount} 张图片。可用工具：`,
    '- inspect_image(index)：重读第 index 张用户图片的原始高清图。截图数字读不清时先用它，不要猜。',
    '- query_records()：查询本车最近记录（时间/里程/数量/百分比），用于核对里程连续性、避免重复录入。',
    '- submit_drafts(reply, records)：信息足够时提交草稿并结束。records 字段：' + SCHEMA,
    '流程：先仔细读文字和图片；数字不确定就 inspect_image；需要核对里程就 query_records；信息足够就 submit_drafts；缺关键信息时直接回复追问（不调用工具）。',
    '铁律：',
    '- 数字只能来自用户文字或用户图片。助手自己历史回复中的数字不是证据，禁止复用。',
    '- 截图中的仪表读数（总里程/油量%/SOC%）通常晚于补能时刻：允许把最近一次可见读数用于时间最接近的记录，但必须在 reply 注明「里程/油量取自 xx 时刻截图，请核对」；完全没有读数才填 null 并追问。',
    '- 图中没有的字段一律 null，绝不编造价格、数量、百分比。「加满」→ fuelAfter=100；「充满」→ socEnd=100。金额=单价×数量可计算得出。优惠/实付只在用户提及时填写。',
    '- 一次输入可含多条记录。reply 用简短中文说明提取结果与待补项。',
    '- 混动车加油记录需要 fuelBefore/fuelAfter/socAt，充电记录需要 socStart/socEnd/fuelAt；纯油车不需要 SOC 字段，纯电车不需要油量字段。',
  ].join('\n');
}

// Boundary validation for chat payloads: text or OpenAI vision parts with local
// data URLs only — the main process never fetches remote image URLs.
export function sanitizeChatMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 40) return null;
  const out = [];
  for (const message of messages) {
    const role = message?.role === 'system' ? 'system' : message?.role === 'assistant' ? 'assistant' : 'user';
    const content = message?.content;
    if (typeof content === 'string') { out.push({ role, content: content.slice(0, 12000) }); continue; }
    if (Array.isArray(content)) {
      const parts = [];
      let images = 0;
      for (const part of content) {
        if (part?.type === 'text' && typeof part.text === 'string') parts.push({ type: 'text', text: part.text.slice(0, 12000) });
        else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string'
          && IMAGE_DATA_URL.test(part.image_url.url) && part.image_url.url.length <= 600000 && images < 4) {
          parts.push({ type: 'image_url', image_url: { url: part.image_url.url } });
          images += 1;
        }
      }
      if (!parts.length) return null;
      out.push({ role, content: parts });
      continue;
    }
    return null;
  }
  return out;
}

function extractJson(content) {
  if (typeof content !== 'string') return null;
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : content;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

export function parseAgentReply(content, vehicle) {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object') return { reply: typeof content === 'string' ? content : '', drafts: [], error: '模型未返回可解析的记录 JSON' };
  const reply = typeof parsed.reply === 'string' ? parsed.reply : '';
  const drafts = [];
  const raw = Array.isArray(parsed.records) ? parsed.records.slice(0, 10) : [];
  for (const item of raw) {
    const draft = normalizeDraftRecord(item, vehicle.id);
    if (!draft) continue;
    if (vehicle.energy === 'fuel' && draft.kind !== 'fuel') continue;
    if (vehicle.energy === 'ev' && draft.kind !== 'charge') continue;
    drafts.push(draft);
  }
  return { reply, drafts, error: raw.length && !drafts.length ? '记录与车辆能源类型不符或格式无效' : null };
}

export function missingDraftFields(draft, vehicle) {
  const missing = [];
  if (draft.at === null) missing.push('日期时间');
  if (draft.odometer === null) missing.push('总里程');
  if (draft.kind === 'fuel') {
    if (!(draft.volume > 0)) missing.push('加油量');
    if (draft.amount === null) missing.push('金额');
    if (draft.fuelBefore === null || draft.fuelAfter === null) missing.push('加油前/后油量%');
    if (vehicle.energy === 'hybrid' && draft.socAt == null) missing.push('剩余电量%');
  } else {
    if (!(draft.kwh > 0)) missing.push('充电电量');
    if (draft.chargeAmount === null) missing.push('充电金额');
    if (draft.socStart === null || draft.socEnd === null) missing.push('开始/结束SOC%');
    if (vehicle.energy === 'hybrid' && draft.fuelAt == null) missing.push('剩余油量%');
  }
  return missing;
}