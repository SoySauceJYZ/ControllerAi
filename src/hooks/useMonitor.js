import { useEffect, useState } from 'react';

const emptySnapshot = { revision: -1, loading: false, readAt: null, sources: [], sessions: [] };
export function useMonitor() {
  const bridge = window.orbitMonitor;
  const [snapshot, setSnapshot] = useState(() => ({ ...emptySnapshot, loading: Boolean(bridge) }));
  const [refreshing, setRefreshing] = useState(false);
  const accept = value => {
    if (!value || !Array.isArray(value.sessions) || !Array.isArray(value.sources)) return;
    setSnapshot(current => value.revision >= current.revision ? value : current);
  };
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const unsubscribe = bridge.subscribe(value => { if (active) accept(value); });
    bridge.getSnapshot().then(value => { if (active) accept(value); }).catch(() => { if (active) setSnapshot({ ...emptySnapshot, error: '无法连接桌面监控服务' }); });
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  const refresh = async () => {
    if (!bridge) return null;
    setRefreshing(true);
    try { const value = await bridge.refresh(); accept(value); return value; }
    catch { setSnapshot(current => ({ ...current, error: '刷新失败，请重新打开客户端' })); return null; }
    finally { setRefreshing(false); }
  };
  return { ...snapshot, desktop: Boolean(bridge), refreshing, refresh };
}
