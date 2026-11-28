export function canonicalMonitorPath(value) {
  let path = String(value ?? '').trim().replace(/\\/g, '/');
  if (/^(?:\/\/\?\/|\/\?\?\/)UNC\//i.test(path)) path = `//${path.slice(8)}`;
  else if (/^(?:\/\/\?\/|\/\?\?\/)[a-z]:\//i.test(path)) path = path.slice(4);
  return path;
}

export function formatMonitorPath(value) {
  const path = canonicalMonitorPath(value);
  if (/^[a-z]:\//i.test(path)) return `${path[0].toUpperCase()}${path.slice(1)}`.replace(/\//g, '\\');
  if (path.startsWith('//')) return path.replace(/\//g, '\\');
  return String(value ?? '').trim();
}

export function explorerPath(value) {
  if (typeof value !== 'string' || value.length > 32767 || /[\x00-\x1f]/.test(value)) return '';
  const path = formatMonitorPath(value);
  const drive = /^[A-Z]:\\/i.test(path);
  if (!drive && !/^\\\\[^\\.][^\\]*\\[^\\]+(?:\\|$)/.test(path)) return '';
  const body = path.slice(drive ? 3 : 2);
  if (/[<>:"|?*]/.test(body)) return '';
  const segments = body.split('\\');
  if ((!drive && /^(pipe|mailslot)$/i.test(segments[1])) || segments.some(part => /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[ .]|$)/i.test(part))) return '';
  return path;
}
