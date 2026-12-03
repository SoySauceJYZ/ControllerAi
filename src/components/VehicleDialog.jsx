import { useState } from 'react';
import { Car, Check, GasPump, Lightning, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { energyTypes } from '../fuel-data.js';
import { IconButton, Modal } from './Ui';
import { Select } from './Select';

const energyIcon = (energy, size = 14) => energy === 'ev' ? <Lightning size={size} className="amber" /> : energy === 'hybrid' ? <><GasPump size={size} className="green" /><Lightning size={size - 2} className="amber" /></> : <GasPump size={size} className="green" />;

export function VehicleEnergyIcon({ energy, size }) { return <span className="vehicle-energy-icon">{energyIcon(energy, size)}</span>; }

const emptyForm = { name: '', energy: 'fuel', plate: '', tankCapacity: '', batteryCapacity: '' };

export function VehicleDialog({ vehicles, records, initialVehicleId = null, onSave, onDelete, onClose }) {
  const initial = vehicles.find(vehicle => vehicle.id === initialVehicleId) || null;
  const [editing, setEditing] = useState(initial ? initial.id : 'new');
  const [form, setForm] = useState(initial ? {
    name: initial.name, energy: initial.energy, plate: initial.plate,
    tankCapacity: initial.tankCapacity ?? '', batteryCapacity: initial.batteryCapacity ?? '',
  } : emptyForm);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const editingVehicle = editing === 'new' ? null : vehicles.find(vehicle => vehicle.id === editing);
  const recordCount = editingVehicle ? records.filter(record => record.vehicleId === editingVehicle.id).length : 0;
  const set = (key, value) => { setForm(current => ({ ...current, [key]: value })); setError(''); };
  const startEdit = vehicle => {
    setEditing(vehicle ? vehicle.id : 'new');
    setForm(vehicle ? { name: vehicle.name, energy: vehicle.energy, plate: vehicle.plate, tankCapacity: vehicle.tankCapacity ?? '', batteryCapacity: vehicle.batteryCapacity ?? '' } : emptyForm);
    setError(''); setConfirmDelete(false);
  };
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) { setError('请填写车辆名称'); return; }
    const number = value => value === '' || value === null ? null : Number(value);
    const tank = number(form.tankCapacity), battery = number(form.batteryCapacity);
    if (tank !== null && (!Number.isFinite(tank) || tank <= 0)) { setError('油箱容量需为正数'); return; }
    if (battery !== null && (!Number.isFinite(battery) || battery <= 0)) { setError('电池容量需为正数'); return; }
    if (form.energy === 'hybrid' && (tank === null || battery === null)) { setError('混动车需填写油箱和电池容量，否则只能统计费用'); return; }
    setBusy(true);
    const ok = await onSave({
      ...(editingVehicle || {}),
      id: editingVehicle?.id || `veh-${crypto.randomUUID().slice(0, 8)}`,
      name: form.name, energy: form.energy, plate: form.plate,
      tankCapacity: tank, batteryCapacity: battery,
    });
    setBusy(false);
    if (ok) onClose();
  };
  return <Modal title="车辆管理" eyebrow="每辆车独立记录油耗与电耗" onClose={onClose} className="vehicle-dialog">
    {vehicles.length > 0 && <div className="project-management-list vehicle-list">
      {vehicles.map(vehicle => <div key={vehicle.id} className={`project-management-row ${editing === vehicle.id ? 'is-editing' : ''}`}>
        <button type="button" className="project-management-main" onClick={() => startEdit(vehicle)}>
          {energyIcon(vehicle.energy, 16)}
          <span><strong>{vehicle.name}{vehicle.plate && <small>{vehicle.plate}</small>}</strong>
            <span>{energyTypes[vehicle.energy].label} · {records.filter(record => record.vehicleId === vehicle.id).length} 条记录{vehicle.energy === 'hybrid' && vehicle.tankCapacity !== null ? ` · ${vehicle.tankCapacity}L / ${vehicle.batteryCapacity}kWh` : ''}</span></span>
        </button>
        <IconButton label={`编辑车辆：${vehicle.name}`} onClick={() => startEdit(vehicle)}><PencilSimple size={13} /></IconButton>
      </div>)}
    </div>}
    <form onSubmit={submit} className="vehicle-form">
      <div className="project-form-heading"><strong>{editingVehicle ? `编辑「${editingVehicle.name}」` : '添加车辆'}</strong>{editingVehicle && <button type="button" className="text-button muted" onClick={() => startEdit(null)}><Plus size={12} />新建车辆</button>}</div>
      <label className="field-label" htmlFor="vehicle-name">车辆名称 <span>*</span></label>
      <input id="vehicle-name" className="form-input" placeholder="例如：第一辆车" value={form.name} maxLength={40} onChange={e => set('name', e.target.value)} required />
      <div className="form-grid vehicle-grid">
        <div><span className="field-label">能源类型</span><Select label="能源类型" value={form.energy} onChange={value => set('energy', value)} options={Object.entries(energyTypes).map(([value, item]) => ({ value, label: item.label, icon: energyIcon(value, 13) }))} /></div>
        <div><label className="field-label" htmlFor="vehicle-plate">车牌 <small>可选</small></label><input id="vehicle-plate" className="form-input" placeholder="可选" value={form.plate} maxLength={20} onChange={e => set('plate', e.target.value)} /></div>
      </div>
      <div className="form-grid vehicle-grid">
        <div><label className="field-label" htmlFor="vehicle-tank">油箱容量（L）{form.energy === 'hybrid' && <span>*</span>}</label><input id="vehicle-tank" className="form-input" type="number" min="0" step="0.1" placeholder={form.energy === 'ev' ? '不适用' : '例如 50'} value={form.tankCapacity} disabled={form.energy === 'ev'} onChange={e => set('tankCapacity', e.target.value)} /></div>
        <div><label className="field-label" htmlFor="vehicle-battery">电池容量（kWh）{form.energy === 'hybrid' && <span>*</span>}</label><input id="vehicle-battery" className="form-input" type="number" min="0" step="0.1" placeholder={form.energy === 'fuel' ? '不适用' : '例如 18'} value={form.batteryCapacity} disabled={form.energy === 'fuel'} onChange={e => set('batteryCapacity', e.target.value)} /></div>
      </div>
      {form.energy === 'hybrid' && <p className="project-management-note">混动车按油量与电量变化折算能耗，需要油箱和电池容量；油耗与电耗分别统计。</p>}
      {error && <p className="project-name-error">{error}</p>}
      {confirmDelete && editingVehicle && <div className="delete-project-confirm">
        <p>删除「{editingVehicle.name}」将同时删除其 {recordCount} 条加油/充电记录，且无法恢复。</p>
        <div><button type="button" className="button secondary" onClick={() => setConfirmDelete(false)}>取消</button><button type="button" className="button secondary red" onClick={async () => { if (await onDelete(editingVehicle.id)) onClose(); }}>确认删除</button></div>
      </div>}
      <div className="modal-footer">
        {editingVehicle ? <button type="button" className={`text-button ${confirmDelete ? 'red' : 'muted'}`} onClick={() => setConfirmDelete(true)}><Trash size={14} />删除车辆</button> : <span className="muted small"><Car size={13} /> 车辆之间记录互相独立</span>}
        <div><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={busy || !form.name.trim()}><Check size={14} />{editingVehicle ? '保存修改' : '添加车辆'}</button></div>
      </div>
    </form>
  </Modal>;
}