import { inflateSync } from 'node:zlib';

const invalid = () => { throw Object.assign(new Error('INVALID_AVATAR'), { status: 400 }); };
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Accept only bounded 512px, 8-bit RGB/RGBA PNGs produced by the canvas.
// Strip ancillary metadata, reject animation and unknown critical chunks.
export function normalizeAvatar(value) {
  if (typeof value !== 'string' || value.length > 1600000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid();
  const bytes = Buffer.from(value.slice(22), 'base64');
  if (!bytes.subarray(0, 8).equals(signature)) invalid();
  const kept = [signature], compressed = []; let offset = 8, channels = 0, ended = false, idatEnded = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) invalid();
    const size = bytes.readUInt32BE(offset), end = offset + 12 + size;
    if (end > bytes.length) invalid();
    const type = bytes.toString('ascii', offset + 4, offset + 8), data = bytes.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) invalid();
    if (offset === 8 && type !== 'IHDR') invalid();
    if (compressed.length && type !== 'IDAT') idatEnded = true;
    if (type === 'IHDR') {
      if (offset !== 8 || size !== 13 || data.readUInt32BE(0) !== 512 || data.readUInt32BE(4) !== 512 || data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12]) invalid();
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      if (idatEnded) invalid();
      compressed.push(data);
    } else if (type === 'IEND') {
      if (size || end !== bytes.length || !compressed.length) invalid();
      ended = true;
    } else if (type === 'acTL' || type === 'fcTL' || type === 'fdAT' || type[0] === type[0].toUpperCase()) invalid();
    if (['IHDR', 'IDAT', 'IEND'].includes(type)) kept.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (!ended || !channels) invalid();
  const stride = 512 * channels + 1;
  let raw;
  try { raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: stride * 512 }); } catch { invalid(); }
  if (raw.length !== stride * 512) invalid();
  for (let row = 0; row < 512; row++) if (raw[row * stride] > 4) invalid();
  return Buffer.concat(kept);
}
