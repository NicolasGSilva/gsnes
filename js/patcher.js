// GSNES Native IPS & BPS ROM Patcher (100% client-side, zero dependencies)

export function applyIpsPatch(romBytes, patchBytes) {
  if (patchBytes.length < 8 ||
      patchBytes[0] !== 0x50 || patchBytes[1] !== 0x41 ||
      patchBytes[2] !== 0x54 || patchBytes[3] !== 0x43 || patchBytes[4] !== 0x48) {
    throw new Error('Arquivo IPS inválido (cabeçalho PATCH ausente).');
  }

  let out = new Uint8Array(romBytes);
  const ensureSize = (size) => {
    if (size <= out.length) return;
    const grown = new Uint8Array(size);
    grown.set(out);
    out = grown;
  };

  let p = 5;
  while (p + 3 <= patchBytes.length) {
    // Check "EOF"
    if (patchBytes[p] === 0x45 && patchBytes[p + 1] === 0x4f && patchBytes[p + 2] === 0x46) {
      if (p + 6 <= patchBytes.length) {
        const truncSize = (patchBytes[p + 3] << 16) | (patchBytes[p + 4] << 8) | patchBytes[p + 5];
        if (truncSize < out.length) out = out.subarray(0, truncSize);
      }
      return new Uint8Array(out);
    }

    const offset = (patchBytes[p] << 16) | (patchBytes[p + 1] << 8) | patchBytes[p + 2];
    p += 3;
    if (p + 2 > patchBytes.length) break;
    const size = (patchBytes[p] << 8) | patchBytes[p + 1];
    p += 2;

    if (size === 0) {
      // RLE record
      const rleSize = (patchBytes[p] << 8) | patchBytes[p + 1];
      const val = patchBytes[p + 2];
      p += 3;
      ensureSize(offset + rleSize);
      out.fill(val, offset, offset + rleSize);
    } else {
      ensureSize(offset + size);
      out.set(patchBytes.subarray(p, p + size), offset);
      p += size;
    }
  }
  return new Uint8Array(out);
}

export function applyBpsPatch(romBytes, patchBytes) {
  if (patchBytes.length < 16 ||
      patchBytes[0] !== 0x42 || patchBytes[1] !== 0x50 ||
      patchBytes[2] !== 0x53 || patchBytes[3] !== 0x31) {
    throw new Error('Arquivo BPS inválido (cabeçalho BPS1 ausente).');
  }

  let p = 4;
  const end = patchBytes.length - 12; // trailing 3 CRC32s

  const readNumber = () => {
    let data = 0, shift = 1;
    while (p < end) {
      const x = patchBytes[p++];
      data += (x & 0x7f) * shift;
      if (x & 0x80) break;
      shift <<= 7;
      data += shift;
    }
    return data;
  };

  const srcSize = readNumber();
  const dstSize = readNumber();
  const metaSize = readNumber();
  p += metaSize;

  if (srcSize !== romBytes.length) {
    // Allow patching even if minor mismatch, but warn via console
    console.warn(`[BPS] Source size mismatch: expected ${srcSize}, got ${romBytes.length}`);
  }

  const out = new Uint8Array(dstSize);
  let outOff = 0;
  let srcRel = 0;
  let dstRel = 0;

  while (p < end) {
    const cmd = readNumber();
    const action = cmd & 3;
    const length = (cmd >> 2) + 1;

    if (action === 0) {
      // SourceRead
      for (let i = 0; i < length; i++) {
        out[outOff] = outOff < romBytes.length ? romBytes[outOff] : 0;
        outOff++;
      }
    } else if (action === 1) {
      // TargetRead
      for (let i = 0; i < length; i++) {
        out[outOff++] = patchBytes[p++];
      }
    } else if (action === 2) {
      // SourceCopy
      const d = readNumber();
      srcRel += (d & 1) ? -(d >> 1) : (d >> 1);
      for (let i = 0; i < length; i++) {
        out[outOff++] = (srcRel >= 0 && srcRel < romBytes.length) ? romBytes[srcRel] : 0;
        srcRel++;
      }
    } else {
      // TargetCopy
      const d = readNumber();
      dstRel += (d & 1) ? -(d >> 1) : (d >> 1);
      for (let i = 0; i < length; i++) {
        out[outOff++] = (dstRel >= 0 && dstRel < out.length) ? out[dstRel] : 0;
        dstRel++;
      }
    }
  }
  return out;
}

export async function applyPatchFile(romBytes, patchFile) {
  const patchBytes = new Uint8Array(await patchFile.arrayBuffer());
  const name = (patchFile.name || '').toLowerCase();
  if (name.endsWith('.bps') || (patchBytes[0] === 0x42 && patchBytes[1] === 0x50 && patchBytes[2] === 0x53)) {
    return applyBpsPatch(romBytes, patchBytes);
  }
  if (name.endsWith('.ips') || (patchBytes[0] === 0x50 && patchBytes[1] === 0x41 && patchBytes[2] === 0x54)) {
    return applyIpsPatch(romBytes, patchBytes);
  }
  throw new Error('Formato de patch não suportado. Use arquivos .ips ou .bps.');
}
