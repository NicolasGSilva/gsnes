// GSNES IndexedDB Persistence Layer (Profiles, Games, ROMs, Covers, SRAM, Save States)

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

export const db = {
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
    return tx('profiles', 'readwrite', (s) => s.put(profile));
  },

  async deleteProfile(id) {
    return tx('profiles', 'readwrite', (s) => s.delete(id));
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
    return next;
  },

  // Battery SRAM per profile + game
  async getSram(profileId, gameId) {
    return tx('sram', 'readonly', (s) => s.get(`${profileId}:${gameId}`));
  },

  async saveSram(profileId, gameId, bytes) {
    return tx('sram', 'readwrite', (s) => s.put(bytes, `${profileId}:${gameId}`));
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
  }
};
