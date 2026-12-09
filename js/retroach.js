// GSNES RetroAchievements Real-Time Engine (v2.1.0)
// - Pure-JS MD5 SNES ROM hashing
// - Official RetroAchievements API login, game patch, unlocks & award submission
// - Live SNES WRAM MemAddr evaluator triggering real-time Xbox-style unlock pop-ups!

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
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, (origLen << 3) >>> 0, true);
  dv.setUint32(padLen - 4, (origLen >>> 29) >>> 0, true);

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

const RA_DEFAULT_ENDPOINT = 'https://retroachievements.org/dorequest.php';

export function getRaEndpoint() {
  try {
    const custom = (localStorage.getItem('gsnes_ra_relay') || '').trim();
    if (custom && /^https?:\/\//i.test(custom)) return custom.replace(/\/+$/, '');
  } catch (_) {}
  return RA_DEFAULT_ENDPOINT;
}

export function setRaEndpoint(url) {
  try {
    const clean = (url || '').trim();
    if (clean) localStorage.setItem('gsnes_ra_relay', clean);
    else localStorage.removeItem('gsnes_ra_relay');
  } catch (_) {}
}

async function raGet(queryString) {
  const url = `${getRaEndpoint()}?${queryString}`;
  const capHttp = typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp;
  if (capHttp && typeof capHttp.get === 'function') {
    const res = await capHttp.get({
      url,
      headers: { 'User-Agent': 'GSNES/2.1.0' }
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Erro HTTP ${res.status} ao conectar ao RetroAchievements.`);
    }
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }

  let resp;
  try {
    resp = await fetch(url);
  } catch (err) {
    throw new Error(
      'O navegador bloqueou o acesso direto ao retroachievements.org (CORS). ' +
      'No aplicativo Android (APK) a conexão é nativa e direta; no navegador de PC é necessário um Relay CORS (Cloudflare Worker).'
    );
  }
  if (!resp.ok) throw new Error(`Erro HTTP ${resp.status} ao conectar ao RetroAchievements.`);
  return await resp.json();
}

export async function loginRetroAchievements(username, password) {
  const u = (username || '').trim();
  const p = (password || '').trim();
  if (!u || !p) throw new Error('Informe usuário e senha do RetroAchievements.');
  const data = await raGet(`r=login&u=${encodeURIComponent(u)}&p=${encodeURIComponent(p)}`);
  if (!data?.Success) throw new Error(data?.Error || 'Usuário ou senha inválidos no RetroAchievements.');
  return { user: data.User || u, token: data.Token, score: data.Score || 0 };
}

export async function awardRetroAchievement(user, token, achId) {
  if (!user || !token || !achId) return false;
  try {
    const data = await raGet(`r=awardachievement&u=${encodeURIComponent(user)}&t=${encodeURIComponent(token)}&a=${achId}&h=0`);
    return !!data?.Success;
  } catch {
    return false;
  }
}

export async function fetchGameRetroAchievements(user, token, md5Hash) {
  if (!user || !token || !md5Hash) return null;
  const idData = await raGet(`r=gameid&m=${encodeURIComponent(md5Hash)}`);
  if (!idData?.GameID) return { gameId: 0, title: null, achievements: [], unlockedIds: new Set() };

  const [patchData, uData] = await Promise.all([
    raGet(`r=patch&u=${encodeURIComponent(user)}&t=${encodeURIComponent(token)}&g=${idData.GameID}`),
    raGet(`r=unlocks&u=${encodeURIComponent(user)}&t=${encodeURIComponent(token)}&g=${idData.GameID}&h=0`).catch(() => null)
  ]);

  const unlockedIds = new Set((uData?.UserUnlocks || []).map((n) => Number(n)));

  const list = (patchData?.PatchData?.Achievements || [])
    .filter((a) => !a.Flags || a.Flags === 3) // Official core achievements (Flags 3)
    .map((a) => ({
      id: Number(a.ID),
      title: a.Title,
      desc: a.Description,
      points: a.Points || 0,
      memAddr: a.MemAddr || '',
      unlocked: unlockedIds.has(Number(a.ID)),
      badge: a.BadgeName ? `https://media.retroachievements.org/Badge/${a.BadgeName}.png` : null
    }));

  return {
    gameId: idData.GameID,
    title: patchData?.PatchData?.Title || null,
    achievements: list,
    unlockedIds
  };
}

// =========================================================================
// LIVE SNES WRAM MEMADDR EVALUATOR (triggers real-time pop-ups during play!)
// =========================================================================
function parseOperand(raw) {
  let s = (raw || '').trim();
  let delta = false;
  if (s.startsWith('d') || s.startsWith('p')) { delta = true; s = s.slice(1); }
  if (s.startsWith('0x') || s.startsWith('0X')) {
    const body = s.slice(2);
    const ch = body[0];
    let size = '16';
    let hex = body;
    if ('Hh '.includes(ch)) { size = ch === ' ' ? '16' : '8'; hex = body.slice(1); }
    else if (ch === 'X' || ch === 'x') { size = '32'; hex = body.slice(1); }
    else if (ch === 'L' || ch === 'l') { size = 'lo4'; hex = body.slice(1); }
    else if (ch === 'U' || ch === 'u') { size = 'hi4'; hex = body.slice(1); }
    else if ('MNOPQRST'.includes(ch.toUpperCase())) { size = 'bit' + 'MNOPQRST'.indexOf(ch.toUpperCase()); hex = body.slice(1); }
    return { type: 'mem', delta, size, addr: parseInt(hex, 16) || 0 };
  }
  if (s.startsWith('h') || s.startsWith('H')) return { type: 'val', val: parseInt(s.slice(1), 16) || 0 };
  return { type: 'val', val: parseInt(s, 10) || 0 };
}

function readOperand(op, wram, prevWram) {
  if (op.type === 'val') return op.val;
  const mem = op.delta ? prevWram : wram;
  if (!mem || op.addr < 0 || op.addr >= mem.length) return 0;
  const a = op.addr;
  switch (op.size) {
    case '8': return mem[a];
    case '16': return mem[a] | ((mem[a + 1] || 0) << 8);
    case '32': return (mem[a] | ((mem[a + 1] || 0) << 8) | ((mem[a + 2] || 0) << 16) | ((mem[a + 3] || 0) << 24)) >>> 0;
    case 'lo4': return mem[a] & 0x0f;
    case 'hi4': return (mem[a] >> 4) & 0x0f;
    default:
      if (op.size.startsWith('bit')) {
        const b = parseInt(op.size.slice(3), 10);
        return (mem[a] >> b) & 1;
      }
      return mem[a];
  }
}

function parseCondition(raw) {
  let s = raw.trim();
  let flag = '';
  const colon = s.indexOf(':');
  if (colon > 0 && colon <= 2) {
    flag = s.slice(0, colon).toUpperCase();
    s = s.slice(colon + 1);
  }
  // Ignore unsupported complex chain flags (A:, B:, I:, K:, M:, N:, O:, Q:, T:, Z:) safely
  if (flag && flag !== 'R' && flag !== 'P') return null;

  let targetHits = 0;
  const hitM = s.match(/[.(](\d+)[.)]?$/);
  if (hitM) {
    targetHits = parseInt(hitM[1], 10) || 0;
    s = s.slice(0, hitM.index);
  }

  const m = s.match(/^(.+?)(==|!=|<=|>=|=|<|>)(.+)$/);
  if (!m) return null;
  return {
    flag,
    lhs: parseOperand(m[1]),
    op: m[2] === '=' ? '==' : m[2],
    rhs: parseOperand(m[3]),
    targetHits,
    hits: 0
  };
}

function evalOp(a, op, b) {
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    default: return false;
  }
}

function compileMemAddr(memAddr) {
  if (!memAddr) return null;
  const groupStrs = memAddr.split('S');
  const groups = [];
  for (const gs of groupStrs) {
    const conds = [];
    for (const cs of gs.split('_')) {
      if (!cs.trim()) continue;
      const c = parseCondition(cs);
      if (!c) return null; // skip unsupported complex achievements rather than false-triggering
      conds.push(c);
    }
    if (conds.length > 0) groups.push(conds);
  }
  return groups.length > 0 ? groups : null;
}

export class RetroAchievementsRuntime {
  constructor({ onUnlock }) {
    this.onUnlock = onUnlock;
    this.user = null;
    this.token = null;
    this.gameId = 0;
    this.activeList = [];
    this.prevWram = null;
    this.warmupFrames = 0;
  }

  reset() {
    this.gameId = 0;
    this.activeList = [];
    this.prevWram = null;
    this.warmupFrames = 0;
  }

  async startForGame(user, token, romBytes) {
    this.reset();
    if (!user || !token || !romBytes) return null;
    this.user = user;
    this.token = token;
    const md5 = hashSnesRomMd5(romBytes);
    const data = await fetchGameRetroAchievements(user, token, md5);
    if (!data || !data.gameId) return data;

    this.gameId = data.gameId;
    this.warmupFrames = 90; // wait 1.5s after boot before evaluating triggers
    this.activeList = data.achievements.map((a) => ({
      ...a,
      groups: a.unlocked ? null : compileMemAddr(a.memAddr)
    }));
    return data;
  }

  tick(wram) {
    if (!wram || wram.length === 0 || this.activeList.length === 0) return;
    if (!this.prevWram || this.prevWram.length !== wram.length) {
      this.prevWram = new Uint8Array(wram);
      return;
    }
    if (this.warmupFrames > 0) {
      this.warmupFrames--;
      this.prevWram.set(wram);
      return;
    }

    for (const ach of this.activeList) {
      if (ach.unlocked || !ach.groups) continue;

      const evalGroup = (conds) => {
        let paused = false;
        let reset = false;
        for (const c of conds) {
          const ok = evalOp(readOperand(c.lhs, wram, this.prevWram), c.op, readOperand(c.rhs, wram, this.prevWram));
          if (c.flag === 'P' && ok) paused = true;
          if (c.flag === 'R' && ok) reset = true;
        }
        if (reset) {
          for (const c of conds) c.hits = 0;
          return false;
        }
        if (paused) return false;
        let allMet = true;
        for (const c of conds) {
          if (c.flag === 'R' || c.flag === 'P') continue;
          const ok = evalOp(readOperand(c.lhs, wram, this.prevWram), c.op, readOperand(c.rhs, wram, this.prevWram));
          if (c.targetHits > 0) {
            if (ok && c.hits < c.targetHits) c.hits++;
            if (c.hits < c.targetHits) allMet = false;
          } else if (!ok) {
            allMet = false;
          }
        }
        return allMet;
      };

      const coreOk = evalGroup(ach.groups[0]);
      let altsOk = true;
      if (ach.groups.length > 1) {
        altsOk = false;
        for (let i = 1; i < ach.groups.length; i++) {
          if (evalGroup(ach.groups[i])) { altsOk = true; break; }
        }
      }

      if (coreOk && altsOk) {
        ach.unlocked = true;
        ach.groups = null;
        awardRetroAchievement(this.user, this.token, ach.id);
        this.onUnlock?.(ach);
      }
    }

    this.prevWram.set(wram);
  }
}
