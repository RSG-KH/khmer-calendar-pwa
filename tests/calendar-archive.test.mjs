import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { readArchive, writeArchive, ArchiveLimitError, ArchiveCompressionError, MAX_ARCHIVE_BYTES } =
  await server.ssrLoadModule('/src/data/CalendarArchive.ts');
const encode = text => new TextEncoder().encode(text);
const parts = ['ប្រជុំ', 'Meeting'].map(name =>
  encode('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:' + name + '\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'));

// An independent java.util.zip.ZipOutputStream fixture, using the Android
// writer's DEFLATE method, UTF-8 filenames and trailing data descriptors.
const javaArchive = () => Buffer.from(
  'UEsDBBQACAgIAKq5blcAAAAAAAAAAAAAAAAXAAAAcGVyc29uYWwtZXZlbnRzLTAwMS5pY3NzcnX39LMKc3b0cfVzcQzi5Qpz' +
  'DQr29PezMtIz4OVygsi6hrn6hfByhXq6WBnycrmEBIc4BoVYGRkYmRkaGRmGGFgYAEEUL1dwqK+vY1CklW9qaklmXroCU' +
  'DHQVLh+MBthEwBQSwcIi+YIy2MAAAB7AAAAUEsDBBQACAgIAKq5blcAAAAAAAAAAAAAAAAXAAAAcGVyc29uYWwtZXZlbnRz' +
  'LTAwMi5pY3NzcnX39LMKc3b0cfVzcQzi5QpzDQr29PezMtIz4OVygsi6hrn6hfByhXq6WBnxcrmEBIc4BoVYGRkYmRkaGR' +
  'mGGFgYAEEUL1dwqK+vY1CklW9qaklmXroCUDHQVLh+MBthEwBQSwcIdY07UGMAAAB7AAAAUEsBAhQAFAAICAgAqrluV4vmC' +
  'MtjAAAAewAAABcAAAAAAAAAAAAAAAAAAAAAAHBlcnNvbmFsLWV2ZW50cy0wMDEuaWNzUEsBAhQAFAAICAgAqrluV3WNO1BjAAA' +
  'AewAAABcAAAAAAAAAAAAAAAAAqAAAAHBlcnNvbmFsLWV2ZW50cy0wMDIuaWNzUEsFBgAAAAACAAIAigAAAFABAAAAAA==', 'base64');

test('exports independent stored .ics parts in order, preserving UTF-8 and standard CRC32', async () => {
  const zip = writeArchive(parts);
  assert.deepEqual(await readArchive(zip), parts);
  const bytes = Buffer.from(zip);
  assert.equal(bytes.readUInt16LE(8), 0);
  assert.equal(bytes.toString('utf8', 30, 30 + bytes.readUInt16LE(26)), 'personal-events-001.ics');
  assert.ok(bytes.includes('personal-events-002.ics'));
  assert.equal(Buffer.from(writeArchive([encode('123456789')])).readUInt32LE(14), 0xcbf43926);
});

test('accepts Java streaming ZIPs from a nonzero-offset byte view', async () => {
  const zip = javaArchive();
  const data = Buffer.concat([Buffer.alloc(7), zip]).subarray(7);
  const result = await readArchive(data);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(part => new TextDecoder().decode(part).match(/SUMMARY:(.+)\r/)[1]),
    ['Meeting 1', 'Meeting 2']);
});

test('stored backups remain usable without native DEFLATE support', async t => {
  t.mock.method(globalThis, 'DecompressionStream', function () { throw new TypeError(); });
  assert.deepEqual(await readArchive(writeArchive(parts)), parts);
  await assert.rejects(readArchive(javaArchive()), ArchiveCompressionError);
});

test('rejects truncated archives, mismatched headers, encrypted entries and corrupt later parts', async () => {
  const zip = Buffer.from(writeArchive(parts));
  const directory = zip.readUInt32LE(zip.length - 6);
  for (const cut of [0, 5, directory, zip.length - 1]) await assert.rejects(readArchive(zip.subarray(0, cut)));
  for (const at of [0, 6, 8, 30, directory - 1, directory, directory + 42, zip.length - 6]) {
    const broken = Buffer.from(zip);
    broken[at] ^= 1;
    await assert.rejects(readArchive(broken));
  }
  const encrypted = Buffer.from(zip);
  encrypted[6] = encrypted[directory + 8] = 1;
  await assert.rejects(readArchive(encrypted));
  const badDescriptor = javaArchive();
  badDescriptor[badDescriptor.indexOf('PK\x07\x08') + 4] ^= 1;
  await assert.rejects(readArchive(badDescriptor));
});

test('rejects mixed and nested files even when their local and directory names match', async () => {
  for (const name of ['personal-events-002.txt', '../sonal-events-002.ics', 'sub\\onal-events-002.ics']) {
    const zip = Buffer.from(writeArchive(parts));
    const original = 'personal-events-002.ics';
    assert.equal(name.length, original.length);
    zip.write(name, zip.indexOf(original));
    zip.write(name, zip.lastIndexOf(original));
    await assert.rejects(readArchive(zip));
  }
});

test('bounds archive bytes, part count, part sizes and actual DEFLATE output', async () => {
  const maxPart = new Uint8Array(5 * 1024 * 1024);
  assert.throws(() => writeArchive([]));
  assert.throws(() => writeArchive([new Uint8Array()]));
  assert.throws(() => writeArchive(Array(65).fill(parts[0])), ArchiveLimitError);
  assert.throws(() => writeArchive(Array(13).fill(maxPart)), ArchiveLimitError);
  assert.throws(() => writeArchive([new Uint8Array(maxPart.length + 1)]), ArchiveLimitError);
  await assert.rejects(readArchive(new Uint8Array(MAX_ARCHIVE_BYTES + 1)), ArchiveLimitError);
  const tooMany = javaArchive();
  tooMany.writeUInt16LE(65, tooMany.length - 12);
  await assert.rejects(readArchive(tooMany), ArchiveLimitError);
  // Both headers claim the same uncompressed size. One declares too little,
  // the other exceeds the size limit before any native stream is opened.
  for (const declared of [1, maxPart.length + 1]) {
    const zip = javaArchive();
    zip.writeUInt32LE(declared, zip.indexOf('PK\x07\x08') + 12);
    zip.writeUInt32LE(declared, zip.indexOf('PK\x01\x02') + 24);
    await assert.rejects(readArchive(zip), ArchiveLimitError);
  }
});
