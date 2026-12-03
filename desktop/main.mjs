import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session, shell } from 'electron';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_URL, CONTENT_SECURITY_POLICY, isAppOrigin, isAppPage, resolveAssetPath, restoreWindowState } from './policy.mjs';
import { safeWebUrl } from './web-link.mjs';
import { MonitorService } from './monitor/service.mjs';
import { FuelStore } from './fuel-store.mjs';
import { agentEndpoint, agentModelsEndpoint, isValidImageDataUrl, parseModelList, sanitizeChatMessages } from '../src/fuel-agent.js';
import { runFuelAgent } from './fuel-agent-runner.bundle.mjs';
import { openMonitorLocation } from './explorer.mjs';
import { openClientConversation } from './monitor/conversation-link.mjs';

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));
const assetRoot = path.resolve(desktopRoot, '../dist/client');
app.setName('ControllerAi');
// Keep the original profile path across the rename so existing records load.
// QA can use an isolated profile without touching the user's desktop records.
const profilePath = process.env.ORBIT_USER_DATA_DIR ? path.resolve(process.env.ORBIT_USER_DATA_DIR) : path.join(app.getPath('appData'), 'Orbit');
mkdirSync(profilePath, { recursive: true });
app.setPath('userData', profilePath);
app.setAppUserModelId('com.orbit.todo-with-agent');
protocol.registerSchemesAsPrivileged([{ scheme: 'orbit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2' };
let mainWindow;
let monitorService;
let fuelStore;

async function createWindow() {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  let saved = null;
  try { saved = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* First launch or an invalid window preference. */ }
  const primary = screen.getPrimaryDisplay();
  const areas = [primary.workArea, ...screen.getAllDisplays().filter(display => display.id !== primary.id).map(display => display.workArea)];
  const bounds = restoreWindowState(saved, areas);
  mainWindow = new BrowserWindow({
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    minWidth: Math.min(820, primary.workArea.width), minHeight: Math.min(600, primary.workArea.height),
    title: 'ControllerAi', backgroundColor: '#ffffff',
    icon: path.join(desktopRoot, 'assets/controllerai.ico'), show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(desktopRoot, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, safeDialogs: true },
  });
  const window = mainWindow;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const eventName of ['will-navigate', 'will-redirect']) window.webContents.on(eventName, (event, url) => { if (!isAppPage(url)) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.once('ready-to-show', () => { if (bounds.maximized) window.maximize(); window.show(); });
  window.on('close', () => {
    try {
      const state = { ...window.getNormalBounds(), maximized: window.isMaximized() };
      mkdirSync(path.dirname(stateFile), { recursive: true });
      writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
      renameSync(`${stateFile}.tmp`, stateFile);
      window.webContents.session.flushStorageData();
    } catch (error) { console.error('Unable to save window preferences:', error.message); }
  });
  window.on('closed', () => { if (mainWindow === window) mainWindow = null; });
  await window.loadURL(APP_URL);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    protocol.handle('orbit', async request => {
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
      try {
        const file = resolveAssetPath(request.url, assetRoot);
        const type = mimeTypes[path.extname(file).toLowerCase()];
        if (!type) return new Response('Not found', { status: 404 });
        const data = await readFile(file);
        return new Response(request.method === 'HEAD' ? null : data, { headers: { 'Content-Type': type, 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' } });
      } catch (error) { return new Response('Not found', { status: error.code === 'ENOENT' ? 404 : 403 }); }
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin) => permission === 'clipboard-sanitized-write' && isAppOrigin(origin) && isAppPage(contents?.getURL()));
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(permission === 'clipboard-sanitized-write' && isAppOrigin(details.requestingUrl) && isAppPage(contents?.getURL())));
    monitorService = new MonitorService({ workerFile: app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'desktop', 'monitor', 'worker.mjs') : path.join(desktopRoot, 'monitor', 'worker.mjs') });
    const assertSender = event => { if (event.sender !== mainWindow?.webContents || !isAppPage(event.senderFrame?.url)) throw new Error('Untrusted monitor request'); };
    ipcMain.handle('orbit-monitor:snapshot', event => { assertSender(event); return monitorService.getSnapshot(); });
    ipcMain.handle('orbit-monitor:refresh', event => { assertSender(event); return monitorService.refresh(); });
    ipcMain.handle('orbit-monitor:conversation', (event, id) => { assertSender(event); return monitorService.getConversation(id); });
    ipcMain.handle('orbit-monitor:transcript', (event, id, cursor) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return { status: 'unavailable' };
      return monitorService.readTranscript(id, cursor);
    });
    ipcMain.handle('orbit-monitor:open-web-link', async (event, value) => {
      assertSender(event);
      const url = safeWebUrl(value);
      if (event.senderFrame !== event.sender.mainFrame || !url) return false;
      try { await shell.openExternal(url); return true; }
      catch { return false; }
    });
    ipcMain.handle('orbit-monitor:open-conversation', (event, id, targetId) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return 'unavailable';
      return openClientConversation(monitorService.getConversation(id), app, shell, targetId);
    });
    ipcMain.handle('orbit-monitor:open-location', (event, value, kind) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame || process.platform !== 'win32') return 'unavailable';
      return openMonitorLocation(monitorService.getSnapshot(), value, kind, shell);
    });
    monitorService.on('snapshot', snapshot => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('orbit-monitor:update', snapshot); });
    fuelStore = new FuelStore(path.join(app.getPath('userData'), 'fuel.sqlite'));
    const fuelResult = (event, action) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return { ok: false, message: '请求来源无效' };
      try { return { ok: true, ...action() }; }
      catch (error) { return { ok: false, message: error.message || '油耗数据写入失败' }; }
    };
    ipcMain.handle('orbit-fuel:list', event => fuelResult(event, () => fuelStore.list()));
    ipcMain.handle('orbit-fuel:save-vehicle', (event, vehicle) => fuelResult(event, () => { fuelStore.saveVehicle(vehicle); return {}; }));
    ipcMain.handle('orbit-fuel:delete-vehicle', (event, id) => fuelResult(event, () => { fuelStore.deleteVehicle(id); return {}; }));
    ipcMain.handle('orbit-fuel:save-record', (event, record) => fuelResult(event, () => { fuelStore.saveRecord(record); return {}; }));
    ipcMain.handle('orbit-fuel:delete-record', (event, id) => fuelResult(event, () => { fuelStore.deleteRecord(id); return {}; }));
    ipcMain.handle('orbit-fuel:clear', event => fuelResult(event, () => { fuelStore.clear(); return {}; }));
    // The fuel assistant calls the user's own OpenAI-compatible endpoint from the
    // main process (no CORS). The key is supplied per request and never persisted.
    ipcMain.handle('orbit-fuel:agent-chat', async (event, payload) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return { ok: false, message: '请求来源无效' };
      const { baseUrl, apiKey, model, messages } = payload || {};
      const url = agentEndpoint(baseUrl);
      if (!url) return { ok: false, message: 'API 地址无效：仅支持 http/https' };
      if (typeof apiKey !== 'string' || !apiKey.trim() || typeof model !== 'string' || !model.trim()) return { ok: false, message: '请先在设置中配置 API Key 和模型' };
      if (!Array.isArray(messages) || !messages.length || messages.length > 40) return { ok: false, message: '消息无效' };
      const safeMessages = sanitizeChatMessages(messages);
      if (!safeMessages) return { ok: false, message: '消息无效：图片仅支持本地 PNG/JPG/WebP' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
          body: JSON.stringify({ model: model.trim(), messages: safeMessages, temperature: 0.1, stream: false }),
          signal: controller.signal,
        });
        if (!response.ok) return { ok: false, message: `API 返回 ${response.status}，请检查地址、Key 和模型名` };
        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content) return { ok: false, message: 'API 未返回文本内容' };
        return { ok: true, content };
      } catch (error) {
        return { ok: false, message: error?.name === 'AbortError' ? 'API 请求超时（90 秒）' : 'API 请求失败，请检查网络与地址' };
      } finally { clearTimeout(timer); }
    });
    ipcMain.handle('orbit-fuel:agent-models', async (event, payload) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return { ok: false, message: '请求来源无效' };
      const { baseUrl, apiKey } = payload || {};
      const url = agentModelsEndpoint(baseUrl);
      if (!url) return { ok: false, message: 'API 地址无效：仅支持 http/https' };
      if (typeof apiKey !== 'string' || !apiKey.trim()) return { ok: false, message: '请先填写 API Key' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey.trim()}` }, signal: controller.signal });
        if (!response.ok) return { ok: false, message: `模型列表返回 ${response.status}，可手动填写模型名` };
        const models = parseModelList(await response.json());
        if (!models.length) return { ok: false, message: '接口未返回模型列表，可手动填写模型名' };
        return { ok: true, models };
      } catch (error) {
        return { ok: false, message: error?.name === 'AbortError' ? '模型列表请求超时' : '模型列表请求失败，可手动填写模型名' };
      } finally { clearTimeout(timer); }
    });
    // The fuel assistant runs a pi agent loop (inspect_image / query_records /
    // submit_drafts) in the main process. Progress is streamed to the panel;
    // drafts still require user confirmation before reaching SQLite.
    ipcMain.handle('orbit-fuel:agent-run', async (event, payload) => {
      assertSender(event);
      if (event.senderFrame !== event.sender.mainFrame) return { ok: false, message: '请求来源无效' };
      const { baseUrl, apiKey, model, vehicle, lastOdometer, now, history, text, images, runId } = payload || {};
      if (!agentEndpoint(baseUrl)) return { ok: false, message: 'API 地址无效：仅支持 http/https' };
      if (typeof apiKey !== 'string' || !apiKey.trim() || typeof model !== 'string' || !model.trim()) return { ok: false, message: '请先在设置中配置 API Key 和模型' };
      if (!vehicle || typeof vehicle.id !== 'string' || !['fuel', 'ev', 'hybrid'].includes(vehicle.energy)) return { ok: false, message: '车辆信息无效' };
      if (typeof text !== 'string' || !text.trim()) return { ok: false, message: '请输入内容' };
      if (!Array.isArray(images) || images.length > 4 || images.some(image => !isValidImageDataUrl(image?.dataUrl))) return { ok: false, message: '图片无效：仅支持本地 PNG/JPG/WebP' };
      const safeHistory = (Array.isArray(history) ? history : []).slice(-8).map(item => ({
        role: item?.role === 'assistant' ? 'assistant' : 'user',
        content: String(item?.content ?? '').slice(0, 4000),
        images: (Array.isArray(item?.images) ? item.images : []).filter(image => isValidImageDataUrl(image?.dataUrl)).slice(0, 4),
      }));
      const onProgress = step => { if (!event.sender.isDestroyed()) event.sender.send('orbit-fuel:agent-progress', { runId, ...step }); };
      try {
        const { records } = fuelStore.list();
        return await runFuelAgent({
          baseUrl, apiKey: apiKey.trim(), model: model.trim(), vehicle,
          lastOdometer: typeof lastOdometer === 'number' ? lastOdometer : null,
          now: typeof now === 'string' ? now : new Date().toISOString(),
          history: safeHistory, text: text.slice(0, 4000), images, records, onProgress,
        });
      } catch (error) {
        return { ok: false, message: `智能体运行失败：${error?.message || '未知错误'}` };
      }
    });
    await createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  }).catch(error => { console.error(error); dialog.showErrorBox('ControllerAi 无法启动', `未能加载客户端资源。\n${error.message}`); app.quit(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { monitorService?.dispose().catch(() => {}); try { fuelStore?.close(); } catch { /* Already closed. */ } });
}
