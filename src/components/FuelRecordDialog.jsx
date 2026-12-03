import { useRef, useState } from 'react';
import { Check, GasPump, ImageSquare, Lightning, Plus, Trash, X } from '@phosphor-icons/react';
import { FUEL_IMAGE_LIMIT, FUEL_NOTE_LIMIT, completeTriad, derivePaid, fuelGrades, solveTriad } from '../fuel-data.js';
import { IDEA_IMAGE_ACCEPT, compressIdeaImage } from '../idea-images.js';
import { IconButton, Modal } from './Ui';
import { Select } from './Select';
import { ImagePreview } from './IdeasPanel';

const num = value => {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const localInputValue = date => {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const triadFields = {
  fuel: { price: 'pricePerUnit', quantity: 'volume', amount: 'amount' },
  charge: { price: 'chargePrice', quantity: 'kwh', amount: 'chargeAmount' },
};

function NumberField({ id, label, unit, required, value, onChange, placeholder, step = '0.01' }) {
  return <div className="fuel-number-field">
    <label className="field-label" htmlFor={id}>{label}{unit && <small>{unit}</small>}{required && <span>*</span>}</label>
    <input id={id} className="form-input" type="number" min="0" step={step} inputMode="decimal" value={value} placeholder={placeholder || '0.0'} onChange={e => onChange(e.target.value)} />
  </div>;
}

export function FuelRecordDialog({ vehicle, record, draft = null, records, onSave, onDelete, onClose, onNotify }) {
  const source = record || draft;
  const vehicleRecords = records.filter(item => item.vehicleId === vehicle.id);
  const lastOdometer = vehicleRecords.length ? Math.max(...vehicleRecords.map(item => item.odometer)) : null;
  const [form, setForm] = useState(() => {
    const base = source ? {
      at: source.at ? localInputValue(new Date(source.at)) : localInputValue(new Date()),
      odometer: source.odometer === null || source.odometer === undefined ? '' : String(source.odometer), kind: source.kind,
      pricePerUnit: source.pricePerUnit ?? '', volume: source.volume ?? '', amount: source.amount ?? '',
      paidPrice: source.paidPrice ?? '', discount: source.discount ?? '', paidAmount: source.paidAmount ?? '',
      fuelBefore: source.fuelBefore ?? '', fuelAfter: source.fuelAfter ?? '', socAt: source.socAt ?? '',
      chargePrice: source.chargePrice ?? '', kwh: source.kwh ?? '', chargeAmount: source.chargeAmount ?? '',
      socStart: source.socStart ?? '', socEnd: source.socEnd ?? '', fuelAt: source.fuelAt ?? '',
      fuelGrade: source.fuelGrade || '', station: source.station || '',
      missedPrevious: source.missedPrevious === true, note: source.note || '',
    } : {
      at: localInputValue(new Date()), odometer: '', kind: vehicle.energy === 'ev' ? 'charge' : 'fuel',
      pricePerUnit: '', volume: '', amount: '', paidPrice: '', discount: '', paidAmount: '',
      fuelBefore: '', fuelAfter: '', socAt: '', chargePrice: '', kwh: '', chargeAmount: '',
      socStart: '', socEnd: '', fuelAt: '', fuelGrade: '', station: '',
      missedPrevious: false, note: '',
    };
    // Prefilled drafts/records may carry only two of the triad (e.g. 金额+电量);
    // derive the missing third (折合电价) instead of leaving an empty 0.0 field.
    const map = triadFields[base.kind];
    const solved = completeTriad({ price: num(base[map.price]), quantity: num(base[map.quantity]), amount: num(base[map.amount]) });
    for (const role of ['price', 'quantity', 'amount']) {
      if (base[map[role]] === '' && solved[role] !== null) base[map[role]] = String(solved[role]);
    }
    return base;
  });
  const [images, setImages] = useState(source?.images || []);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const fileRef = useRef(null);
  const kind = form.kind;
  const hybrid = vehicle.energy === 'hybrid';
  const set = (key, value) => { setForm(current => ({ ...current, [key]: value })); setError(''); };

  const setTriad = (role, raw) => {
    setForm(current => {
      const map = triadFields[current.kind];
      const parsed = num(raw);
      const before = { price: num(current[map.price]), quantity: num(current[map.quantity]), amount: num(current[map.amount]), [role]: parsed };
      const solved = solveTriad(role, before);
      const next = { ...current, [map[role]]: raw };
      for (const key of ['price', 'quantity', 'amount']) {
        if (key !== role && solved[key] !== before[key]) next[map[key]] = solved[key] === null ? '' : String(solved[key]);
      }
      return next;
    });
    setError('');
  };
  const setPaid = (field, raw) => {
    setForm(current => {
      const before = { paidPrice: num(current.paidPrice), discount: num(current.discount), paidAmount: num(current.paidAmount), [field]: num(raw) };
      const solved = derivePaid(field, before, num(current.amount), num(current.volume));
      const next = { ...current, [field]: raw };
      for (const key of ['paidPrice', 'discount', 'paidAmount']) {
        if (key !== field && solved[key] !== before[key]) next[key] = solved[key] === null ? '' : String(solved[key]);
      }
      return next;
    });
    setError('');
  };

  const attachImages = async files => {
    const list = [...files].filter(file => file && file.type.startsWith('image/'));
    if (!list.length || busy) return;
    const room = FUEL_IMAGE_LIMIT - images.length;
    if (room <= 0) { onNotify(`每条记录最多 ${FUEL_IMAGE_LIMIT} 张图片`); return; }
    setBusy(true);
    const added = [];
    for (const file of list.slice(0, room)) {
      try { added.push(await compressIdeaImage(file)); }
      catch (e) { onNotify(e.message); }
    }
    setBusy(false);
    if (added.length) setImages(current => [...current, ...added]);
    if (list.length > room) onNotify(`每条记录最多 ${FUEL_IMAGE_LIMIT} 张图片`);
  };

  const stationSuggestions = [...new Set(vehicleRecords.filter(item => item.kind === kind && item.station).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map(item => item.station))].filter(station => station !== form.station).slice(0, 8);

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!form.at || !Number.isFinite(Date.parse(form.at))) { setError('请填写日期时间'); return; }
    if (num(form.odometer) === null) { setError('请填写当前总里程'); return; }
    if (kind === 'fuel') {
      if (!(num(form.volume) > 0)) { setError('请填写加油量'); return; }
      if (num(form.amount) === null) { setError('请填写机显单价或机显金额'); return; }
      if (num(form.fuelBefore) === null || num(form.fuelAfter) === null) { setError('请填写加油前/后剩余油量百分比'); return; }
      if (hybrid && num(form.socAt) === null) { setError('混动车请填写加油时剩余电量'); return; }
    } else {
      if (!(num(form.kwh) > 0)) { setError('请填写充电电量'); return; }
      if (num(form.chargeAmount) === null) { setError('请填写充电金额或折合电价'); return; }
      if (num(form.socStart) === null || num(form.socEnd) === null) { setError('请填写开始/结束充电电量百分比'); return; }
      if (hybrid && num(form.fuelAt) === null) { setError('混动车请填写充电时剩余油量'); return; }
    }
    setBusy(true);
    const ok = await onSave({
      id: record?.id || `rec-${crypto.randomUUID().slice(0, 8)}`,
      vehicleId: vehicle.id, kind,
      at: new Date(form.at).toISOString(),
      odometer: num(form.odometer),
      volume: num(form.volume), pricePerUnit: num(form.pricePerUnit), amount: num(form.amount),
      paidPrice: num(form.paidPrice), discount: num(form.discount), paidAmount: num(form.paidAmount),
      fuelBefore: num(form.fuelBefore), fuelAfter: num(form.fuelAfter), socAt: num(form.socAt),
      kwh: num(form.kwh), chargePrice: num(form.chargePrice), chargeAmount: num(form.chargeAmount),
      socStart: num(form.socStart), socEnd: num(form.socEnd), fuelAt: num(form.fuelAt),
      fuelGrade: form.fuelGrade, station: form.station,
      missedPrevious: form.missedPrevious, note: form.note, images,
    });
    setBusy(false);
    if (ok) onClose();
  };

  return <Modal title={record ? '编辑补能记录' : draft ? '核对并入库' : '记一笔'} eyebrow={`${vehicle.name} · 参考小熊油耗口径`} onClose={onClose} className="fuel-record-dialog">
    <form onSubmit={submit}>
      <div className="form-grid fuel-record-grid">
        <div><label className="field-label" htmlFor="fuel-at">日期时间 <span>*</span></label><input id="fuel-at" className="form-input" type="datetime-local" value={form.at} onChange={e => set('at', e.target.value)} required /></div>
        <NumberField id="fuel-odometer" label="当前总里程" unit="公里" required value={form.odometer} onChange={value => set('odometer', value)} placeholder={lastOdometer !== null ? `上次 ${lastOdometer}` : '里程表读数'} step="1" />
      </div>
      <div className="fuel-kind-row">
        <span className="field-label">充能方式{hybrid && <small>二选一</small>} <span>*</span></span>
        {hybrid
          ? <div className="fuel-kind-switch" role="group" aria-label="充能方式">
            <button type="button" aria-pressed={kind === 'charge'} onClick={() => set('kind', 'charge')}><Lightning size={13} />充电</button>
            <button type="button" aria-pressed={kind === 'fuel'} onClick={() => set('kind', 'fuel')}><GasPump size={13} />加油</button>
          </div>
          : <span className="fuel-kind-static">{kind === 'charge' ? <Lightning size={13} className="amber" /> : <GasPump size={13} className="green" />}{kind === 'charge' ? '充电' : '加油'}</span>}
      </div>
      {kind === 'fuel' ? <>
        <div className="fuel-triad">
          <NumberField id="fuel-price" label="机显单价" unit="元/升" required value={form.pricePerUnit} onChange={value => setTriad('price', value)} />
          <span className="fuel-triad-op">×</span>
          <NumberField id="fuel-volume" label="加油量" unit="升" required value={form.volume} onChange={value => setTriad('quantity', value)} />
          <span className="fuel-triad-op">=</span>
          <NumberField id="fuel-amount" label="机显金额" unit="元" required value={form.amount} onChange={value => setTriad('amount', value)} />
        </div>
        <div className="fuel-triad">
          <NumberField id="fuel-paid-price" label="实付单价" unit="元/升" value={form.paidPrice} onChange={value => setPaid('paidPrice', value)} />
          <NumberField id="fuel-discount" label="优惠金额" unit="元" value={form.discount} onChange={value => setPaid('discount', value)} />
          <NumberField id="fuel-paid-amount" label="实付金额" unit="元" value={form.paidAmount} onChange={value => setPaid('paidAmount', value)} />
        </div>
        <div className="form-grid fuel-record-grid">
          <NumberField id="fuel-before" label="加油前剩余油量" unit="%" required value={form.fuelBefore} onChange={value => set('fuelBefore', value)} step="1" />
          <NumberField id="fuel-after" label="加油后剩余油量" unit="%（100 即加满）" required value={form.fuelAfter} onChange={value => set('fuelAfter', value)} step="1" />
        </div>
        {hybrid && <NumberField id="fuel-soc-at" label="加油时剩余电量" unit="%" required value={form.socAt} onChange={value => set('socAt', value)} step="1" />}
        <div className="form-grid fuel-record-grid">
          <div><span className="field-label">燃油标号</span><Select label="燃油标号" value={form.fuelGrade} onChange={value => set('fuelGrade', value)} options={[{ value: '', label: '请选择' }, ...fuelGrades.map(grade => ({ value: grade, label: grade }))]} /></div>
          <div><label className="field-label" htmlFor="fuel-station">加油站 <small>可复用</small></label><input id="fuel-station" className="form-input" placeholder="可选" value={form.station} maxLength={40} onChange={e => set('station', e.target.value)} /></div>
        </div>
      </> : <>
        <div className="fuel-triad">
          <NumberField id="charge-amount" label="充电金额" unit="元" required value={form.chargeAmount} onChange={value => setTriad('amount', value)} />
          <span className="fuel-triad-op">÷</span>
          <NumberField id="charge-kwh" label="充电电量" unit="度" required value={form.kwh} onChange={value => setTriad('quantity', value)} />
          <span className="fuel-triad-op">=</span>
          <NumberField id="charge-price" label="折合电价" unit="元/度" value={form.chargePrice} onChange={value => setTriad('price', value)} />
        </div>
        <div className="form-grid fuel-record-grid">
          <NumberField id="charge-soc-start" label="开始充电时" unit="% " required value={form.socStart} onChange={value => set('socStart', value)} step="1" />
          <NumberField id="charge-soc-end" label="结束充电时" unit="%（100 即充满）" required value={form.socEnd} onChange={value => set('socEnd', value)} step="1" />
        </div>
        {hybrid && <NumberField id="charge-fuel-at" label="充电时剩余油量" unit="%" required value={form.fuelAt} onChange={value => set('fuelAt', value)} step="1" />}
        <div><label className="field-label" htmlFor="charge-station">充电站 <small>可复用</small></label><input id="charge-station" className="form-input" placeholder="可选" value={form.station} maxLength={40} onChange={e => set('station', e.target.value)} /></div>
      </>}
      {stationSuggestions.length > 0 && <div className="tag-suggestions fuel-station-suggestions">{stationSuggestions.map(station => <button key={station} type="button" onClick={() => set('station', station)}>{station}</button>)}</div>}
      <div className="fuel-kind-row">
        <span className="field-label">上次记录了吗？<small>漏记的区间不参与能耗计算</small></span>
        <div className="fuel-kind-switch" role="group" aria-label="上次是否记录">
          <button type="button" aria-pressed={form.missedPrevious} onClick={() => set('missedPrevious', true)}>没记录</button>
          <button type="button" aria-pressed={!form.missedPrevious} onClick={() => set('missedPrevious', false)}>记录了</button>
        </div>
      </div>
      <label className="field-label" htmlFor="fuel-note">备注 <small>{form.note.length}/{FUEL_NOTE_LIMIT}</small></label>
      <textarea id="fuel-note" className="form-input" rows={3} placeholder="请编辑备注" value={form.note} maxLength={FUEL_NOTE_LIMIT} onChange={e => set('note', e.target.value)} onPaste={e => {
        const files = [...e.clipboardData.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
        if (files.length) { e.preventDefault(); attachImages(files); }
      }} />
      <div className="idea-edit-images">
        {images.map(image => <span key={image.id} className="idea-edit-thumb"><button type="button" title="查看图片" onClick={() => setPreview(image)}><img src={image.dataUrl} alt="记录图片" /></button><IconButton label="移除图片" onClick={() => setImages(images.filter(item => item.id !== image.id))}><X size={12} /></IconButton></span>)}
        {images.length < FUEL_IMAGE_LIMIT && <button type="button" className="idea-add-image" disabled={busy} onClick={() => fileRef.current?.click()}><ImageSquare size={16} />{busy ? '处理中…' : '拍照备忘'}</button>}
      </div>
      <input ref={fileRef} type="file" accept={IDEA_IMAGE_ACCEPT} multiple hidden onChange={e => { attachImages(e.target.files); e.target.value = ''; }} />
      {error && <p className="project-name-error">{error}</p>}
      <div className="modal-footer">
        {record ? <button type="button" className={`text-button ${confirmDelete ? 'red' : 'muted'}`} onClick={async () => { if (confirmDelete) { if (await onDelete(record.id)) onClose(); } else setConfirmDelete(true); }}><Trash size={14} />{confirmDelete ? '确认删除记录' : '删除记录'}</button> : <span className="muted small">仅记录到这辆车</span>}
        <div><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={busy}><Check size={14} />{record ? '保存修改' : '添加记录'}</button></div>
      </div>
    </form>
    {preview && <ImagePreview image={preview} onClose={() => setPreview(null)} />}
  </Modal>;
}