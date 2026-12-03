import { recordCost } from './fuel-data.js';

// Odometer is the distance truth; ties fall back to the recorded time.
export function sortRecords(records) {
  return [...records].sort((a, b) => a.odometer - b.odometer || Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
}

const ratio = (used, distance) => used !== null && distance > 0 ? used / distance * 100 : null;

// Full-tank method: only the stretch between two consecutive "filled to 100%"
// refuels yields a consumption figure. A missed record inside the stretch, an
// unknown volume, or a non-positive distance keeps the stretch unknown.
function anchorIntervals(records, kind, anchorField, quantityField) {
  const anchors = records.filter(record => record.kind === kind && record[anchorField] === 100);
  const intervals = [];
  for (let i = 1; i < anchors.length; i += 1) {
    const from = anchors[i - 1], to = anchors[i];
    const distance = to.odometer - from.odometer;
    const stretch = records.filter(record => record.odometer > from.odometer && record.odometer <= to.odometer);
    let used = 0, cost = 0, costKnown = true, valid = distance > 0;
    for (const record of stretch) {
      if (record.kind !== kind) continue;
      if (record.missedPrevious || record[quantityField] === null) { valid = false; break; }
      used += record[quantityField];
      const c = recordCost(record);
      if (c === null) costKnown = false; else cost += c;
    }
    if (!valid) continue;
    intervals.push({
      fromId: from.id, toId: to.id, at: to.at, distance,
      liters: quantityField === 'volume' ? used : null,
      kwh: quantityField === 'kwh' ? used : null,
      cost: costKnown ? cost : null,
    });
  }
  return intervals;
}

// Hybrid energy balance between consecutive records:
// used = (level_before - level_after) × capacity + energy added at the later record.
// Requires both capacities and honest percentage readings on both records.
function hybridIntervals(records, tank, battery) {
  const level = record => record.kind === 'fuel'
    ? { fuel: record.fuelAfter, soc: record.socAt }
    : { fuel: record.fuelAt, soc: record.socEnd };
  const segments = [];
  for (let i = 1; i < records.length; i += 1) {
    const from = records[i - 1], to = records[i];
    const a = level(from), b = level(to);
    const distance = to.odometer - from.odometer;
    const addedFuel = to.kind === 'fuel' ? to.volume : 0;
    const addedKwh = to.kind === 'charge' ? to.kwh : 0;
    const valid = distance > 0 && !to.missedPrevious
      && a.fuel !== null && a.soc !== null && b.fuel !== null && b.soc !== null
      && addedFuel !== null && addedKwh !== null;
    if (!valid) { segments.push(null); continue; }
    const fuelUsed = (a.fuel - b.fuel) / 100 * tank + addedFuel;
    const kwhUsed = (a.soc - b.soc) / 100 * battery + addedKwh;
    if (fuelUsed < -1e-9 || kwhUsed < -1e-9) { segments.push(null); continue; }
    segments.push({ from, to, distance, fuelUsed: Math.max(0, fuelUsed), kwhUsed: Math.max(0, kwhUsed), cost: recordCost(to) });
  }
  const intervals = [];
  let current = null;
  const flush = () => { if (current) intervals.push(current); current = null; };
  for (const segment of segments) {
    if (!segment) { flush(); continue; }
    if (!current) current = { fromId: segment.from.id, toId: segment.to.id, at: segment.to.at, distance: 0, liters: 0, kwh: 0, cost: 0 };
    current.toId = segment.to.id;
    current.at = segment.to.at;
    current.distance += segment.distance;
    current.liters += segment.fuelUsed;
    current.kwh += segment.kwhUsed;
    if (segment.cost === null || current.cost === null) current.cost = null; else current.cost += segment.cost;
  }
  flush();
  return intervals;
}

export function intervalsFor(vehicle, records) {
  const sorted = sortRecords(records);
  let intervals;
  if (vehicle.energy === 'ev') intervals = anchorIntervals(sorted, 'charge', 'socEnd', 'kwh');
  else if (vehicle.energy === 'hybrid') {
    intervals = vehicle.tankCapacity !== null && vehicle.batteryCapacity !== null
      ? hybridIntervals(sorted, vehicle.tankCapacity, vehicle.batteryCapacity)
      : [];
  } else intervals = anchorIntervals(sorted, 'fuel', 'fuelAfter', 'volume');
  return intervals.map(interval => ({
    ...interval,
    l100km: ratio(interval.liters, interval.distance),
    kwh100km: ratio(interval.kwh, interval.distance),
  }));
}

export function summarize(vehicle, records) {
  const sorted = sortRecords(records);
  const intervals = intervalsFor(vehicle, sorted);
  let totalLiters = 0, totalKwh = 0, totalCost = 0, costComplete = sorted.length > 0;
  for (const record of sorted) {
    if (record.volume !== null) totalLiters += record.volume;
    if (record.kwh !== null) totalKwh += record.kwh;
    const cost = recordCost(record);
    if (cost === null) costComplete = false; else totalCost += cost;
  }
  const totalDistance = sorted.length > 1 ? sorted[sorted.length - 1].odometer - sorted[0].odometer : 0;
  const sum = (list, field) => list.reduce((acc, item) => acc + (item[field] ?? 0), 0);
  const fuelIntervals = intervals.filter(interval => interval.liters !== null);
  const evIntervals = intervals.filter(interval => interval.kwh !== null);
  const fuelDistance = sum(fuelIntervals, 'distance');
  const evDistance = sum(evIntervals, 'distance');
  return {
    records: sorted,
    intervals,
    economyByRecord: new Map(intervals.map(interval => [interval.toId, interval])),
    totalDistance,
    totalLiters: sorted.some(record => record.volume !== null) ? totalLiters : null,
    totalKwh: sorted.some(record => record.kwh !== null) ? totalKwh : null,
    totalCost: costComplete ? totalCost : null,
    avgL100km: fuelDistance > 0 ? sum(fuelIntervals, 'liters') / fuelDistance * 100 : null,
    avgKwh100km: evDistance > 0 ? sum(evIntervals, 'kwh') / evDistance * 100 : null,
    costPerKm: costComplete && totalDistance > 0 ? totalCost / totalDistance : null,
    lastRecord: sorted[sorted.length - 1] || null,
  };
}

export const formatNumber = (value, digits = 2) => value === null || value === undefined || !Number.isFinite(value)
  ? '—'
  : value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: digits });