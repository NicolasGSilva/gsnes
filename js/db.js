// GSNES IndexedDB + Native Android Persistent Storage Mirror
// Prevents data loss when Android/browser clears WebView cache!

import { folderManager, uint8ToBase64, base64ToUint8 } from './folder.js';

const DB_NAME = 'gsnes_db_v1';
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('profiles')) db.createObjectStore('profiles', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('roms')) db.createObjectStore('roms');
      if (!db.objectStoreNames.contains('userGames')) db.createObjectStore('userGames', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('sram')) db.createObjectStore('sram');
      if (!db.objectStoreNames.contains('states')) db.createObjectStore('states', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    if (req && typeof req.onsuccess !== 'undefined') {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } else {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    }
  });
}

let mirrorTimer = null;
function scheduleNativeMirror() {
  if (folderManager.mode !== 'android') return;
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(async () => {
    try {
      const profiles = await tx('profiles', 'readonly', (s) => s.getAll());
      const userGames = await tx('userGames', 'readonly', (s) => s.getAll());
      await folderManager.saveAppData('gsnes_meta.json', { profiles, userGames, savedAt: Date.now() });
    } catch (_) {}
  }, 600);
}

export const db = {
  async initPersistence() {
    await folderManager.requestPersistentStorage();
    // If IndexedDB was wiped by Android cache cleaner, restore profiles & userGames from native persistent dir!
    if (folderManager.mode === 'android') {
      try {
        const curProfiles = await tx('profiles', 'readonly', (s) => s.getAll());
        if (curProfiles.length === 0) {
          const saved = await folderManager.loadAppData('gsnes_meta.json');
          if (saved?.profiles?.length) {
            for (const p of saved.profiles) await tx('profiles', 'readwrite', (s) => s.put(p));
          }
          if (saved?.userGames?.length) {
            for (const ug of saved.userGames) await tx('userGames', 'readwrite', (s) => s.put(ug));
          }
        }
      } catch (_) {}
    }
  },

  // Profiles
  async getProfiles() {
    const list = await tx('profiles', 'readonly', (s) => s.getAll());
    if (list.length === 0) {
      const def = {
        id: 'p_default',
        name: 'Jogador 1',
        avatar: '🎮',
        accent: '#22c55e',
        createdAt: Date.now(),
        settings: {
          theme: 'aurora360',
          filter: 'sharp',
          aspect: '4:3',
          autoRun: false,
          comboBtn: true,
          showTouch: true,
          haptic: true,
          showFps: false,
          uiSounds: true,
          muted: false,
          touchLayouts: {}
        }
      };
      await this.saveProfile(def);
      return [def];
    }
    return list.sort((a, b) => a.createdAt - b.createdAt);
  },

  async saveProfile(profile) {
    const r = await tx('profiles', 'readwrite', (s) => s.put(profile));
    scheduleNativeMirror();
    return r;
  },

  async deleteProfile(id) {
    const r = await tx('profiles', 'readwrite', (s) => s.delete(id));
    scheduleNativeMirror();
    return r;
  },

  // Games & ROMs
  async getGames() {
    const list = await tx('games', 'readonly', (s) => s.getAll());
    return list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  },

  async saveGame(game, romBytes = null) {
    await tx('games', 'readwrite', (s) => s.put(game));
    if (romBytes) {
      await tx('roms', 'readwrite', (s) => s.put(romBytes, game.id));
    }
  },

  async getRom(gameId) {
    return tx('roms', 'readonly', (s) => s.get(gameId));
  },

  async deleteGame(gameId) {
    await tx('games', 'readwrite', (s) => s.delete(gameId));
    await tx('roms', 'readwrite', (s) => s.delete(gameId));
  },

  // Per-profile game metadata (favorites, play time, last played)
  async getUserGames(profileId) {
    const all = await tx('userGames', 'readonly', (s) => s.getAll());
    const map = {};
    for (const row of all) {
      if (row.profileId === profileId) map[row.gameId] = row;
    }
    return map;
  },

  async saveUserGame(profileId, gameId, patch) {
    const key = `${profileId}:${gameId}`;
    const existing = (await tx('userGames', 'readonly', (s) => s.get(key))) || {
      key,
      profileId,
      gameId,
      favorite: false,
      playTimeSec: 0,
      lastPlayed: 0
    };
    const next = { ...existing, ...patch, key, profileId, gameId };
    await tx('userGames', 'readwrite', (s) => s.put(next));
    scheduleNativeMirror();
    return next;
  },

  // Battery SRAM per profile + game (mirrored to native Android folder!)
  async getSram(profileId, gameId) {
    const local = await tx('sram', 'readonly', (s) => s.get(`${profileId}:${gameId}`));
    if (local && local.length > 0) return local;
    if (folderManager.mode === 'android') {
      const saved = await folderManager.loadAppData(`sram_${profileId}_${gameId}.json`);
      if (saved?.b64) {
        const bytes = base64ToUint8(saved.b64);
        await tx('sram', 'readwrite', (s) => s.put(bytes, `${profileId}:${gameId}`));
        return bytes;
      }
    }
    return null;
  },

  async saveSram(profileId, gameId, bytes) {
    await tx('sram', 'readwrite', (s) => s.put(bytes, `${profileId}:${gameId}`));
    if (folderManager.mode === 'android' && bytes && bytes.length > 0) {
      folderManager.saveAppData(`sram_${profileId}_${gameId}.json`, { b64: uint8ToBase64(bytes) }).catch(() => {});
    }
  },

  // Save States (slot 0 = Quick Resume Auto-Save, slots 1..6 = manual slots)
  async getStates(profileId, gameId) {
    const all = await tx('states', 'readonly', (s) => s.getAll());
    const prefix = `${profileId}:${gameId}:`;
    const map = {};
    for (const st of all) {
      if (st.key.startsWith(prefix)) map[st.slot] = st;
    }
    return map;
  },

  async saveState(profileId, gameId, slot, data, thumb) {
    const key = `${profileId}:${gameId}:${slot}`;
    const rec = { key, profileId, gameId, slot, data, thumb, savedAt: Date.now() };
    await tx('states', 'readwrite', (s) => s.put(rec));
    return rec;
  },

  async deleteState(profileId, gameId, slot) {
    return tx('states', 'readwrite', (s) => s.delete(`${profileId}:${gameId}:${slot}`));
  },

  // Full JSON Backup / Restore (profiles + favorites + SRAM saves)
  async exportBackup() {
    const profiles = await tx('profiles', 'readonly', (s) => s.getAll());
    const userGames = await tx('userGames', 'readonly', (s) => s.getAll());
    const dbInst = await openDB();
    const sramMap = {};
    await new Promise((resolve) => {
      const t = dbInst.transaction('sram', 'readonly');
      const req = t.objectStore('sram').openCursor();
      req.onsuccess = (e) => {
        const cur = e.target.result;
        if (cur) {
          if (cur.value && cur.value.length) sramMap[cur.key] = uint8ToBase64(cur.value);
          cur.continue();
        } else resolve();
      };
      req.onerror = () => resolve();
    });
    return { app: 'GSNES', version: '1.0.0', exportedAt: Date.now(), profiles, userGames, sram: sramMap };
  },

  async importBackup(data) {
    if (!data || data.app !== 'GSNES') throw new Error('Arquivo de backup GSNES inválido.');
    for (const p of (data.profiles || [])) await tx('profiles', 'readwrite', (s) => s.put(p));
    for (const ug of (data.userGames || [])) await tx('userGames', 'readwrite', (s) => s.put(ug));
    for (const [k, b64] of Object.entries(data.sram || {})) {
      await tx('sram', 'readwrite', (s) => s.put(base64ToUint8(b64), k));
    }
    scheduleNativeMirror();
  }
};
