import { Worker } from 'node:worker_threads';
import { EventEmitter } from 'node:events';
import { defaultRoots } from './collector.mjs';
import { monitorAgents } from './agents.mjs';
import { hasTranscriptSource, validTranscriptCursor } from './transcript.mjs';

export class MonitorService extends EventEmitter {
  constructor({ workerFile = new URL('./worker.mjs', import.meta.url), roots = defaultRoots() } = {}) {
    super(); this.requests = new Map(); this.transcriptRequests = new Map(); this.sequence = 0;
    this.snapshot = { revision: 0, loading: true, readAt: null, sources: monitorAgents.filter(agent => roots[agent.id] || agent.id === 'kimi' && roots.kimiWork).map(agent => ({ ...agent, root: roots[agent.id] || roots.kimiWork, status: 'reading', conversations: 0, errors: [] })), sessions: [] };
    this.worker = new Worker(workerFile, { workerData: { roots } });
    this.worker.on('message', message => {
      if (message.type === 'transcript') {
        const request = this.transcriptRequests.get(message.id);
        if (request) {
          clearTimeout(request.timer);
          this.transcriptRequests.delete(message.id);
          request.resolve(message.result);
        }
        return;
      }
      if (message.type === 'progress') { if (this.snapshot.loading) { this.snapshot = { ...this.snapshot, progress: message.progress }; this.emit('snapshot', this.snapshot); } return; }
      if (message.type === 'snapshot') { this.snapshot = message.snapshot; this.emit('snapshot', this.snapshot); }
      if (message.type === 'failure') this.fail(message.message);
      for (const id of message.requestIds || []) { const request = this.requests.get(id); if (request) { clearTimeout(request.timer); request.resolve(this.snapshot); this.requests.delete(id); } }
    });
    this.worker.on('error', error => this.fail(error.message));
    this.worker.on('exit', () => { if (!this.disposed) this.fail('监控采集进程已退出'); });
  }
  fail(message) {
    this.snapshot = { ...this.snapshot, loading: false, error: message, sources: this.snapshot.sources.map(source => ({ ...source, status: 'error', errors: [message] })), sessions: this.snapshot.sessions.map(row => ['running', 'active', 'waiting'].includes(row.status) ? { ...row, status: 'unknown', statusReason: '数据源读取中断，无法确认当前状态' } : row) };
    this.emit('snapshot', this.snapshot);
    for (const request of this.requests.values()) { clearTimeout(request.timer); request.resolve(this.snapshot); }
    this.requests.clear();
  }
  getSnapshot() { return this.snapshot; }
  getConversation(id) { return typeof id === 'string' && id.length <= 200 ? this.snapshot.sessions.find(session => session.id === id) || null : null; }
  readTranscript(id, cursor = null) {
    const session = this.getConversation(id);
    if (this.disposed || this.worker.threadId < 0 || !hasTranscriptSource(session) || !validTranscriptCursor(cursor)) {
      return Promise.resolve({ status: 'unavailable' });
    }
    if (this.transcriptRequests.size >= 4) return Promise.resolve({ status: 'error' });
    const requestId = ++this.sequence;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.transcriptRequests.delete(requestId);
        resolve({ status: 'error' });
      }, 30000);
      timer.unref();
      this.transcriptRequests.set(requestId, { resolve, timer });
      this.worker.postMessage({ type: 'transcript', id: requestId, cursor, session: { agent: session.agent, sourcePath: session.sourcePath } });
    });
  }
  refresh() {
    if (this.disposed || this.worker.threadId < 0) return Promise.resolve(this.snapshot);
    if (this.refreshPromise) return this.refreshPromise;
    const id = ++this.sequence;
    this.refreshPromise = new Promise(resolve => {
      const timer = setTimeout(() => { this.requests.delete(id); resolve(this.snapshot); }, 60000);
      timer.unref(); this.requests.set(id, { resolve, timer }); this.worker.postMessage({ type: 'refresh', id });
    }).finally(() => { this.refreshPromise = null; });
    return this.refreshPromise;
  }
  async dispose() {
    this.disposed = true;
    for (const request of this.requests.values()) { clearTimeout(request.timer); request.resolve(this.snapshot); }
    this.requests.clear();
    for (const request of this.transcriptRequests.values()) { clearTimeout(request.timer); request.resolve({ status: 'unavailable' }); }
    this.transcriptRequests.clear();
    await this.worker.terminate(); this.removeAllListeners();
  }
}
