import path from 'node:path';

export const APP_URL = 'orbit://app/';
export const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

export function isAppOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'orbit:' && url.hostname === 'app' && !url.port && !url.username && !url.password;
  } catch { return false; }
}

export function isAppPage(value) {
  if (!isAppOrigin(value)) return false;
  return ['/', '/index.html'].includes(new URL(value).pathname);
}

export function resolveAssetPath(value, root) {
  if (!isAppOrigin(value)) throw new Error('Unknown application origin');
  const pathname = decodeURIComponent(new URL(value).pathname);
  if (/[\\\0:]/.test(pathname)) throw new Error('Invalid asset path');
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (relative.split('/').some(segment => segment === '..' || segment === '.')) throw new Error('Invalid asset path');
  const file = path.resolve(root, relative);
  const withinRoot = path.relative(path.resolve(root), file);
  if (withinRoot === '..' || withinRoot.startsWith(`..${path.sep}`) || path.isAbsolute(withinRoot)) throw new Error('Asset outside application root');
  return file;
}

export function restoreWindowState(saved, workAreas) {
  const primary = workAreas[0];
  const valid = Boolean(saved && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(saved[key])) && saved.width > 0 && saved.height > 0);
  const visibleArea = valid && workAreas.find(area =>
    Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x) >= 64 &&
    Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y) >= 64);
  const area = visibleArea || primary;
  const width = Math.round(Math.max(Math.min(820, area.width), Math.min(valid ? saved.width : 1440, area.width)));
  const height = Math.round(Math.max(Math.min(600, area.height), Math.min(valid ? saved.height : 900, area.height)));
  const x = visibleArea ? Math.max(area.x, Math.min(saved.x, area.x + area.width - width)) : area.x + (area.width - width) / 2;
  const y = visibleArea ? Math.max(area.y, Math.min(saved.y, area.y + area.height - height)) : area.y + (area.height - height) / 2;
  return { x: Math.round(x), y: Math.round(y), width, height, maximized: valid && saved.maximized === true };
}
