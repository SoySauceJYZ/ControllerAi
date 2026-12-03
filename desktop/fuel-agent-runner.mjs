// Fuel assistant agent loop powered by pi (pi-agent-core + pi-ai).
// Bundled into fuel-agent-runner.bundle.mjs by scripts/build-agent.mjs so the
// packaged app carries only the openai-completions provider, not every SDK.
import { Agent } from '@mariozechner/pi-agent-core';
import { Type } from '@mariozechner/pi-ai';
import { normalizeDraftRecord } from '../src/fuel-data.js';
import { agentChatBase, buildAgentSystemPrompt, isValidImageDataUrl, parseAgentReply } from '../src/fuel-agent.js';

const MAX_TURNS = 8;
const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function toImageContent(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  return match ? { type: 'image', data: match[2], mimeType: match[1] } : null;
}

function userContent(text, images) {
  const parts = images.map(image => toImageContent(image.dataUrl)).filter(Boolean);
  return parts.length ? [{ type: 'text', text }, ...parts] : text;
}

export async function runFuelAgent({ baseUrl, apiKey, model, vehicle, lastOdometer = null, now, history = [], text, images = [], records = [], onProgress = () => {}, timeoutMs = 240000 }) {
  const base = agentChatBase(baseUrl);
  if (!base) return { ok: false, message: 'API 地址无效：仅支持 http/https' };
  const piModel = {
    id: model, name: model, api: 'openai-completions', provider: 'openai', baseUrl: base,
    reasoning: false, input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000, maxTokens: 8192,
    // Generic OpenAI-compatible servers (LAN gateways, Ollama, vLLM…) reject
    // OpenAI-only fields; keep the payload to the common subset.
    compat: {
      supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false,
      supportsUsageInStreaming: false, maxTokensField: 'max_tokens', supportsStrictMode: false,
      requiresToolResultName: false, requiresAssistantAfterToolResult: false,
      requiresThinkingAsText: false, requiresReasoningContentOnAssistantMessages: false,
      sendSessionAffinityHeaders: false, supportsLongCacheRetention: false,
    },
  };
  const currentImages = images.slice(0, 4).filter(image => isValidImageDataUrl(image?.dataUrl));
  const recentRecords = records
    .filter(record => record.vehicleId === vehicle.id)
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
    .slice(0, 20)
    .map(record => ({ at: record.at, kind: record.kind, odometer: record.odometer, volume: record.volume, kwh: record.kwh, amount: record.amount, paidAmount: record.paidAmount, chargeAmount: record.chargeAmount, fuelBefore: record.fuelBefore, fuelAfter: record.fuelAfter, socStart: record.socStart, socEnd: record.socEnd, socAt: record.socAt, fuelAt: record.fuelAt, station: record.station }));

  let submitted = null;
  let responseModel = null;
  let turns = 0;
  const steps = [];
  const tools = [
    {
      name: 'inspect_image', label: '重读原图',
      description: '重读第 index 张用户图片的原始高清图。截图中的数字读不清时使用，不要猜。',
      parameters: Type.Object({ index: Type.Integer({ minimum: 1, maximum: 4, description: '图片序号，从 1 开始' }) }),
      execute: async (_id, args) => {
        const image = currentImages[args.index - 1];
        if (!image) throw new Error(`图片序号 ${args.index} 超出范围（共 ${currentImages.length} 张）`);
        const original = isValidImageDataUrl(image.originalDataUrl, 6000000);
        const content = toImageContent(original ? image.originalDataUrl : image.dataUrl);
        steps.push({ tool: 'inspect_image', index: args.index });
        return {
          content: [
            { type: 'text', text: `第 ${args.index} 张图片${original ? '原图' : '（无更高清原图，此为压缩图）'}，请仔细读取其中的数字与时间。` },
            ...(content ? [content] : []),
          ],
          details: { index: args.index },
        };
      },
    },
    {
      name: 'query_records', label: '查询历史记录',
      description: '查询本车最近 20 条补能记录（时间/里程/数量/百分比），用于核对里程连续性与避免重复录入。',
      parameters: Type.Object({}),
      execute: async () => {
        steps.push({ tool: 'query_records' });
        return { content: [{ type: 'text', text: JSON.stringify({ lastOdometer, records: recentRecords }) }], details: { count: recentRecords.length } };
      },
    },
    {
      name: 'submit_drafts', label: '提交草稿',
      description: '信息足够时提交记录草稿并结束。缺关键信息时不要调用，直接回复追问。',
      parameters: Type.Object({
        reply: Type.String({ description: '给用户的简短中文回复，注明估算来源与待补项' }),
        records: Type.Array(Type.Any(), { description: '记录数组，字段见系统提示' }),
      }),
      execute: async (_id, args) => {
        const drafts = [];
        for (const item of Array.isArray(args.records) ? args.records.slice(0, 10) : []) {
          const draft = normalizeDraftRecord(item, vehicle.id);
          if (!draft) continue;
          if (vehicle.energy === 'fuel' && draft.kind !== 'fuel') continue;
          if (vehicle.energy === 'ev' && draft.kind !== 'charge') continue;
          drafts.push(draft);
        }
        submitted = { reply: typeof args.reply === 'string' ? args.reply : '', drafts };
        steps.push({ tool: 'submit_drafts', count: drafts.length });
        return { content: [{ type: 'text', text: `已接收 ${drafts.length} 条草稿，等待用户核对入库。` }], details: { count: drafts.length }, terminate: true };
      },
    },
  ];

  const agent = new Agent({ getApiKey: () => apiKey, toolExecution: 'sequential' });
  agent.state.model = piModel;
  agent.state.systemPrompt = buildAgentSystemPrompt({ vehicle, lastOdometer, now, imageCount: currentImages.length });
  agent.state.tools = tools;

  // Carry recent history (text + a bounded photo budget) so follow-ups keep context.
  const recent = history.slice(-8);
  let imageBudget = 4;
  const prepared = [];
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i];
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string' || !item.content.trim()) continue;
    let carried = [];
    if (item.role === 'user' && Array.isArray(item.images) && imageBudget > 0) {
      carried = item.images.filter(image => isValidImageDataUrl(image?.dataUrl)).slice(0, imageBudget);
      imageBudget -= carried.length;
    }
    prepared.unshift(item.role === 'user'
      ? { role: 'user', content: userContent(item.content.slice(0, 4000), carried), timestamp: Date.now() }
      : { role: 'assistant', content: [{ type: 'text', text: item.content.slice(0, 4000) }], api: piModel.api, provider: piModel.provider, model, usage: ZERO_USAGE, stopReason: 'stop', timestamp: Date.now() });
  }
  if (prepared.length) agent.state.messages = prepared;

  agent.subscribe(event => {
    if (event.type === 'turn_start') {
      turns += 1;
      onProgress({ type: 'turn', turn: turns });
      if (turns > MAX_TURNS) agent.abort();
    } else if (event.type === 'tool_execution_start') {
      onProgress({ type: 'tool', tool: event.toolName, args: event.args });
    } else if (event.type === 'message_end' && event.message?.role === 'assistant' && event.message.responseModel) {
      responseModel = event.message.responseModel;
    }
  });

  const timer = setTimeout(() => agent.abort(), timeoutMs);
  try {
    await agent.prompt({ role: 'user', content: userContent(text, currentImages), timestamp: Date.now() });
    await agent.waitForIdle();
  } finally { clearTimeout(timer); }

  const meta = { steps, turns, model: responseModel || model, imagesSent: currentImages.length };
  if (submitted) {
    return { ok: true, reply: submitted.reply || (submitted.drafts.length ? '已提取记录，请核对后入库。' : '没有识别到补能记录。'), drafts: submitted.drafts, ...meta };
  }
  const lastAssistant = [...agent.state.messages].reverse().find(message => message.role === 'assistant');
  if (!lastAssistant) return { ok: false, message: '模型未返回内容', ...meta };
  if (lastAssistant.stopReason === 'error' || lastAssistant.stopReason === 'aborted') {
    return { ok: false, message: lastAssistant.errorMessage || (turns > MAX_TURNS ? `已达 ${MAX_TURNS} 轮上限，请简化输入或补充信息` : '智能体运行被中止'), ...meta };
  }
  const content = lastAssistant.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
  // Legacy fallback: a model that ignores tools and answers with the old JSON shape.
  const parsed = parseAgentReply(content, vehicle);
  return { ok: true, reply: parsed.drafts.length ? (parsed.reply || '已提取记录，请核对后入库。') : (content || '没有识别到补能记录。'), drafts: parsed.drafts, ...meta };
}