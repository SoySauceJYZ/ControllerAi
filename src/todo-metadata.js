export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 24;

export function normalizeDeadline(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(0); date.setUTCFullYear(year, month - 1, day); date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : null;
}

export function normalizeTags(value) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，;；\n]/) : [];
  const seen = new Set(), result = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const tag = item.normalize('NFC').replace(/^\s*#+/, '').trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH);
    const key = tag.toLocaleLowerCase();
    if (tag && !seen.has(key)) { seen.add(key); result.push(tag); }
    if (result.length === MAX_TAGS) break;
  }
  return result;
}

const todayFormatter = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit' });
export function todayKey(value = Date.now()) {
  const parts = Object.fromEntries(todayFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function utcDate(value) {
  const [year, month, day] = value.split('-').map(Number), date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); date.setUTCHours(0, 0, 0, 0); return date;
}
function dateKey(date) { return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`; }
export function shiftDay(value, amount) { const date = utcDate(value); date.setUTCDate(date.getUTCDate() + amount); return dateKey(date); }
export function shiftMonth(value, amount) {
  const date = utcDate(value), day = date.getUTCDate(); date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + amount);
  const last = new Date(date); last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
  date.setUTCDate(Math.min(day, last.getUTCDate())); return dateKey(date);
}
export function monthDays(value) {
  const first = `${value.slice(0, 7)}-01`, weekday = (utcDate(first).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => shiftDay(first, index - weekday));
}
export function deadlineInfo(value, { done = false, today = todayKey() } = {}) {
  const date = normalizeDeadline(value);
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number), label = `${String(year) === today.slice(0, 4) ? '' : `${year}/`}${month}/${day}`;
  return { date, label: !done && date === today ? '今天截止' : !done && date < today ? `${label} 已逾期` : `${label} 截止`, tone: done ? 'muted' : date < today ? 'red' : date === today ? 'amber' : 'muted' };
}
