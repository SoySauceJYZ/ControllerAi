import { parentPort, workerData } from 'node:worker_threads';
import { MonitorCollector } from './collector.mjs';
import { readTranscriptPage } from './transcript.mjs';

const collector = new MonitorCollector({ roots: workerData.roots, onProgress: progress => parentPort.postMessage({ type: 'progress', progress }) });
let scanning = false, queued = false;
const pending = new Set();
async function scan() {
  if (scanning) { queued = true; return; }
  scanning = true;
  try {
    const snapshot = await collector.scan();
    parentPort.postMessage({ type: 'snapshot', snapshot, requestIds: [...pending] }); pending.clear();
  } catch (error) { parentPort.postMessage({ type: 'failure', message: error.message, requestIds: [...pending] }); pending.clear(); }
  finally { scanning = false; if (queued) { queued = false; scan(); } }
}
parentPort.on('message', async message => {
  if (message.type === 'refresh') { pending.add(message.id); scan(); }
  if (message.type === 'transcript') {
    let result;
    try { result = await readTranscriptPage(message.session, workerData.roots, message.cursor); }
    catch { result = { status: 'error' }; }
    parentPort.postMessage({ type: 'transcript', id: message.id, result });
  }
});
setInterval(scan, 3000).unref();
scan();
