import { formatNumber } from '../fuel-economy.js';

function TrendChart({ title, unit, points, color }) {
  if (points.length < 2) {
    return <div className="fuel-chart-card"><span className="field-label">{title}</span><p className="fuel-chart-empty">至少两段完整{title.includes('电耗') ? '充满' : '加满'}区间后展示趋势，缺数据的区间不估算。</p></div>;
  }
  const width = 600, height = 168, padX = 34, padTop = 16, padBottom = 26;
  const values = points.map(point => point.value);
  let min = Math.min(...values), max = Math.max(...values);
  if (max - min < 0.5) { min -= 0.5; max += 0.5; }
  const times = points.map(point => point.t);
  const tMin = Math.min(...times), tMax = Math.max(...times);
  const x = index => tMax === tMin ? padX + index / (points.length - 1) * (width - padX * 2) : padX + (times[index] - tMin) / (tMax - tMin) * (width - padX * 2);
  const y = value => padTop + (max - value) / (max - min) * (height - padTop - padBottom);
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const dateLabel = t => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', month: 'numeric', day: 'numeric' }).format(new Date(t));
  return <div className="fuel-chart-card">
    <span className="field-label">{title} <small>{unit}</small></span>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}趋势图`} className="fuel-chart">
      <line x1={padX} y1={height - padBottom} x2={width - padX} y2={height - padBottom} stroke="var(--line)" />
      <text x={padX - 6} y={y(max) + 3} textAnchor="end" className="fuel-chart-tick">{formatNumber(max, 1)}</text>
      <text x={padX - 6} y={y(min) + 3} textAnchor="end" className="fuel-chart-tick">{formatNumber(min, 1)}</text>
      <text x={padX} y={height - 8} className="fuel-chart-tick">{dateLabel(tMin)}</text>
      <text x={width - padX} y={height - 8} textAnchor="end" className="fuel-chart-tick">{dateLabel(tMax)}</text>
      <path d={path} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point, index) => <circle key={point.id} cx={x(index)} cy={y(point.value)} r="3" fill={color}>
        <title>{`${dateLabel(point.t)} · ${formatNumber(point.value)} ${unit} · ${formatNumber(point.distance, 0)} km`}</title>
      </circle>)}
    </svg>
  </div>;
}

export function FuelStats({ summary, vehicle }) {
  const fuelPoints = summary.intervals.filter(interval => interval.l100km !== null)
    .map(interval => ({ id: interval.toId, t: Date.parse(interval.at), value: interval.l100km, distance: interval.distance }));
  const evPoints = summary.intervals.filter(interval => interval.kwh100km !== null)
    .map(interval => ({ id: interval.toId, t: Date.parse(interval.at), value: interval.kwh100km, distance: interval.distance }));
  const showFuel = vehicle.energy !== 'ev';
  const showEv = vehicle.energy !== 'fuel';
  return <div className={`fuel-charts ${showFuel && showEv ? 'dual' : ''}`}>
    {showFuel && <TrendChart title="油耗趋势" unit="L/100km" points={fuelPoints} color="var(--green)" />}
    {showEv && <TrendChart title="电耗趋势" unit="kWh/100km" points={evPoints} color="var(--amber)" />}
  </div>;
}