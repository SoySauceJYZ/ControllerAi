import { useEffect, useRef, useState } from 'react';
import { Check, GasPump, ImageSquare, Lightning, PaperPlaneRight, Robot, Sparkle, Trash, WarningCircle, X } from '@phosphor-icons/react';
import { missingDraftFields } from '../fuel-agent.js';
import { FUEL_IMAGE_LIMIT } from '../fuel-data.js';
import { IDEA_IMAGE_ACCEPT, compressIdeaImage } from '../idea-images.js';
import { formatNumber } from '../fuel-economy.js';
import { IconButton } from './Ui';
import { FuelRecordDialog } from './FuelRecordDialog';

const draftDate = value => value ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : '时间待补';
const STEP_LABELS = { inspect_image: '重读原图', query_records: '核对历史记录', submit_drafts: '生成草稿' };
const stepText = step => step.type === 'turn' ? `第 ${step.turn} 轮推理` : `${STEP_LABELS[step.tool] || step.tool}${step.tool === 'inspect_image' ? `（图 ${step.args?.index}）` : ''}`;

function DraftCard({ draft, vehicle, onConfirm, onDiscard }) {
  const missing = missingDraftFields(draft, vehicle);
  const quantity = draft.kind === 'charge' ? `${formatNumber(draft.kwh)} 度` : `${formatNumber(draft.volume)} L`;
  const cost = draft.kind === 'charge' ? draft.chargeAmount : draft.paidAmount ?? draft.amount;
  return <div className={`fuel-draft-card ${draft.status}`} data-draft-status={draft.status}>
    <div className="fuel-draft-head">
      <span className={`fuel-record-kind ${draft.kind}`}>{draft.kind === 'charge' ? <Lightning size={13} className="amber" /> : <GasPump size={13} className="green" />}{draft.kind === 'charge' ? '充电' : '加油'}</span>
      <span>{draftDate(draft.at)} · {draft.odometer !== null ? `${formatNumber(draft.odometer, 0)} km` : '里程待补'}</span>
    </div>
    <div className="fuel-draft-meta">{quantity} · {cost === null ? '费用待补' : `${formatNumber(cost)} 元`}{draft.station && ` · ${draft.station}`}{draft.fuelGrade && ` · ${draft.fuelGrade}`}</div>
    {draft.status === 'pending' && <>
      {missing.length > 0 && <div className="fuel-draft-missing"><WarningCircle size={12} />待补：{missing.join('、')}</div>}
      <div className="fuel-draft-actions">
        <button type="button" className="button primary" onClick={onConfirm}><Check size={13} />核对并入库</button>
        <button type="button" className="button secondary" onClick={onDiscard}><Trash size={13} />丢弃</button>
      </div>
    </>}
    {draft.status === 'saved' && <div className="fuel-draft-done"><Check size={12} />已入库</div>}
    {draft.status === 'discarded' && <div className="fuel-draft-done muted">已丢弃</div>}
  </div>;
}

export function FuelAgentPanel({ vehicle, records, config, onOpenSettings, onSaveRecord, onNotify }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [steps, setSteps] = useState([]);
  const [editingDraft, setEditingDraft] = useState(null);
  const [composerImages, setComposerImages] = useState([]);
  const [imageBusy, setImageBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const scrollRef = useRef(null);
  const fileRef = useRef(null);
  const runIdRef = useRef(null);
  const bridge = typeof window !== 'undefined' && window.orbitFuel?.agentRun ? window.orbitFuel : null;
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); }, [messages, pending, steps]);
  useEffect(() => {
    if (!bridge?.onAgentProgress) return undefined;
    return bridge.onAgentProgress(step => { if (step && step.runId === runIdRef.current) setSteps(current => [...current, step]); });
  }, [bridge]);

  const attachImages = async files => {
    const list = [...files].filter(file => file && file.type.startsWith('image/'));
    if (!list.length || imageBusy) return;
    const room = FUEL_IMAGE_LIMIT - composerImages.length;
    if (room <= 0) { onNotify(`每条消息最多 ${FUEL_IMAGE_LIMIT} 张图片`); return; }
    setImageBusy(true);
    const added = [];
    for (const file of list.slice(0, room)) {
      try {
        const compressed = await compressIdeaImage(file);
        // Keep a full-resolution copy in memory so the agent can re-read small
        // digits via inspect_image; originals never leave the machine unrequested.
        let originalDataUrl;
        if (file.size <= 3 * 1024 * 1024) {
          originalDataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('图片无法读取，请换一张试试'));
            reader.readAsDataURL(file);
          });
        }
        added.push({ ...compressed, originalDataUrl });
      } catch (error) { onNotify(error.message); }
    }
    setImageBusy(false);
    if (added.length) setComposerImages(current => [...current, ...added]);
    if (list.length > room) onNotify(`每条消息最多 ${FUEL_IMAGE_LIMIT} 张图片`);
  };

  const patchDraft = (messageId, draftId, patch) => setMessages(current => current.map(message => message.id !== messageId ? message : {
    ...message, drafts: message.drafts.map(draft => draft.draftId === draftId ? { ...draft, ...patch } : draft),
  }));

  const send = async () => {
    const text = input.trim();
    if ((!text && !composerImages.length) || pending || imageBusy || !vehicle || !config || !bridge) return;
    const images = composerImages;
    const history = messages.map(message => ({ role: message.role, content: message.content, images: message.images }));
    const userMessage = { id: crypto.randomUUID(), role: 'user', content: text || '（图片）', images: images.length ? images : undefined };
    setMessages(current => [...current, userMessage]);
    setInput('');
    setComposerImages([]);
    setPending(true);
    setSteps([]);
    const runId = crypto.randomUUID();
    runIdRef.current = runId;
    const vehicleRecords = records.filter(record => record.vehicleId === vehicle.id);
    const lastOdometer = vehicleRecords.length ? Math.max(...vehicleRecords.map(record => record.odometer)) : null;
    const result = await bridge.agentRun({
      ...config, runId, vehicle, lastOdometer, now: new Date().toISOString(), history,
      text: text || '请从图片中提取补能记录。', images,
    }).catch(() => ({ ok: false, message: 'API 调用失败' }));
    if (!result.ok) {
      setMessages(current => [...current, { id: crypto.randomUUID(), role: 'assistant', content: result.message, error: true }]);
    } else {
      setMessages(current => [...current, {
        id: crypto.randomUUID(), role: 'assistant',
        content: result.reply || (result.drafts?.length ? '已提取记录，请核对后入库。' : '没有识别到补能记录。'),
        drafts: (result.drafts || []).map(draft => ({ ...draft, draftId: crypto.randomUUID(), status: 'pending' })),
        meta: { model: result.model, turns: result.turns, imagesSent: result.imagesSent },
      }]);
    }
    runIdRef.current = null;
    setPending(false);
    setSteps([]);
  };

  return <section className="fuel-agent" aria-label="能耗助手">
    <header className="monitor-heading"><div><Robot size={17} /><h2>能耗助手</h2><span className="readonly-tag"><Sparkle size={10} />{config ? config.model : '未配置'}</span></div>{vehicle && <span className="fuel-agent-vehicle">{vehicle.name}</span>}</header>
    {!bridge ? <div className="fuel-agent-guide"><p>能耗助手通过桌面版主进程调用你配置的 API，网页预览不可用。</p></div>
      : !config ? <div className="fuel-agent-guide"><Robot size={26} weight="light" /><h3>配置你的 API</h3><p>在设置中填写 OpenAI 兼容接口（Base URL / Key / 模型），即可用一句话记油耗。Key 只存本地，请求只发往你自己的接口。</p><button type="button" className="button primary" onClick={onOpenSettings}>去设置</button></div>
        : !vehicle ? <div className="fuel-agent-guide"><p>先在左侧添加一辆车，助手才知道往哪辆车记。</p></div>
          : <>
            <div className="fuel-agent-scroll" ref={scrollRef}>
              {messages.length === 0 && <div className="fuel-agent-hint">试试：「今天下午加了 40 升 92，单价 7.6，加满了，表显 60821」{vehicle.energy === 'hybrid' && '；混动还可以说「昨晚充电 16 度，从 25% 充到 100%，花了 19 块」'}。也可以直接拍加油机屏幕/小票/仪表盘粘贴进来（需模型支持视觉）。助手会分步读图、核对里程，提取后由你核对入库；截图里最近的仪表读数会注明时刻供你确认，没依据的数字不会编造。</div>}
              {messages.map(message => <div key={message.id} className={`fuel-agent-message ${message.role} ${message.error ? 'error' : ''}`}>
                {message.images?.length > 0 && <div className="idea-thumbs fuel-agent-message-images">{message.images.map(image => <span key={image.id} className="idea-thumb"><img src={image.dataUrl} alt="消息图片" loading="lazy" decoding="async" /></span>)}</div>}
                <p>{message.content}</p>
                {message.drafts?.map(draft => <DraftCard key={draft.draftId} draft={draft} vehicle={vehicle}
                  onConfirm={() => setEditingDraft({ messageId: message.id, draft })}
                  onDiscard={() => patchDraft(message.id, draft.draftId, { status: 'discarded' })} />)}
                {message.meta && <div className="fuel-agent-meta">模型 {message.meta.model} · {message.meta.turns} 轮 · 发送 {message.meta.imagesSent} 图</div>}
              </div>)}
              {pending && <div className="fuel-agent-message assistant"><p className="muted">智能体运行中…</p>{steps.length > 0 && <ul className="fuel-agent-steps">{steps.map((step, index) => <li key={index}>{stepText(step)}</li>)}</ul>}</div>}
            </div>
            <form className={`fuel-agent-composer ${dragOver ? 'drag-over' : ''}`} onSubmit={event => { event.preventDefault(); send(); }}
              onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
              onDragLeave={() => setDragOver(false)}
              onDrop={event => { event.preventDefault(); setDragOver(false); attachImages(event.dataTransfer.files); }}>
              {composerImages.length > 0 && <div className="idea-draft-images fuel-agent-composer-images">{composerImages.map(image => <span key={image.id} className="idea-draft-thumb"><img src={image.dataUrl} alt="待发送图片" /><IconButton label="移除图片" onClick={() => setComposerImages(composerImages.filter(item => item.id !== image.id))}><X size={11} /></IconButton></span>)}</div>}
              <div className="fuel-agent-composer-row">
                <IconButton label="添加图片（加油机/小票/仪表盘）" disabled={imageBusy || composerImages.length >= FUEL_IMAGE_LIMIT} onClick={() => fileRef.current?.click()}><ImageSquare size={16} /></IconButton>
                <textarea aria-label="描述补能记录" placeholder="一句话描述加油/充电，可粘贴图片，Enter 发送…" rows={2} value={input} disabled={pending}
                  onChange={event => setInput(event.target.value)}
                  onPaste={event => {
                    const files = [...event.clipboardData.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
                    if (files.length) { event.preventDefault(); attachImages(files); }
                  }}
                  onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
                <IconButton label="发送" className="fuel-agent-send" disabled={pending || imageBusy || (!input.trim() && !composerImages.length)} onClick={send}><PaperPlaneRight size={16} /></IconButton>
              </div>
              <input ref={fileRef} type="file" accept={IDEA_IMAGE_ACCEPT} multiple hidden onChange={event => { attachImages(event.target.files); event.target.value = ''; }} />
            </form>
          </>}
    {editingDraft && vehicle && <FuelRecordDialog vehicle={vehicle} record={null} draft={editingDraft.draft} records={records}
      onSave={async record => {
        const ok = await onSaveRecord(record);
        if (ok) { patchDraft(editingDraft.messageId, editingDraft.draft.draftId, { status: 'saved' }); onNotify('记录已入库'); }
        return ok;
      }}
      onDelete={async () => false}
      onClose={() => setEditingDraft(null)} onNotify={onNotify} />}
  </section>;
}