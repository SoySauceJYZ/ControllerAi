import { open } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';
import { JsonlCursor } from './jsonl.mjs';

const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function frameLength(buffer) {
  if (buffer.length < 4) return null;
  if (!buffer.subarray(0, 4).equals(magic)) throw new Error('Invalid zstd frame magic');
  if (buffer.length < 5) return null;
  const descriptor = buffer[4], single = Boolean(descriptor & 0x20), sizeFlag = descriptor >>> 6;
  if (descriptor & 0x08) throw new Error('Reserved zstd header');
  let position = 5 + (single ? 0 : 1) + [0, 1, 2, 4][descriptor & 3] + (sizeFlag ? [0, 2, 4, 8][sizeFlag] : single ? 1 : 0);
  while (position + 3 <= buffer.length) {
    const block = buffer.readUIntLE(position, 3), type = block >>> 1 & 3;
    if (type === 3) throw new Error('Reserved zstd block');
    position += 3 + (type === 1 ? 1 : block >>> 3);
    if (position > buffer.length) return null;
    if (block & 1) { position += descriptor & 4 ? 4 : 0; return position <= buffer.length ? position : null; }
  }
  return null;
}

// DSH appends independently compressed JSONL frames. zstdDecompressSync reads
// one frame and may return partial output for truncated input. Check the full
// frame boundary before accepting it, so unfinished writes are not consumed.
export class ZstdJsonlCursor extends JsonlCursor {
  async update(file) {
    const handle = await open(file, 'r');
    try {
      const stat = await handle.stat(), identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      let changed = this.identity !== null && (this.identity !== identity || stat.size < this.offset || (stat.size === this.offset && this.mtime !== stat.mtimeMs));
      if (!changed && this.anchor && stat.size !== this.offset) {
        const check = Buffer.alloc(this.anchor.length); await handle.read(check, 0, check.length, this.offset - check.length); changed = !check.equals(this.anchor);
      }
      if (changed) this.reset();
      this.identity = identity;
      while (this.offset < stat.size) {
        const buffer = Buffer.alloc(Math.min(stat.size - this.offset, 64 * 1024 * 1024));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, this.offset);
        if (!bytesRead) break;
        let position = 0, incomplete = false;
        while (position < bytesRead) {
          try {
            const size = frameLength(buffer.subarray(position, bytesRead));
            if (size === null) { incomplete = true; break; }
            const result = zstdDecompressSync(buffer.subarray(position, position + size), { info: true, maxOutputLength: 16 * 1024 * 1024 });
            const consumed = result.engine.bytesWritten;
            if (consumed !== size) throw new Error('Incomplete compressed frame');
            this.feed(this.decoder.write(result.buffer)); position += size;
          } catch (error) {
            if (error.code === 'Z_BUF_ERROR' || error.errno === -5) { incomplete = true; break; }
            const next = buffer.indexOf(magic, position + 1);
            if (error.code === 'ERR_BUFFER_TOO_LARGE') this.state.oversized++; else this.state.malformed++;
            if (next < 0) { position = bytesRead; break; }
            this.pending = ''; this.skipping = false; position = next;
          }
        }
        this.offset += position;
        if (incomplete || !position) break; // Preserve a partially written frame for the next scan.
      }
      this.mtime = stat.mtimeMs;
      this.anchor = Buffer.alloc(Math.min(this.offset, 64));
      if (this.anchor.length) await handle.read(this.anchor, 0, this.anchor.length, this.offset - this.anchor.length);
      return this.state;
    } finally { await handle.close(); }
  }
}
