// Read-only backend diagnostic. Prints counts/timings, never conversation text.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const root = fileURLToPath(new URL('..', import.meta.url));
const packaged = process.argv.includes('--packaged');
const entry = packaged ? path.join(root, 'release', version, 'win-unpacked', 'resources', 'app.asar.unpacked', 'desktop', 'monitor', 'service.mjs') : path.join(root, 'desktop', 'monitor', 'service.mjs');
const { MonitorService } = await import(pathToFileURL(entry));
const service = new MonitorService();
try {
  const start = performance.now();
  const first = await service.refresh();
  if (first.error || first.loading) throw new Error(first.error || 'Initial collection did not complete');
  const report = { electron: process.versions.electron || null, node: process.versions.node, packaged, initialSeconds: (performance.now() - start) / 1000, sources: first.sources.map(source => ({ client: source.name, status: source.status, conversations: source.conversations, localLogs: source.localConversations, malformed: source.malformed, oversized: source.oversized, errors: source.errors.length })), conversations: first.sessions.length, knownUsage: first.sessions.filter(row => row.totalTokens !== null).length };
  const today = first.sessions.filter(row => row.activeToday);
  report.today = { day: first.day, conversations: today.length, knownUsage: today.filter(row => row.todayUsage?.totalTokens !== null).length, recordedTokens: today.reduce((sum, row) => sum + (row.todayUsage?.totalTokens || 0), 0), dailyNotAboveLifetime: today.every(row => row.totalTokens === null || row.todayUsage?.totalTokens === null || row.todayUsage.totalTokens <= row.totalTokens) };
  report.antigravity = { conversations: first.sessions.filter(row => row.agent === 'antigravity').length, managedConversations: first.sessions.filter(row => row.agent === 'antigravity' && row.sourceClient === 't3').length, projects: new Set(first.sessions.filter(row => row.agent === 'antigravity').map(row => row.workspace).filter(Boolean)).size, todayConversations: today.filter(row => row.agent === 'antigravity').length, todayRecordedTokens: today.filter(row => row.agent === 'antigravity').reduce((sum, row) => sum + (row.todayUsage?.totalTokens || 0), 0) };
  const nextStart = performance.now();
  const next = await service.refresh();
  if (next.error) throw new Error(next.error);
  report.incrementalSeconds = (performance.now() - nextStart) / 1000;
  report.incrementalRevisionAdvanced = next.revision > first.revision;
  report.todoAccess = false;
  console.log(JSON.stringify(report, null, 2));
} finally { await service.dispose(); }
