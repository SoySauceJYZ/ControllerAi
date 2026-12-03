import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { FUEL_STORAGE, completeTriad, derivePaid, loadFuelLocal, normalizeRecord, normalizeRecords, normalizeVehicle, normalizeVehicles, saveFuelLocal, solveTriad } from '../src/fuel-data.js';
import { formatNumber, intervalsFor, sortRecords, summarize } from '../src/fuel-economy.js';
import { FuelStore } from '../desktop/fuel-store.mjs';

const vehicle = (overrides = {}) => normalizeVehicle({ id: 'veh-1', name: '第一辆车', energy: 'fuel', ...overrides });
const close = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≈ ${expected}`);
const fuelRecord = (overrides = {}) => normalizeRecord({
  id: `rec-${Math.random().toString(36).slice(2, 8)}`, vehicleId: 'veh-1', kind: 'fuel',
  at: '2026-11-01T09:00:00.000Z', odometer: 1000, volume: 40, pricePerUnit: 7.5, amount: 300,
  fuelBefore: 10, fuelAfter: 100, ...overrides,
}, new Set(['veh-1']));
const chargeRecord = (overrides = {}) => normalizeRecord({
  id: `rec-${Math.random().toString(36).slice(2, 8)}`, vehicleId: 'veh-1', kind: 'charge',
  at: '2026-11-01T09:00:00.000Z', odometer: 1000, kwh: 30, chargePrice: 1.2, chargeAmount: 36,
  socStart: 20, socEnd: 100, ...overrides,
}, new Set(['veh-1']));

test('normalizeVehicle keeps valid shapes and rejects invalid ones', () => {
  assert.equal(normalizeVehicle(null), null);
  assert.equal(normalizeVehicle({ id: 'x', name: '  ' }), null);
  const v = vehicle({ energy: 'hybrid', tankCapacity: 50, batteryCapacity: 18, plate: ' 浙A12345 ' });
  assert.equal(v.energy, 'hybrid');
  assert.equal(v.tankCapacity, 50);
  assert.equal(v.plate, '浙A12345');
  assert.equal(vehicle({ energy: 'unknown' }).energy, 'fuel');
  assert.equal(vehicle({ tankCapacity: -5 }).tankCapacity, null);
  assert.equal(vehicle({ batteryCapacity: '18.5' }).batteryCapacity, 18.5);
  const fixed = vehicle({ createdAt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(normalizeVehicles([fixed, fixed, null]), [fixed]);
});

test('normalizeRecord validates identity, odometer, percentages and images', () => {
  assert.equal(normalizeRecord({ id: 'r', vehicleId: 'veh-1', kind: 'fuel', at: '2026-11-01T09:00:00Z', odometer: -1 }, new Set(['veh-1'])), null);
  assert.equal(normalizeRecord({ id: 'r', vehicleId: 'other', kind: 'fuel', at: '2026-11-01T09:00:00Z', odometer: 1 }, new Set(['veh-1'])), null);
  assert.equal(normalizeRecord({ id: 'r', vehicleId: 'veh-1', kind: 'diesel', at: '2026-11-01T09:00:00Z', odometer: 1 }, new Set(['veh-1'])), null);
  assert.equal(normalizeRecord({ id: 'r', vehicleId: 'veh-1', kind: 'fuel', at: 'not-a-date', odometer: 1 }, new Set(['veh-1'])), null);
  const r = fuelRecord({ fuelAfter: 150, socAt: '60', note: 'x'.repeat(1200), images: [{ id: 'i', dataUrl: 'data:image/png;base64,aGVsbG8=' }, { id: 'bad', dataUrl: 'javascript:alert(1)' }] });
  assert.equal(r.fuelAfter, null);
  assert.equal(r.socAt, 60);
  assert.equal(r.note.length, 1000);
  assert.equal(r.images.length, 1);
  assert.equal(r.missedPrevious, false);
  assert.equal(normalizeRecords([r, r], [vehicle()]).length, 1);
});

test('the pump triad derives the missing partner without rewriting known inputs', () => {
  assert.deepEqual(solveTriad('quantity', { price: 7.5, quantity: 40, amount: null }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(solveTriad('price', { price: 7.5, quantity: null, amount: 300 }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(solveTriad('amount', { price: null, quantity: 40, amount: 300 }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(solveTriad('amount', { price: 7.5, quantity: null, amount: 300 }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(solveTriad('price', { price: 0, quantity: null, amount: 300 }), { price: 0, quantity: null, amount: 300 });
});

test('completeTriad fills only the single missing value at prefill time', () => {
  assert.deepEqual(completeTriad({ price: null, quantity: 16.65, amount: 19.14 }), { price: 1.15, quantity: 16.65, amount: 19.14 });
  assert.deepEqual(completeTriad({ price: 7.5, quantity: null, amount: 300 }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(completeTriad({ price: 7.5, quantity: 40, amount: null }), { price: 7.5, quantity: 40, amount: 300 });
  assert.deepEqual(completeTriad({ price: null, quantity: null, amount: 300 }), { price: null, quantity: null, amount: 300 });
  assert.deepEqual(completeTriad({ price: 1.15, quantity: 16.65, amount: 19.14 }), { price: 1.15, quantity: 16.65, amount: 19.14 });
  assert.deepEqual(completeTriad({ price: null, quantity: 0, amount: 19.14 }), { price: null, quantity: 0, amount: 19.14 });
});

test('paid fields follow the pump amount and quantity', () => {
  assert.deepEqual(derivePaid('paidAmount', { paidPrice: null, discount: null, paidAmount: 280 }, 300, 40), { paidPrice: 7, discount: 20, paidAmount: 280 });
  assert.deepEqual(derivePaid('discount', { paidPrice: null, discount: 20, paidAmount: null }, 300, 40), { paidPrice: 7, discount: 20, paidAmount: 280 });
  assert.deepEqual(derivePaid('paidPrice', { paidPrice: 7, discount: null, paidAmount: null }, 300, 40), { paidPrice: 7, discount: 20, paidAmount: 280 });
});

test('fuel consumption only comes from consecutive full-tank anchors', () => {
  const v = vehicle();
  const a = fuelRecord({ odometer: 1000, fuelAfter: 100, volume: 40, amount: 300, at: '2026-11-01T09:00:00Z' });
  const b = fuelRecord({ odometer: 1500, fuelAfter: 100, volume: 35, amount: 262.5, at: '2026-11-10T09:00:00Z' });
  const intervals = intervalsFor(v, [b, a]);
  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].distance, 500);
  assert.equal(intervals[0].liters, 35);
  close(intervals[0].l100km, 7);
  assert.equal(intervals[0].cost, 262.5);
  // A partial refuel inside the stretch adds its volume.
  const mid = fuelRecord({ odometer: 1250, fuelAfter: 60, volume: 10, amount: 75, at: '2026-11-05T09:00:00Z' });
  assert.equal(intervalsFor(v, [a, mid, b])[0].liters, 45);
  // Non-full anchors produce nothing.
  assert.equal(intervalsFor(v, [a, fuelRecord({ odometer: 1500, fuelAfter: 80 })]).length, 0);
});

test('missed records, unknown volumes and zero distance keep intervals unknown', () => {
  const v = vehicle();
  const a = fuelRecord({ odometer: 1000, fuelAfter: 100 });
  const b = fuelRecord({ odometer: 1500, fuelAfter: 100, at: '2026-11-10T09:00:00Z' });
  assert.equal(intervalsFor(v, [a, fuelRecord({ odometer: 1250, fuelAfter: 60, missedPrevious: true, at: '2026-11-05T09:00:00Z' }), b]).length, 0);
  assert.equal(intervalsFor(v, [a, fuelRecord({ odometer: 1250, fuelAfter: 60, volume: null, at: '2026-11-05T09:00:00Z' }), b]).length, 0);
  assert.equal(intervalsFor(v, [a, fuelRecord({ odometer: 1000, fuelAfter: 100, at: '2026-11-10T09:00:00Z' })]).length, 0);
  // The missed flag on the closing anchor itself also invalidates its interval.
  assert.equal(intervalsFor(v, [a, fuelRecord({ odometer: 1500, fuelAfter: 100, missedPrevious: true, at: '2026-11-10T09:00:00Z' })]).length, 0);
});

test('ev consumption uses consecutive full-charge anchors', () => {
  const v = vehicle({ energy: 'ev' });
  const a = chargeRecord({ odometer: 1000, socEnd: 100, kwh: 30, chargeAmount: 36 });
  const b = chargeRecord({ odometer: 1200, socEnd: 100, kwh: 28, chargeAmount: 33.6, at: '2026-11-08T09:00:00Z' });
  const intervals = intervalsFor(v, [a, b]);
  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].kwh, 28);
  close(intervals[0].kwh100km, 14);
  assert.equal(intervals[0].liters, null);
  assert.equal(intervalsFor(v, [a, chargeRecord({ odometer: 1200, socEnd: 90, at: '2026-11-08T09:00:00Z' })]).length, 0);
});

test('hybrid energy balance needs capacities and honest percentages', () => {
  const v = vehicle({ energy: 'hybrid', tankCapacity: 50, batteryCapacity: 20 });
  // Refuel at 1000: tank 100%, battery 50%. Charge at 1100: tank 80%, battery 100%, added 10 kWh.
  const a = fuelRecord({ odometer: 1000, fuelAfter: 100, socAt: 50, volume: 40, amount: 300 });
  const b = chargeRecord({ odometer: 1100, fuelAt: 80, socStart: 20, socEnd: 100, kwh: 10, chargeAmount: 12, at: '2026-11-05T09:00:00Z' });
  const intervals = intervalsFor(v, [a, b]);
  assert.equal(intervals.length, 1);
  // fuel used = (100-80)% × 50 = 10 L; kwh used = (50-100)% × 20 + 10 = 0.
  assert.equal(intervals[0].liters, 10);
  assert.equal(intervals[0].kwh, 0);
  assert.equal(intervals[0].l100km, 10);
  assert.equal(intervals[0].kwh100km, 0);
  // Without capacities no energy figure is fabricated.
  assert.equal(intervalsFor(vehicle({ energy: 'hybrid' }), [a, b]).length, 0);
  // Missing cross-energy percentage keeps the segment unknown.
  assert.equal(intervalsFor(v, [fuelRecord({ odometer: 1000, fuelAfter: 100, socAt: null }), b]).length, 0);
  // Impossible negative consumption is rejected.
  const bad = chargeRecord({ odometer: 1100, fuelAt: 100, socEnd: 100, kwh: 0.0001, chargeAmount: 0, at: '2026-11-05T09:00:00Z' });
  const negative = intervalsFor(v, [fuelRecord({ odometer: 1000, fuelAfter: 20, socAt: 20, volume: 1, amount: 7.5 }), bad]);
  assert.equal(negative.length, 0);
});

test('hybrid segments merge across consecutive valid pairs and split on gaps', () => {
  const v = vehicle({ energy: 'hybrid', tankCapacity: 50, batteryCapacity: 20 });
  const a = fuelRecord({ odometer: 1000, fuelAfter: 100, socAt: 100, volume: 40, amount: 300 });
  const b = chargeRecord({ odometer: 1100, fuelAt: 90, socEnd: 100, kwh: 12, chargeAmount: 14.4, at: '2026-11-05T09:00:00Z' });
  const c = fuelRecord({ odometer: 1200, fuelAfter: 100, socAt: 60, volume: 6, amount: 45, at: '2026-11-09T09:00:00Z' });
  const merged = intervalsFor(v, [a, b, c]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].distance, 200);
  // a→b: fuel (100-90)%×50=5, kwh (100-100)%×20+12=12; b→c: fuel (90-100)%×50+6=1, kwh (100-60)%×20=8.
  assert.equal(merged[0].liters, 6);
  assert.equal(merged[0].kwh, 20);
  const missed = fuelRecord({ odometer: 1150, fuelAfter: 95, socAt: 80, volume: 5, amount: 37.5, missedPrevious: true, at: '2026-11-07T09:00:00Z' });
  const split = intervalsFor(v, [a, b, missed, c]);
  assert.equal(split.length, 2);
  assert.equal(split[0].toId, b.id);
  assert.equal(split[1].fromId, missed.id);
});

test('summarize totals, weighted averages and honest unknowns', () => {
  const v = vehicle();
  const a = fuelRecord({ odometer: 1000, fuelAfter: 100, volume: 40, amount: 300 });
  const b = fuelRecord({ odometer: 1500, fuelAfter: 100, volume: 35, amount: 262.5, at: '2026-11-10T09:00:00Z' });
  const c = fuelRecord({ odometer: 2100, fuelAfter: 100, volume: 48, amount: 360, at: '2026-11-20T09:00:00Z' });
  const s = summarize(v, [c, a, b]);
  assert.equal(s.totalDistance, 1100);
  assert.equal(s.totalLiters, 123);
  assert.equal(s.totalCost, 922.5);
  close(s.avgL100km, (35 + 48) / 1100 * 100);
  close(s.costPerKm, 922.5 / 1100);
  assert.equal(s.lastRecord.id, c.id);
  close(s.economyByRecord.get(b.id).l100km, 7);
  const unknownCost = summarize(v, [a, fuelRecord({ odometer: 1500, fuelAfter: 100, amount: null, paidAmount: null, at: '2026-11-10T09:00:00Z' })]);
  assert.equal(unknownCost.totalCost, null);
  assert.equal(unknownCost.costPerKm, null);
  assert.equal(summarize(v, []).avgL100km, null);
  assert.equal(formatNumber(null), '—');
});

test('sortRecords orders by odometer then time', () => {
  const a = fuelRecord({ odometer: 2000, at: '2026-11-01T09:00:00Z' });
  const b = fuelRecord({ odometer: 1000, at: '2026-11-05T09:00:00Z' });
  const c = fuelRecord({ odometer: 1000, at: '2026-11-02T09:00:00Z' });
  assert.deepEqual(sortRecords([a, b, c]).map(r => r.id), [c.id, b.id, a.id]);
});

test('web preview fallback round-trips through localStorage', () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const v = vehicle();
  const r = fuelRecord();
  saveFuelLocal([v], [r], storage);
  assert.deepEqual(loadFuelLocal(storage), { vehicles: [v], records: [r] });
  assert.ok(store.has(FUEL_STORAGE.vehicles));
  assert.deepEqual(loadFuelLocal({ getItem: () => 'broken json', setItem: () => {}, removeItem: () => {} }), { vehicles: [], records: [] });
});

test('FuelStore persists to a real SQLite file with cascade delete and clear', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'orbit-fuel-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'fuel.sqlite');
  const store = new FuelStore(file);
  try {
    const v = vehicle();
    const r = fuelRecord();
    store.saveVehicle(v);
    store.saveRecord(r);
    assert.deepEqual(store.list(), { vehicles: [v], records: [r] });
    const updated = { ...v, name: '改名' };
    store.saveVehicle(updated);
    assert.equal(store.list().vehicles[0].name, '改名');
    store.deleteVehicle(v.id);
    assert.deepEqual(store.list(), { vehicles: [], records: [] });
    store.saveVehicle(v);
    store.saveRecord(r);
    store.deleteRecord(r.id);
    assert.equal(store.list().records.length, 0);
    store.saveRecord(r);
    store.clear();
    assert.deepEqual(store.list(), { vehicles: [], records: [] });
    assert.throws(() => store.saveRecord({ ...r, odometer: -5 }), /里程无效/);
    assert.throws(() => store.saveVehicle({ id: 'x'.repeat(100), name: 'bad' }), /标识无效/);
    assert.throws(() => store.saveRecord({ ...r, note: 'x'.repeat(2 * 1024 * 1024) }), /过大/);
  } finally { store.close(); }
  // Reopening the same file keeps committed records.
  const reopened = new FuelStore(file);
  try {
    reopened.saveVehicle(vehicle());
    reopened.saveRecord(fuelRecord());
  } finally { reopened.close(); }
  const third = new FuelStore(file);
  try { assert.equal(third.list().records.length, 1); }
  finally { third.close(); }
});