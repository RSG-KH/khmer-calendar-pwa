// Copyright (c) 2026 RSG-KH | Apache-2.0 License

// Classic, single-disk ZIP files containing only the calendar parts. Entry names
// are checked as metadata and never interpreted as paths.
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_PART_BYTES = 5 * 1024 * 1024;
const MAX_PARTS = 64;
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const DESCRIPTOR = 0x08074b50;

export class ArchiveLimitError extends Error {}
export class ArchiveCompressionError extends Error {}

function check(valid: boolean): void {
  if (!valid) throw new TypeError('Invalid calendar archive');
}

function limit(size: number, maximum: number): void {
  if (size > maximum) throw new ArchiveLimitError('Calendar archive exceeds the import limit');
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

/** Store parts uncompressed so exports and restores work even on older browsers. */
export function writeArchive(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  check(parts.length > 0);
  limit(parts.length, MAX_PARTS);
  const names = parts.map((part, index) => {
    check(part.length > 0);
    limit(part.length, MAX_PART_BYTES);
    return new TextEncoder().encode('personal-events-' + String(index + 1).padStart(3, '0') + '.ics');
  });
  const directory = parts.reduce((sum, part, i) => sum + 30 + names[i].length + part.length, 0);
  const end = names.reduce((sum, name) => sum + 46 + name.length, directory);
  limit(end + 22, MAX_ARCHIVE_BYTES);
  const result = new Uint8Array(end + 22);
  const view = new DataView(result.buffer);
  const u16 = (at: number, value: number) => view.setUint16(at, value, true);
  const u32 = (at: number, value: number) => view.setUint32(at, value, true);

  let local = 0;
  let central = directory;
  parts.forEach((part, i) => {
    const name = names[i];
    u32(local, LOCAL);
    u16(local + 4, 20); // ZIP version 2.0
    u16(local + 12, 33); // Fixed DOS date, 1980-01-01
    u32(local + 14, crc32(part));
    u32(local + 18, part.length);
    u32(local + 22, part.length);
    u16(local + 26, name.length);
    result.set(name, local + 30);
    result.set(part, local + 30 + name.length);

    u32(central, CENTRAL);
    u16(central + 4, 20);
    result.set(result.subarray(local + 4, local + 30), central + 6);
    u32(central + 42, local);
    result.set(name, central + 46);
    local += 30 + name.length + part.length;
    central += 46 + name.length;
  });
  u32(end, END);
  u16(end + 8, parts.length);
  u16(end + 10, parts.length);
  u32(end + 12, end - directory);
  u32(end + 16, directory);
  return result;
}

async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  let stream: DecompressionStream;
  try { stream = new DecompressionStream('deflate-raw'); }
  catch { throw new ArchiveCompressionError('Extract the .ics files before importing'); }

  // Limit both the input per pull and the actual output, even for a forged size.
  let position = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (position === bytes.length) return controller.close();
      const chunk = bytes.slice(position, position + 4096);
      position += chunk.length;
      controller.enqueue(chunk);
    }
  });
  const reader = input.pipeThrough(stream).getReader();
  const part = new Uint8Array(size);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > size) {
      await reader.cancel();
      throw new ArchiveLimitError('Calendar part exceeds its declared size');
    }
    part.set(value, length);
    length += value.length;
  }
  check(length === size);
  return part;
}

/** Check the whole directory and local headers before inflating any entry. */
export async function readArchive(bytes: Uint8Array): Promise<Uint8Array[]> {
  limit(bytes.length, MAX_ARCHIVE_BYTES);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // A complete end record must be present, possibly followed by a ZIP comment.
  let end = bytes.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && (u32(end) !== END || end + 22 + u16(end + 20) !== bytes.length)) end--;
  check(end >= first && u32(end + 4) === 0);
  const count = u16(end + 10);
  limit(count, MAX_PARTS);
  const directory = u32(end + 16);
  check(count > 0 && count === u16(end + 8) && directory + u32(end + 12) === end);

  const entries = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let central = directory;
  let local = 0;
  let total = 0;
  for (let i = 0; i < count; i++) {
    check(central + 46 <= end && u32(central) === CENTRAL && u16(central + 34) === 0);
    const flags = u16(central + 8);
    const method = u16(central + 10);
    const crc = u32(central + 16);
    const compressed = u32(central + 20);
    const size = u32(central + 24);
    const nameLength = u16(central + 28);
    // Allow UTF-8 filenames, data descriptors and the DEFLATE option bits only.
    check((method === 0 || method === 8) && (flags & ~(method === 8 ? 0x080e : 0x0808)) === 0);
    check(size > 0 && compressed > 0 && (method !== 0 || compressed === size));
    limit(size, MAX_PART_BYTES);
    total += size;
    limit(total, MAX_ARCHIVE_BYTES);

    // Every local record must be accounted for exactly once, in archive order.
    check(u32(central + 42) === local && local + 30 <= directory && u32(local) === LOCAL);
    check(u16(local + 6) === flags && u16(local + 8) === method && u16(local + 26) === nameLength);
    const name = bytes.subarray(central + 46, central + 46 + nameLength);
    check(/^[^/\\:\x00-\x1f]+\.ics$/i.test(decoder.decode(name)));
    check(name.every((byte, j) => byte === bytes[local + 30 + j]));
    const start = local + 30 + nameLength + u16(local + 28);
    const finish = start + compressed;
    check(finish <= directory);

    // Android's streaming ZipOutputStream puts the CRC and sizes after the data.
    const descriptor = (flags & 8) !== 0;
    const metadata = descriptor ? finish + (u32(finish) === DESCRIPTOR ? 4 : 0) : local + 14;
    check(u32(metadata) === crc && u32(metadata + 4) === compressed && u32(metadata + 8) === size);
    entries.push({ data: bytes.subarray(start, finish), method, size, crc });
    local = descriptor ? metadata + 12 : finish;
    central += 46 + nameLength + u16(central + 30) + u16(central + 32);
  }
  check(local === directory && central === end);

  const parts: Uint8Array[] = [];
  for (const { data, method, size, crc } of entries) {
    const part = method === 8 ? await inflate(data, size) : data;
    check(crc32(part) === crc);
    parts.push(part);
  }
  return parts;
}
