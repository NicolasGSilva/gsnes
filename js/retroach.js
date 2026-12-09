// GSNES RetroAchievements Client (v2.0.0)
// Pure-JS MD5 for headerless SNES ROM hashing + official RetroAchievements API lookup

function md5Bytes(data) {
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  const origLen = data.length;
  const padLen = (((origLen + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(data);
  buf[origLen] = 0x80;
  const bitLenLo = (origLen << 3) >>> 0;
  const bitLenHi = (origLen >>> 29) >>> 0;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, bitLenLo, true);
  dv.setUint32(padLen - 4, bitLenHi, true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < padLen; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + k[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return Array.from(out).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashSnesRomMd5(romBytes) {
  return md5Bytes(romBytes);
}

export async function loginRetroAchievements(username, password) {
  const u = (username || '').trim();
  const p = (password || '').trim();
  if (!u || !p) throw new Error('Informe usuário e senha do RetroAchievements.');
  const url = `https://retroachievements.org/dorequest.php?r=login&u=${encodeURIComponent(u)}&p=${encodeURIComponent(p)}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Erro HTTP ${resp.status} ao conectar ao RetroAchievements.`);
  const data = await resp.json();
  if (!data.Success) throw new Error(data.Error || 'Usuário ou senha inválidos no RetroAchievements.');
  return {
    user: data.User || u,
    token: data.Token,
    score: data.Score || 0
  };
}

export async function fetchGameRetroAchievements(user, token, md5Hash) {
  if (!user || !token || !md5Hash) return null;
  const idResp = await fetch(`https://retroachievements.org/dorequest.php?r=gameid&m=${encodeURIComponent(md5Hash)}`);
  const idData = await idResp.json();
  if (!idData?.GameID) return { gameId: 0, title: null, achievements: [] };

  const patchResp = await fetch(
    `https://retroachievements.org/dorequest.php?r=patch&u=${encodeURIComponent(user)}&t=${encodeURIComponent(token)}&g=${idData.GameID}`
  );
  const patchData = await patchResp.json();
  const list = (patchData?.PatchData?.Achievements || []).map((a) => ({
    id: a.ID,
    title: a.Title,
    desc: a.Description,
    points: a.Points || 0,
    badge: a.BadgeName ? `https://media.retroachievements.org/Badge/${a.BadgeName}.png` : null
  }));
  return {
    gameId: idData.GameID,
    title: patchData?.PatchData?.Title || null,
    achievements: list
  };
}
