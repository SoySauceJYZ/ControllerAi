import { useMemo, useState } from 'react';
import { Car, GasPump, Lightning, NotePencil, Plus, WarningCircle } from '@phosphor-icons/react';
import { energyTypes } from '../fuel-data.js';
import { formatNumber, summarize } from '../fuel-economy.js';
import { EmptyState, IconButton } from './Ui';
import { FuelStats } from './FuelStats';
import { FuelRecordDialog } from './FuelRecordDialog';
import { VehicleDialog, VehicleEnergyIcon } from './VehicleDialog';
import { ImagePreview } from './IdeasPanel';

const recordDate = value => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));

function StatCard({ label, value, unit, digits = 2 }) {
  return <div className="fuel-stat"><span>{label}</span><strong>{formatNumber(value, digits)}<small>{unit}</small></strong></div>;
}

export function FuelPanel({ fuel, onNotify }) {
  const { vehicles, records, loading, selectedVehicle, setSelectedVehicle, saveVehicle, deleteVehicle, saveRecord, deleteRecord } = fuel;
  const vehicle = vehicles.find(item => item.id === selectedVehicle) || null;
  const [recordEditor, setRecordEditor] = useState(null);
  const [vehicleManager, setVehicleManager] = useState(null);
  const [preview, setPreview] = useState(null);
  const vehicleRecords = useMemo(() => records.filter(record => record.vehicleId === vehicle?.id), [records, vehicle]);
  const summary = useMemo(() => vehicle ? summarize(vehicle, vehicleRecords) : null, [vehicle, vehicleRecords]);
  const rows = useMemo(() => summary ? [...summary.records].reverse() : [], [summary]);

  return <section className="fuel-panel" aria-label="油耗记录">
    <header className="todo-heading">
      <div className="todo-heading-labels"><h2>油耗</h2>{vehicle && <span className="unfinished-count">{vehicleRecords.length} 条记录</span>}</div>
      <div className="fuel-heading-actions">
        <button type="button" className="button secondary" onClick={() => setVehicleManager('manage')}><Car size={14} />管理车辆</button>
        <button type="button" className="button primary" disabled={!vehicle} onClick={() => setRecordEditor('new')}><Plus size={14} />记一笔</button>
      </div>
    </header>
    {vehicles.length > 0 && <div className="project-bar">
      <div className="project-tabs" role="tablist" aria-label="车辆选择">
        {vehicles.map(item => <button key={item.id} role="tab" aria-selected={selectedVehicle === item.id} className={selectedVehicle === item.id ? 'active' : ''} onClick={() => setSelectedVehicle(item.id)}>
          <VehicleEnergyIcon energy={item.energy} size={12} /><span className="project-tab-name">{item.name}</span><span>{records.filter(record => record.vehicleId === item.id).length}</span>
        </button>)}
      </div>
      <IconButton label="添加车辆" onClick={() => setVehicleManager('new')}><Plus size={15} /></IconButton>
    </div>}
    {loading ? <p className="muted small">正在读取油耗数据…</p> : vehicle && summary ? <>
      <div className="fuel-summary">
        {vehicle.energy !== 'ev' && <StatCard label="平均油耗" value={summary.avgL100km} unit="L/100km" />}
        {vehicle.energy !== 'fuel' && <StatCard label="平均电耗" value={summary.avgKwh100km} unit="kWh/100km" />}
        <StatCard label="每公里费用" value={summary.costPerKm} unit="元/km" digits={2} />
        <StatCard label="累计费用" value={summary.totalCost} unit="元" digits={0} />
        {vehicle.energy !== 'ev' && <StatCard label="累计加油" value={summary.totalLiters} unit="L" digits={1} />}
        {vehicle.energy !== 'fuel' && <StatCard label="累计充电" value={summary.totalKwh} unit="kWh" digits={1} />}
        <StatCard label="总里程" value={summary.totalDistance || null} unit="km" digits={0} />
      </div>
      <FuelStats summary={summary} vehicle={vehicle} />
      <div className="fuel-records">
        {rows.length ? rows.map(record => {
          const interval = summary.economyByRecord.get(record.id);
          const cost = record.kind === 'charge' ? record.chargeAmount : record.paidAmount ?? record.amount;
          return <article className="fuel-record" key={record.id}>
            <button type="button" className="fuel-record-main" onClick={() => setRecordEditor(record)} aria-label={`编辑记录：${recordDate(record.at)}`}>
              <span className={`fuel-record-kind ${record.kind}`}>{record.kind === 'charge' ? <Lightning size={14} className="amber" /> : <GasPump size={14} className="green" />}{record.kind === 'charge' ? '充电' : '加油'}</span>
              <span className="fuel-record-copy">
                <strong>{recordDate(record.at)} · {formatNumber(record.odometer, 0)} km</strong>
                <span>
                  {record.kind === 'charge' ? `${formatNumber(record.kwh, 2)} 度` : `${formatNumber(record.volume, 2)} L`}
                  {' · '}{cost === null ? '费用未知' : `${formatNumber(cost)} 元`}
                  {record.kind === 'fuel' && record.fuelGrade && ` · ${record.fuelGrade}`}
                  {record.station && ` · ${record.station}`}
                  {record.missedPrevious && <span className="fuel-missed-flag" title="上次有漏记，此区间不参与能耗计算"><WarningCircle size={11} />漏记</span>}
                  {record.note && <span className="fuel-note-flag" title={record.note}><NotePencil size={11} />备注</span>}
                </span>
              </span>
              {interval && <span className="fuel-record-economy">
                {interval.l100km !== null && <strong className="green">{formatNumber(interval.l100km, 2)}<small>L/100km</small></strong>}
                {interval.kwh100km !== null && <strong className="amber">{formatNumber(interval.kwh100km, 2)}<small>kWh/100km</small></strong>}
              </span>}
            </button>
            {record.images?.length > 0 && <div className="idea-thumbs fuel-record-thumbs">{record.images.map(image => <button key={image.id} type="button" className="idea-thumb" title="查看图片" onClick={() => setPreview(image)}><img src={image.dataUrl} alt="" loading="lazy" decoding="async" /></button>)}</div>}
          </article>;
        }) : <EmptyState icon={GasPump} title="还没有补能记录" description="点击「记一笔」记录加油或充电；加满/充满后即可计算能耗。" />}
      </div>
    </> : <EmptyState icon={Car} title="还没有车辆" description="添加第一辆车，开始记录加油与充电。支持燃油、纯电和混动。" />}
    {recordEditor && vehicle && <FuelRecordDialog vehicle={vehicle} record={recordEditor === 'new' ? null : recordEditor} records={records}
      onSave={async record => { const ok = await saveRecord(record); if (ok) onNotify(recordEditor === 'new' ? '记录已保存' : '记录已更新'); return ok; }}
      onDelete={async id => { const ok = await deleteRecord(id); if (ok) onNotify('记录已删除'); return ok; }}
      onClose={() => setRecordEditor(null)} onNotify={onNotify} />}
    {vehicleManager && <VehicleDialog vehicles={vehicles} records={records} initialVehicleId={vehicleManager === 'manage' ? null : vehicleManager}
      onSave={async value => { const ok = await saveVehicle(value); if (ok) { onNotify('车辆已保存'); setSelectedVehicle(value.id); } return ok; }}
      onDelete={async id => { const ok = await deleteVehicle(id); if (ok) onNotify('车辆及其记录已删除'); return ok; }}
      onClose={() => setVehicleManager(null)} />}
    {preview && <ImagePreview image={preview} onClose={() => setPreview(null)} />}
  </section>;
}