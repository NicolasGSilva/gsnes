// SNES ROM Parser (SMC/SFC/ZIP) + CRC32 + LoROM/HiROM Internal Header Reader

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32Hex(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return ((c ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

// Native ZIP extractor for .zip containing .sfc/.smc using DecompressionStream('deflate-raw')
async function extractRomFromZip(zipBytes) {
  const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  // Locate End of Central Directory (PK\x05\x06)
  let eocd = -1;
  const minPos = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Arquivo ZIP inválido.');

  const cdOffset = dv.getUint32(eocd + 16, true);
  const totalEntries = dv.getUint16(eocd + 10, true);
  let pos = cdOffset;
  const dec = new TextDecoder('utf-8');

  for (let idx = 0; idx < totalEntries; idx++) {
    if (dv.getUint32(pos, true) !== 0x02014b50) break;
    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commLen = dv.getUint16(pos + 32, true);
    const lfhOffset = dv.getUint32(pos + 42, true);
    const name = dec.decode(zipBytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commLen;

    if (!/\.(sfc|smc|fig|swc)$/i.test(name)) continue;

    // Read local file header to find exact data offset
    const lNameLen = dv.getUint16(lfhOffset + 26, true);
    const lExtraLen = dv.getUint16(lfhOffset + 28, true);
    const dataStart = lfhOffset + 30 + lNameLen + lExtraLen;
    const raw = zipBytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      return { name, bytes: new Uint8Array(raw) };
    } else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('Este navegador não suporta descompactar .zip. Extraia o arquivo .sfc/.smc primeiro.');
      }
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(raw);
      writer.close();
      const chunks = [];
      const reader = ds.readable.getReader();
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (const ch of chunks) { out.set(ch, off); off += ch.length; }
      return { name, bytes: out };
    }
  }
  throw new Error('Nenhuma ROM de SNES (.sfc / .smc) encontrada dentro do .zip.');
}

function scoreSnesHeader(rom, offset) {
  if (offset + 0x40 > rom.length) return -999;
  let score = 0;
  const complement = rom[offset + 0x1c] | (rom[offset + 0x1d] << 8);
  const checksum = rom[offset + 0x1e] | (rom[offset + 0x1f] << 8);
  if (((complement ^ checksum) & 0xffff) === 0xffff) score += 8;
  const mapMode = rom[offset + 0x15];
  if (offset === 0x7fc0 && (mapMode & 0x01) === 0) score += 4;
  if (offset === 0xffc0 && (mapMode & 0x01) === 1) score += 4;
  if (offset === 0x40ffc0 && (mapMode & 0x05) === 5) score += 4;
  // Printable ASCII internal title
  let ascii = 0;
  for (let i = 0; i < 21; i++) {
    const b = rom[offset + i];
    if (b >= 0x20 && b <= 0x7e) ascii++;
  }
  if (ascii >= 16) score += 4;
  return score;
}

const REGION_MAP = {
  0x00: 'Japão',
  0x01: 'EUA',
  0x02: 'Europa',
  0x03: 'Suécia',
  0x06: 'França',
  0x08: 'Espanha',
  0x09: 'Alemanha',
  0x0a: 'Itália',
  0x0c: 'Coreia',
  0x0d: 'Brasil'
};

export async function parseRomFile(file) {
  let bytes = new Uint8Array(await file.arrayBuffer());
  let filename = file.name || 'game.sfc';

  if (filename.toLowerCase().endsWith('.zip') || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const extracted = await extractRomFromZip(bytes);
    bytes = extracted.bytes;
    filename = extracted.name.split('/').pop();
  }

  // Strip 512-byte copier/SMC header if present
  if ((bytes.length % 1024) === 512) {
    bytes = bytes.subarray(512);
  }
  if (bytes.length < 0x8000) {
    throw new Error('Arquivo muito pequeno para ser uma ROM de SNES válida.');
  }

  const candidates = [0x7fc0, 0xffc0, 0x40ffc0];
  let bestOff = 0x7fc0;
  let bestScore = -999;
  for (const off of candidates) {
    const sc = scoreSnesHeader(bytes, off);
    if (sc > bestScore) { bestScore = sc; bestOff = off; }
  }

  let internalTitle = '';
  for (let i = 0; i < 21; i++) {
    const b = bytes[bestOff + i];
    internalTitle += (b >= 0x20 && b <= 0x7e) ? String.fromCharCode(b) : ' ';
  }
  internalTitle = internalTitle.trim();

  const regionCode = bytes[bestOff + 0x19] ?? 0x01;
  const region = REGION_MAP[regionCode] || 'USA/Global';
  const crc = crc32Hex(bytes);

  return {
    id: crc,
    crc,
    filename,
    internalTitle,
    region,
    sizeKB: Math.round(bytes.length / 1024),
    bytes: new Uint8Array(bytes)
  };
}
