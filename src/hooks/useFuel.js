import { useCallback, useEffect, useState } from 'react';
import { FUEL_STORAGE, clearFuelLocal, loadFuelLocal, normalizeRecord, normalizeRecords, normalizeVehicle, normalizeVehicles, saveFuelLocal } from '../fuel-data.js';

const bridge = () => typeof window !== 'undefined' && window.orbitFuel ? window.orbitFuel : null;

export function useFuel(onNotify) {
  const [vehicles, setVehicles] = useState([]);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedVehicle, setSelectedVehicleState] = useState(() => {
    try { return localStorage.getItem(FUEL_STORAGE.selectedVehicle) || null; } catch { return null; }
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const api = bridge();
      let data;
      if (api) {
        const result = await api.list().catch(() => ({ ok: false, message: '无法读取油耗数据' }));
        if (!result.ok) { if (!cancelled) { onNotify(result.message); setLoading(false); } return; }
        data = { vehicles: normalizeVehicles(result.vehicles), records: [] };
        data.records = normalizeRecords(result.records, data.vehicles);
      } else data = loadFuelLocal();
      if (cancelled) return;
      setVehicles(data.vehicles);
      setRecords(data.records);
      setSelectedVehicleState(current => data.vehicles.some(vehicle => vehicle.id === current) ? current : data.vehicles[0]?.id || null);
      setLoading(false);
    };
    load();
    return () => { cancelled = true; };
  }, []);

  const setSelectedVehicle = useCallback(id => {
    setSelectedVehicleState(id);
    try { if (id) localStorage.setItem(FUEL_STORAGE.selectedVehicle, id); else localStorage.removeItem(FUEL_STORAGE.selectedVehicle); } catch { /* Optional preference. */ }
  }, []);

  const persistWeb = useCallback((nextVehicles, nextRecords) => {
    try { saveFuelLocal(nextVehicles, nextRecords); return true; }
    catch { onNotify('本地存储不可用，油耗记录未保存'); return false; }
  }, [onNotify]);

  const saveVehicle = useCallback(async value => {
    const vehicle = normalizeVehicle(value);
    if (!vehicle) { onNotify('车辆信息不完整'); return false; }
    const api = bridge();
    if (api) {
      const result = await api.saveVehicle(vehicle).catch(() => ({ ok: false, message: '车辆保存失败' }));
      if (!result.ok) { onNotify(result.message); return false; }
    }
    const next = vehicles.some(item => item.id === vehicle.id)
      ? vehicles.map(item => item.id === vehicle.id ? vehicle : item)
      : [...vehicles, vehicle];
    if (!api && !persistWeb(next, records)) return false;
    setVehicles(next);
    if (!selectedVehicle) setSelectedVehicle(vehicle.id);
    return true;
  }, [vehicles, records, selectedVehicle, persistWeb, onNotify, setSelectedVehicle]);

  const deleteVehicle = useCallback(async id => {
    const api = bridge();
    if (api) {
      const result = await api.deleteVehicle(id).catch(() => ({ ok: false, message: '车辆删除失败' }));
      if (!result.ok) { onNotify(result.message); return false; }
    }
    const nextVehicles = vehicles.filter(vehicle => vehicle.id !== id);
    const nextRecords = records.filter(record => record.vehicleId !== id);
    if (!api && !persistWeb(nextVehicles, nextRecords)) return false;
    setVehicles(nextVehicles);
    setRecords(nextRecords);
    if (selectedVehicle === id) setSelectedVehicle(nextVehicles[0]?.id || null);
    return true;
  }, [vehicles, records, selectedVehicle, persistWeb, onNotify, setSelectedVehicle]);

  const saveRecord = useCallback(async value => {
    const record = normalizeRecord(value, new Set(vehicles.map(vehicle => vehicle.id)));
    if (!record) { onNotify('记录信息不完整'); return false; }
    const api = bridge();
    if (api) {
      const result = await api.saveRecord(record).catch(() => ({ ok: false, message: '记录保存失败' }));
      if (!result.ok) { onNotify(result.message); return false; }
    }
    const next = records.some(item => item.id === record.id)
      ? records.map(item => item.id === record.id ? record : item)
      : [...records, record];
    if (!api && !persistWeb(vehicles, next)) return false;
    setRecords(next);
    return true;
  }, [vehicles, records, persistWeb, onNotify]);

  const deleteRecord = useCallback(async id => {
    const api = bridge();
    if (api) {
      const result = await api.deleteRecord(id).catch(() => ({ ok: false, message: '记录删除失败' }));
      if (!result.ok) { onNotify(result.message); return false; }
    }
    const next = records.filter(record => record.id !== id);
    if (!api && !persistWeb(vehicles, next)) return false;
    setRecords(next);
    return true;
  }, [vehicles, records, persistWeb, onNotify]);

  const clearAll = useCallback(async () => {
    const api = bridge();
    if (api) {
      const result = await api.clear().catch(() => ({ ok: false, message: '清空失败' }));
      if (!result.ok) { onNotify(result.message); return false; }
    } else {
      try { clearFuelLocal(); } catch { onNotify('清空失败，暂时无法写入本地数据'); return false; }
    }
    setVehicles([]);
    setRecords([]);
    setSelectedVehicle(null);
    return true;
  }, [onNotify, setSelectedVehicle]);

  return { vehicles, records, loading, selectedVehicle, setSelectedVehicle, saveVehicle, deleteVehicle, saveRecord, deleteRecord, clearAll };
}