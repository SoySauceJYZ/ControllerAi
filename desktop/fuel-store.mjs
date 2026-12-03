import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const MAX_VEHICLE_BYTES = 8 * 1024;
const MAX_RECORD_BYTES = 2 * 1024 * 1024;

// Personal fuel records live in the stable profile directory so upgrades and
// uninstalls keep them. The renderer normalizes shapes; this boundary only
// enforces identity and size limits before writing.
export class FuelStore {
  constructor(file) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 200;
      CREATE TABLE IF NOT EXISTS vehicles (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        at TEXT NOT NULL,
        odometer REAL NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS records_vehicle_odometer ON records (vehicle_id, odometer);
      PRAGMA user_version = 1;
    `);
  }

  assertEntity(value, maxBytes) {
    if (!value || typeof value.id !== 'string' || !value.id || value.id.length > 64) throw new Error('记录标识无效');
    const data = JSON.stringify(value);
    if (data.length > maxBytes) throw new Error('记录内容过大');
    return data;
  }

  list() {
    const vehicles = this.db.prepare('SELECT data FROM vehicles').all().map(row => JSON.parse(row.data));
    const records = this.db.prepare('SELECT data FROM records ORDER BY odometer, at').all().map(row => JSON.parse(row.data));
    return { vehicles, records };
  }

  saveVehicle(vehicle) {
    const data = this.assertEntity(vehicle, MAX_VEHICLE_BYTES);
    this.db.prepare('INSERT INTO vehicles (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(vehicle.id, data);
    return vehicle;
  }

  deleteVehicle(id) {
    if (typeof id !== 'string' || !id) throw new Error('记录标识无效');
    this.db.prepare('DELETE FROM records WHERE vehicle_id = ?').run(id);
    this.db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
  }

  saveRecord(record) {
    const data = this.assertEntity(record, MAX_RECORD_BYTES);
    if (typeof record.vehicleId !== 'string' || !record.vehicleId) throw new Error('缺少车辆标识');
    if (!['fuel', 'charge'].includes(record.kind)) throw new Error('充能类型无效');
    if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) throw new Error('日期时间无效');
    if (typeof record.odometer !== 'number' || !Number.isFinite(record.odometer) || record.odometer < 0) throw new Error('里程无效');
    this.db.prepare(`INSERT INTO records (id, vehicle_id, kind, at, odometer, data) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET vehicle_id = excluded.vehicle_id, kind = excluded.kind, at = excluded.at, odometer = excluded.odometer, data = excluded.data`)
      .run(record.id, record.vehicleId, record.kind, record.at, record.odometer, data);
    return record;
  }

  deleteRecord(id) {
    if (typeof id !== 'string' || !id) throw new Error('记录标识无效');
    this.db.prepare('DELETE FROM records WHERE id = ?').run(id);
  }

  clear() {
    this.db.exec('DELETE FROM records; DELETE FROM vehicles;');
  }

  close() { this.db.close(); }
}