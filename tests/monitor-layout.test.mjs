import test from 'node:test';
import assert from 'node:assert/strict';
import { clampMonitorWidth, loadMonitorView, monitorWidthBounds, MONITOR_VIEW_STORAGE } from '../src/monitor-layout.js';

test('docked resizing keeps at least 460 pixels for Todo at desktop breakpoints', () => {
  for (const [viewport, sidebar] of [[951, 164], [1024, 164], [1280, 184], [1440, 184], [1600, 208]]) {
    const bounds = monitorWidthBounds(viewport, sidebar);
    assert.ok(viewport - sidebar - bounds.max >= 460);
    assert.ok(bounds.min >= 300 && bounds.max <= 640);
    assert.equal(clampMonitorWidth(900, bounds), bounds.max);
    assert.equal(clampMonitorWidth(10, bounds), bounds.min);
  }
});

test('collapsing navigation releases space while a preferred width survives temporary constraints', () => {
  const preferred = 600;
  assert.equal(clampMonitorWidth(preferred, monitorWidthBounds(1024, 164)), 400);
  assert.equal(clampMonitorWidth(preferred, monitorWidthBounds(1024, 0)), 564);
  assert.equal(clampMonitorWidth(preferred, monitorWidthBounds(1440, 184)), preferred);
});

test('the narrow drawer resizes independently of the background workspace', () => {
  const bounds = monitorWidthBounds(900, 164);
  assert.equal(bounds.max, 640);
  assert.equal(clampMonitorWidth(520.4, bounds), 520);
  assert.ok(900 - bounds.max >= 48);
});

test('monitor view uses a remembered list choice and defaults older profiles to groups', () => {
  assert.equal(loadMonitorView({ getItem: key => key === MONITOR_VIEW_STORAGE ? 'list' : null }), 'list');
  for (const value of [null, 'cards', 'grouped']) assert.equal(loadMonitorView({ getItem: () => value }), 'grouped');
  assert.equal(loadMonitorView({ getItem: () => { throw new Error('Storage unavailable'); } }), 'grouped');
});
