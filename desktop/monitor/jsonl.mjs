import { open } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';

export class JsonlCursor {
  constructor(makeState, consume, { maxLineBytes = 8 * 1024 * 1024, parseLine = JSON.parse } = {}) {
    this.makeState = makeState; this.consume = consume; this.maxLineBytes = maxLineBytes; this.parseLine = parseLine; this.reset();
  }
  reset() { this.state = this.makeState(); this.offset = 0; this.pending = ''; this.decoder = new StringDecoder('utf8'); this.skipping = false; this.identity = null; this.mtime = null; this.anchor = null; }
  async update(file) {
    const handle = await open(file, 'r');
    try {
      const stat = await handle.stat();
      const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      let changed = this.identity !== null && (this.identity !== identity || stat.size < this.offset || (stat.size === this.offset && this.mtime !== stat.mtimeMs));
      if (!changed && this.anchor && stat.size !== this.offset) {
        const check = Buffer.alloc(this.anchor.length);
        await handle.read(check, 0, check.length, this.offset - check.length);
        changed = !check.equals(this.anchor);
      }
      if (changed) this.reset();
      this.identity = identity;
      const buffer = Buffer.alloc(128 * 1024);
      while (this.offset < stat.size) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, stat.size - this.offset), this.offset);
        if (!bytesRead) break;
        this.offset += bytesRead;
        this.feed(this.decoder.write(buffer.subarray(0, bytesRead)));
      }
      this.mtime = stat.mtimeMs;
      const anchorSize = Math.min(this.offset, 64);
      this.anchor = Buffer.alloc(anchorSize);
      if (anchorSize) await handle.read(this.anchor, 0, anchorSize, this.offset - anchorSize);
      return this.state;
    } finally { await handle.close(); }
  }
  feed(text) {
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      const complete = i < parts.length - 1;
      if (!this.skipping) {
        this.pending += parts[i];
        if (this.pending.length > this.maxLineBytes || Buffer.byteLength(this.pending, 'utf8') > this.maxLineBytes) { this.state.oversized++; this.pending = ''; this.skipping = true; }
      }
      if (!complete) continue;
      if (!this.skipping && this.pending.trim()) {
        try { this.consume(this.state, this.parseLine(this.pending)); } catch { this.state.malformed++; }
      }
      this.pending = ''; this.skipping = false;
    }
  }
}
