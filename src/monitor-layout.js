export const MONITOR_WIDTH_STORAGE = 'orbit-monitor-width-v1';
export const MONITOR_VIEW_STORAGE = 'orbit-monitor-view-v1';

export function loadMonitorView(storage) {
  try { return (storage ?? localStorage).getItem(MONITOR_VIEW_STORAGE) === 'list' ? 'list' : 'grouped'; }
  catch { return 'grouped'; }
}

export function monitorWidthBounds(viewportWidth, sidebarWidth = 0) {
  const remaining = viewportWidth <= 950 ? viewportWidth - 48 : viewportWidth - sidebarWidth - 460;
  return { min: 300, max: Math.max(300, Math.min(640, remaining)) };
}

export function clampMonitorWidth(width, bounds) {
  return Math.max(bounds.min, Math.min(bounds.max, Math.round(width)));
}

export function loadMonitorWidth() {
  try {
    const saved = localStorage.getItem(MONITOR_WIDTH_STORAGE);
    const width = saved === null ? NaN : Number(saved);
    return Number.isFinite(width) && width >= 300 && width <= 640 ? width : null;
  } catch { return null; }
}
