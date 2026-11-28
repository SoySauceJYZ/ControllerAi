export const MONITOR_TIME_ZONE = 'Asia/Singapore';
const formatter = new Intl.DateTimeFormat('en', { timeZone: MONITOR_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

export function monitorDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
