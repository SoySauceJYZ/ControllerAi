import { normalizeIdeaImages } from './idea-images.js';

// Fuel records live in SQLite on the desktop; the web preview falls back to localStorage.
export const FUEL_STORAGE = {
  vehicles: 'orbit-fuel-vehicles-v1',
  records: 'orbit-fuel-records-v1',
  selectedVehicle: 'orbit-fuel-selected-vehicle-v1',
};

export const energyTypes = {
  fuel: { label: '燃油', unit: 'L/100km' },
  ev: { label: '纯电', unit: 'kWh/100km' },
  hybrid: { label: '混动', unit: 'L + kWh/100km' },
};

export const fuelGrades = ['92', '95', '98', '0号柴油', '其他'];
export const FUEL_NOTE_LIMIT = 1000;
export const FUEL_IMAGE_LIMIT = 4;

const numberOrNull = (value, max = Number.MAX_SAFE_INTEGER) => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const percentOrNull = value => numberOrNull(value, 100);
const textOrEmpty = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export function normalizeVehicle(value) {
  if (!value || typeof value.id !== 'string' || !value.id || typeof value.name !== 'string' || !value.name.trim()) return null;
  const energy = Object.hasOwn(energyTypes, value.energy) ? value.energy : 'fuel';
  const vehicle = {
    id: value.id.slice(0, 64),
    name: value.name.trim().slice(0, 40),
    energy,
    plate: textOrEmpty(value.plate, 20),
    tankCapacity: numberOrNull(value.tankCapacity, 2000),
    batteryCapacity: numberOrNull(value.batteryCapacity, 2000),
    createdAt: typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)) ? value.createdAt : new Date().toISOString(),
  };
  return vehicle;
}

export function normalizeVehicles(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const vehicles = [];
  for (const item of value) {
    const vehicle = normalizeVehicle(item);
    if (!vehicle || seen.has(vehicle.id)) continue;
    seen.add(vehicle.id);
    vehicles.push(vehicle);
  }
  return vehicles;
}

function recordFields(value) {
  const kind = value.kind === 'charge' ? 'charge' : value.kind === 'fuel' ? 'fuel' : null;
  if (!kind) return null;
  const fields = {
    kind,
    volume: numberOrNull(value.volume, 100_000),
    pricePerUnit: numberOrNull(value.pricePerUnit, 100_000),
    amount: numberOrNull(value.amount, 100_000_000),
    paidPrice: numberOrNull(value.paidPrice, 100_000),
    discount: numberOrNull(value.discount, 100_000_000),
    paidAmount: numberOrNull(value.paidAmount, 100_000_000),
    fuelBefore: percentOrNull(value.fuelBefore),
    fuelAfter: percentOrNull(value.fuelAfter),
    socAt: percentOrNull(value.socAt),
    kwh: numberOrNull(value.kwh, 100_000),
    chargePrice: numberOrNull(value.chargePrice, 100_000),
    chargeAmount: numberOrNull(value.chargeAmount, 100_000_000),
    socStart: percentOrNull(value.socStart),
    socEnd: percentOrNull(value.socEnd),
    fuelAt: percentOrNull(value.fuelAt),
    fuelGrade: textOrEmpty(value.fuelGrade, 20),
    station: textOrEmpty(value.station, 40),
    missedPrevious: value.missedPrevious === true,
    note: typeof value.note === 'string' ? value.note.slice(0, FUEL_NOTE_LIMIT) : '',
  };
  const images = normalizeIdeaImages(value.images);
  if (images.length) fields.images = images;
  return fields;
}

export function normalizeRecord(value, vehicleIds) {
  if (!value || typeof value.id !== 'string' || !value.id) return null;
  if (typeof value.vehicleId !== 'string' || (vehicleIds && !vehicleIds.has(value.vehicleId))) return null;
  const fields = recordFields(value);
  if (!fields) return null;
  const odometer = numberOrNull(value.odometer, 10_000_000);
  if (odometer === null) return null;
  if (typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at))) return null;
  return { id: value.id.slice(0, 64), vehicleId: value.vehicleId, at: value.at, odometer, ...fields };
}

// Agent drafts may still miss odometer/time; the confirmation dialog enforces
// completeness before anything reaches storage.
export function normalizeDraftRecord(value, vehicleId) {
  if (!value || typeof vehicleId !== 'string' || !vehicleId) return null;
  const fields = recordFields(value);
  if (!fields) return null;
  const at = typeof value.at === 'string' && Number.isFinite(Date.parse(value.at)) ? value.at : null;
  return { vehicleId, at, odometer: numberOrNull(value.odometer, 10_000_000), ...fields };
}

export function normalizeRecords(value, vehicles) {
  if (!Array.isArray(value)) return [];
  const ids = new Set(vehicles.map(vehicle => vehicle.id));
  const seen = new Set();
  const records = [];
  for (const item of value) {
    const record = normalizeRecord(item, ids);
    if (!record || seen.has(record.id)) continue;
    seen.add(record.id);
    records.push(record);
  }
  return records;
}

export function loadFuelLocal(storage = localStorage) {
  try {
    const vehicles = normalizeVehicles(JSON.parse(storage.getItem(FUEL_STORAGE.vehicles)));
    return { vehicles, records: normalizeRecords(JSON.parse(storage.getItem(FUEL_STORAGE.records)), vehicles) };
  } catch { return { vehicles: [], records: [] }; }
}

export function saveFuelLocal(vehicles, records, storage = localStorage) {
  storage.setItem(FUEL_STORAGE.vehicles, JSON.stringify(vehicles));
  storage.setItem(FUEL_STORAGE.records, JSON.stringify(records));
}

export function clearFuelLocal(storage = localStorage) {
  storage.removeItem(FUEL_STORAGE.vehicles);
  storage.removeItem(FUEL_STORAGE.records);
  storage.removeItem(FUEL_STORAGE.selectedVehicle);
}

// The pump triad keeps price × quantity = amount; editing one field derives a
// missing partner from the other two. Known values are never silently rewritten
// except the field opposite the one being edited.
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

export function solveTriad(changed, triad) {
  const next = { ...triad };
  const [a, b, c] = ['price', 'quantity', 'amount'];
  const known = key => typeof next[key] === 'number' && Number.isFinite(next[key]);
  if (changed === a) {
    if (known(b) && next[b] > 0) next[c] = round(next[a] * next[b]);
    else if (known(c) && next[a] > 0) next[b] = round(next[c] / next[a]);
  } else if (changed === b) {
    if (known(a) && next[a] > 0) next[c] = round(next[a] * next[b]);
    else if (known(c) && next[b] > 0) next[a] = round(next[c] / next[b], 3);
  } else if (changed === c) {
    if (known(b) && next[b] > 0) next[a] = round(next[c] / next[b], 3);
    else if (known(a) && next[a] > 0) next[b] = round(next[c] / next[a]);
  }
  return next;
}

// Prefill helper: when exactly two triad values are known, derive the missing
// third (e.g. 折合电价 = 金额 ÷ 电量). Known values are never rewritten.
export function completeTriad(triad) {
  const next = { ...triad };
  const known = key => typeof next[key] === 'number' && Number.isFinite(next[key]);
  const missing = ['price', 'quantity', 'amount'].filter(key => !known(key));
  if (missing.length !== 1) return next;
  const [gap] = missing;
  if (gap === 'price' && known('quantity') && next.quantity > 0 && known('amount')) next.price = round(next.amount / next.quantity, 3);
  else if (gap === 'quantity' && known('price') && next.price > 0 && known('amount')) next.quantity = round(next.amount / next.price);
  else if (gap === 'amount' && known('price') && known('quantity')) next.amount = round(next.price * next.quantity);
  return next;
}

// Paid fields follow the pump amount: paid = pump - discount, paidPrice = paid / quantity.
export function derivePaid(changed, paid, amount, quantity) {
  const next = { ...paid };
  const known = key => typeof next[key] === 'number' && Number.isFinite(next[key]);
  const hasAmount = typeof amount === 'number' && Number.isFinite(amount);
  const hasQuantity = typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0;
  if (changed === 'paidAmount' && known('paidAmount')) {
    if (hasAmount) next.discount = round(Math.max(0, amount - next.paidAmount));
    if (hasQuantity) next.paidPrice = round(next.paidAmount / quantity, 3);
  } else if (changed === 'discount' && known('discount') && hasAmount) {
    next.paidAmount = round(Math.max(0, amount - next.discount));
    if (hasQuantity) next.paidPrice = round(next.paidAmount / quantity, 3);
  } else if (changed === 'paidPrice' && known('paidPrice') && hasQuantity) {
    next.paidAmount = round(next.paidPrice * quantity);
    if (hasAmount) next.discount = round(Math.max(0, amount - next.paidAmount));
  }
  return next;
}

export const recordCost = record => record.kind === 'charge'
  ? record.chargeAmount
  : record.paidAmount ?? record.amount;