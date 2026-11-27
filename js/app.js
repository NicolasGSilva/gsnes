// GSNES Main Application Controller (Phase 1: Profiles + Aurora 360 + Snes9x WASM + Guide Menu)

import { db } from './db.js';
import { parseRomFile, crc32Hex } from './rom.js';
import { scrapeGameMetadata } from './scraper.js';
import { sfx } from './sfx.js';
import { applyPatchFile } from './patcher.js';
import { folderManager } from './folder.js';
import { GsnesEmulator } from './emu.js';
import { InputController } from './controls.js';

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

const AVATARS = ['🎮', '🍄', '⭐', '🔥', '🦖', '🦊', '👾', '🏆', '💎', '⚡', '🌸', '🐱'];

const state = {
  screen: 'profiles', // profiles | dash | play
  profiles: [],
  activeProfile: null,
  games: [],
  userGames: {},
  filter: 'all', // all | recent | fav
  selectedIdx: 0,
  playingGame: null,
  wakeLock: null
};

// DOM refs
const $ = (id) => document.getElementById(id);
const screenProfiles = $('screenProfiles');
const screenDash = $('screenDash');
const screenPlay = $('screenPlay');
const toastEl = $('toast');

let toastTimer = null;
function showToast(msg, ms = 2400) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function formatPlayTime(sec) {
  if (!sec || sec < 60) return '< 1 min';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

function showScreen(name) {
  state.screen = name;
  screenProfiles.classList.toggle('hidden', name !== 'profiles');
  screenDash.classList.toggle('hidden', name !== 'dash');
  screenPlay.classList.toggle('hidden', name !== 'play');
  input.inGame = (name === 'play' && $('guideOverlay').classList.contains('hidden'));
}

// Clock
function updateClock() {
  const d = new Date();
  $('dashClock').textContent = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
updateClock();
setInterval(updateClock, 15000);

// Wake Lock while playing
async function acquireWakeLock() {
  try {
    if ('wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
    }
  } catch (_) {}
}
function releaseWakeLock() {
  if (state.wakeLock) { state.wakeLock.release().catch(() => {}); state.wakeLock = null; }
}

// =========================================================================
// EMULATOR & INPUT CONTROLLER
// =========================================================================
const emu = new GsnesEmulator($('emuCanvas'), async (secs) => {
  if (!state.activeProfile || !state.playingGame) return;
  const cur = state.userGames[state.playingGame.id] || { playTimeSec: 0 };
  const next = await db.saveUserGame(state.activeProfile.id, state.playingGame.id, {
    playTimeSec: (cur.playTimeSec || 0) + secs,
    lastPlayed: Date.now()
  });
  state.userGames[state.playingGame.id] = next;
});

const input = new InputController({
  onMaskChange: (mask) => emu.setInput(mask),
  onNav: (dir) => handleDashNav(dir),
  onGuide: () => toggleGuideMenu(),
  onRewind: (active) => {
    emu.rewinding = active;
    $('btnRewind').classList.toggle('active', active);
  },
  onFastForward: (active) => {
    emu.fastForward = active ? 2 : 1;
    $('btnFastFwd').textContent = `${emu.fastForward}x`;
    $('btnFastFwd').classList.toggle('active', active);
  }
});

// =========================================================================
// SCREEN 1: PROFILES
// =========================================================================
function renderProfiles() {
  const grid = $('profileGrid');
  grid.innerHTML = '';

  state.profiles.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'profile-card';
    card.innerHTML = `
      <div class="profile-avatar" style="border-color:${p.accent || '#22c55e'}">${p.avatar || '🎮'}</div>
      <div class="profile-name">${p.name}</div>
      <div class="profile-meta">Entrar no GSNES</div>
    `;
    card.addEventListener('click', () => selectProfile(p));
    grid.appendChild(card);
  });

  const add = document.createElement('div');
  add.className = 'profile-card profile-add';
  add.innerHTML = `
    <div class="profile-avatar">+</div>
    <div class="profile-name">Novo Perfil</div>
    <div class="profile-meta">Saves separados</div>
  `;
  add.addEventListener('click', openNewProfileModal);
  grid.appendChild(add);
}

let chosenAvatar = AVATARS[0];
function openNewProfileModal() {
  sfx.play('select');
  $('inpProfileName').value = '';
  const picker = $('avatarPicker');
  picker.innerHTML = '';
  chosenAvatar = AVATARS[0];
  AVATARS.forEach((av, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar-opt' + (idx === 0 ? ' selected' : '');
    b.textContent = av;
    b.addEventListener('click', () => {
      chosenAvatar = av;
      picker.querySelectorAll('.avatar-opt').forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
      sfx.play('move');
    });
    picker.appendChild(b);
  });
  $('modalProfile').classList.remove('hidden');
  setTimeout(() => $('inpProfileName').focus(), 50);
}

$('btnCancelProfile').addEventListener('click', () => {
  sfx.play('back');
  $('modalProfile').classList.add('hidden');
});

$('btnSaveProfile').addEventListener('click', async () => {
  const name = $('inpProfileName').value.trim();
  if (!name) return;
  const p = {
    id: 'p_' + Date.now(),
    name,
    avatar: chosenAvatar,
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
  await db.saveProfile(p);
  state.profiles = await db.getProfiles();
  $('modalProfile').classList.add('hidden');
  sfx.play('boot');
  renderProfiles();
});

async function selectProfile(profile) {
  sfx.play('boot');
  state.activeProfile = profile;
  $('dashUserAv').textContent = profile.avatar || '🎮';
  $('dashUserName').textContent = profile.name;
  applyProfileSettings();

  state.games = await db.getGames();
  state.userGames = await db.getUserGames(profile.id);
  state.selectedIdx = 0;
  showScreen('dash');
  renderDashboard();

  // Show Folder button on Android APK and Desktop Chrome/Edge
  if (folderManager.hasFolderSupport()) {
    const bf = $('btnFolder');
    bf.classList.remove('hidden');
    bf.textContent = folderManager.folderName ? `Escanear (${folderManager.folderName})` : 'Pasta de Jogos';
    if (folderManager.mode === 'android' && folderManager.folderName) {
      scanLinkedFolder(true);
    }
  }
  refreshMissingCovers();
}

async function refreshMissingCovers() {
  const missing = state.games.filter((g) => !g.boxart);
  if (missing.length === 0) return;
  let updated = false;
  for (const g of missing) {
    try {
      const fresh = await scrapeGameMetadata(g);
      if (fresh.boxart || fresh.snap) {
        const merged = { ...g, boxart: fresh.boxart || g.boxart, snap: fresh.snap || g.snap };
        await db.saveGame(merged, null);
        updated = true;
      }
    } catch (_) {}
  }
  if (updated) {
    state.games = await db.getGames();
    if (state.screen === 'dash') renderDashboard();
  }
}

function getOrientKey() {
  return window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
}

const THEMES = [
  { id: 'aurora360', name: 'Aurora 360', short: '360', color: '#22c55e', desc: 'Carrossel 3D Cover Flow estilo Xbox 360 desbloqueado + sons metálicos' },
  { id: 'switch', name: 'Switch', short: 'SW', color: '#00d4ff', desc: 'Capas quadradas limpas, destaque ciano e cliques rápidos estilo Nintendo' },
  { id: 'ps5', name: 'PS5', short: 'PS5', color: '#3b82f6', desc: 'Barra superior compacta, arte em tela cheia cinematográfica e sons suaves' },
  { id: 'steamdeck', name: 'Steam Deck', short: 'SD', color: '#1a9fff', desc: 'Cartões widescreen Big Picture com painel de informações e sons táteis' },
  { id: 'xboxseries', name: 'Xbox Series', short: 'XSX', color: '#107c10', desc: 'Bloco principal destacado na base + Menu Guia em gaveta lateral esquerda' }
];

function openThemeModal() {
  sfx.play('select');
  const cur = state.activeProfile?.settings?.theme || 'aurora360';
  const grid = $('themeGrid');
  grid.innerHTML = '';
  THEMES.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-opt' + (t.id === cur ? ' selected' : '');
    btn.innerHTML = `
      <div class="theme-swatch" style="background:${t.color}">${t.short}</div>
      <div class="theme-meta">
        <strong>${t.name}</strong>
        <small>${t.desc}</small>
      </div>
    `;
    btn.addEventListener('click', async () => {
      await patchSettings({ theme: t.id });
      sfx.play('boot');
      grid.querySelectorAll('.theme-opt').forEach((x) => x.classList.remove('selected'));
      btn.classList.add('selected');
      showToast(`Interface alterada para ${t.name}!`);
    });
    grid.appendChild(btn);
  });
  $('modalTheme').classList.remove('hidden');
}

$('btnOpenTheme').addEventListener('click', openThemeModal);
$('btnGuideTheme').addEventListener('click', openThemeModal);
$('btnCloseTheme').addEventListener('click', () => {
  sfx.play('back');
  $('modalTheme').classList.add('hidden');
});

function applyProfileSettings() {
  const s = state.activeProfile?.settings || {};
  const themeId = s.theme || 'aurora360';
  const themeObj = THEMES.find((t) => t.id === themeId) || THEMES[0];
  document.body.dataset.theme = themeId;
  sfx.theme = themeId;
  $('btnOpenTheme').textContent = `Tema: ${themeObj.name}`;
  $('btnGuideTheme').textContent = themeObj.name;

  sfx.enabled = s.uiSounds !== false;
  emu.setFilter(s.filter || 'sharp');
  emu.setAspect(s.aspect || '4:3');
  emu.setMuted(!!s.muted);
  input.autoRun = !!s.autoRun;

  const cv = $('emuCanvas');
  cv.classList.toggle('aspect-wide', s.aspect === 'wide');
  cv.classList.toggle('aspect-full', s.aspect === 'full');
  cv.classList.toggle('filter-smooth', s.filter === 'smooth');
  $('crtOverlay').classList.toggle('active', s.filter === 'crt');
  $('btnComboYB').classList.toggle('hidden', s.comboBtn === false);

  const lay = s.touchLayouts?.[getOrientKey()];
  input.applyTouchLayout(lay);
  $('rngScale').value = String(lay?.scale ?? 1);
  $('rngOpacity').value = String(lay?.opacity ?? 0.82);

  // Sync Guide Menu buttons
  document.querySelectorAll('#segFilter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (s.filter || 'sharp')));
  document.querySelectorAll('#segAspect .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (s.aspect || '4:3')));
  $('btnAutoRun').textContent = s.autoRun ? 'ON' : 'OFF';
  $('btnAutoRun').classList.toggle('active', !!s.autoRun);
  $('btnComboToggle').textContent = s.comboBtn === false ? 'OFF' : 'ON';
  $('btnComboToggle').classList.toggle('active', s.comboBtn !== false);
  $('btnMuteGame').textContent = s.muted ? 'OFF' : 'ON';
  $('btnMuteGame').classList.toggle('active', !s.muted);
}

window.addEventListener('resize', () => {
  if (state.activeProfile) {
    const lay = state.activeProfile.settings?.touchLayouts?.[getOrientKey()];
    input.applyTouchLayout(lay);
  }
});

// =========================================================================
// SCREEN 2: AURORA 360 DASHBOARD
// =========================================================================
function getFilteredGames() {
  const list = [...state.games];
  if (state.filter === 'fav') {
    return list.filter((g) => state.userGames[g.id]?.favorite);
  }
  if (state.filter === 'recent') {
    return list
      .filter((g) => (state.userGames[g.id]?.lastPlayed || 0) > 0)
      .sort((a, b) => (state.userGames[b.id]?.lastPlayed || 0) - (state.userGames[a.id]?.lastPlayed || 0));
  }
  return list;
}

function renderDashboard() {
  const games = getFilteredGames();
  const track = $('coverflowTrack');
  const empty = $('emptyLibrary');
  const dock = $('detailsDock');

  track.innerHTML = '';
  if (games.length === 0) {
    empty.classList.remove('hidden');
    dock.classList.add('hidden');
    $('dashBackdrop').style.backgroundImage = '';
    return;
  }

  empty.classList.add('hidden');
  dock.classList.remove('hidden');
  if (state.selectedIdx >= games.length) state.selectedIdx = games.length - 1;
  if (state.selectedIdx < 0) state.selectedIdx = 0;

  games.forEach((g, idx) => {
    const ug = state.userGames[g.id] || {};
    const tile = document.createElement('div');
    tile.className = 'game-tile' + (idx === state.selectedIdx ? ' selected' : '');
    tile.dataset.idx = String(idx);
    tile.innerHTML = `
      <div class="tile-art">
        ${g.boxart ? `<img src="${g.boxart}" alt="${g.title}" loading="lazy" />` : `<div class="tile-fallback">${g.title}</div>`}
        ${ug.favorite ? '<span class="tile-fav">&#9733;</span>' : ''}
      </div>
      <div class="tile-label">${g.title}</div>
    `;
    tile.addEventListener('click', () => {
      if (state.selectedIdx === idx) {
        launchGame(g);
      } else {
        selectGameIndex(idx);
      }
    });
    track.appendChild(tile);
  });

  updateSelectedDetails(games[state.selectedIdx], false);
}

function selectGameIndex(idx, playSound = true) {
  const games = getFilteredGames();
  if (games.length === 0) return;
  const clamped = Math.max(0, Math.min(games.length - 1, idx));
  if (clamped !== state.selectedIdx && playSound) sfx.play('move');
  state.selectedIdx = clamped;

  const track = $('coverflowTrack');
  track.querySelectorAll('.game-tile').forEach((el, i) => {
    const sel = i === clamped;
    el.classList.toggle('selected', sel);
    if (sel) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });
  updateSelectedDetails(games[clamped], true);
}

function updateSelectedDetails(game) {
  if (!game) return;
  const ug = state.userGames[game.id] || {};
  $('detTitle').textContent = game.title;
  $('detSummary').textContent = game.summary || '';
  $('detChips').innerHTML = `
    <span class="chip">${game.year || 'SNES'}</span>
    <span class="chip">${game.developer || 'Nintendo'}</span>
    <span class="chip">${game.genre || 'Clássico'}</span>
    <span class="chip">${game.region || 'USA'}</span>
    <span class="chip">Jogado: ${formatPlayTime(ug.playTimeSec)}</span>
  `;
  $('btnFavGame').innerHTML = ug.favorite ? '&#9733; Favoritado' : '&#9734; Favoritar';
  const bg = game.snap || game.boxart;
  $('dashBackdrop').style.backgroundImage = bg ? `url("${bg}")` : '';
}

function handleDashNav(dir) {
  if (state.screen === 'profiles') {
    if (dir === 'ok' && state.profiles[0]) selectProfile(state.profiles[0]);
    return;
  }
  if (state.screen === 'dash') {
    const games = getFilteredGames();
    if (dir === 'left') selectGameIndex(state.selectedIdx - 1);
    else if (dir === 'right') selectGameIndex(state.selectedIdx + 1);
    else if (dir === 'ok' && games[state.selectedIdx]) launchGame(games[state.selectedIdx]);
    else if (dir === 'back') { sfx.play('back'); showScreen('profiles'); }
  }
}

// Filter tabs
document.querySelectorAll('.ftab').forEach((btn) => {
  btn.addEventListener('click', () => {
    sfx.play('move');
    state.filter = btn.dataset.filter;
    state.selectedIdx = 0;
    document.querySelectorAll('.ftab').forEach((b) => b.classList.toggle('active', b === btn));
    renderDashboard();
  });
});

$('btnSwitchUser').addEventListener('click', () => {
  sfx.play('back');
  showScreen('profiles');
});

// ROM Importer (supports multiple .sfc / .smc / .zip at once!)
async function importRomFiles(files, copyToFolder = false) {
  if (!files || files.length === 0) return;
  let added = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    showToast(`Importando (${i + 1}/${files.length}): ${f.name}...`, 6000);
    try {
      const parsed = await parseRomFile(f);
      showToast(`Buscando capa e dados: ${parsed.internalTitle || f.name}...`, 6000);
      const meta = await scrapeGameMetadata(parsed);
      await db.saveGame(meta, parsed.bytes);
      if (copyToFolder && folderManager.hasFolderSupport() && (folderManager.pcDirHandle || folderManager.folderName)) {
        try { await folderManager.storeInFolder(f, false); } catch (_) {}
      }
      added++;
    } catch (err) {
      showToast(`Erro em ${f.name}: ${err.message}`, 4000);
    }
  }
  if (added > 0) {
    sfx.play('select');
    state.games = await db.getGames();
    state.filter = 'all';
    document.querySelectorAll('.ftab').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
    renderDashboard();
    showToast(`${added} jogo(s) adicionado(s) à biblioteca GSNES!`, 2600);
  }
}

$('btnAddRom').addEventListener('click', () => $('romFileInput').click());
$('btnEmptyAdd').addEventListener('click', () => $('romFileInput').click());
$('romFileInput').addEventListener('change', (e) => {
  importRomFiles(e.target.files, true);
  e.target.value = '';
});

$('btnPlayGame').addEventListener('click', () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (g) launchGame(g);
});

$('btnFavGame').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g || !state.activeProfile) return;
  const cur = state.userGames[g.id] || {};
  const next = await db.saveUserGame(state.activeProfile.id, g.id, { favorite: !cur.favorite });
  state.userGames[g.id] = next;
  sfx.play('select');
  renderDashboard();
});

$('btnDelGame').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g) return;
  if (!confirm(`Remover "${g.title}" da biblioteca GSNES?`)) return;
  await db.deleteGame(g.id);
  state.games = await db.getGames();
  sfx.play('back');
  renderDashboard();
  showToast('Jogo removido da biblioteca.');
});

// =========================================================================
// SCREEN 3: LAUNCH GAME + GUIDE MENU + TOUCH EDITOR
// =========================================================================
async function launchGame(game) {
  sfx.play('select');
  showToast(`Carregando ${game.title}...`, 4000);
  try {
    const romBytes = await db.getRom(game.id);
    if (!romBytes) throw new Error('ROM não encontrada no armazenamento local.');
    state.playingGame = game;
    $('guideGameTitle').textContent = game.title;
    showScreen('play');
    applyProfileSettings();

    // Auto-show touch controls on touch devices, allow toggle on desktop
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    $('touchOverlay').classList.toggle('hidden-touch', !isTouch);

    await emu.loadGame(state.activeProfile.id, game.id, romBytes, true);
    const next = await db.saveUserGame(state.activeProfile.id, game.id, { lastPlayed: Date.now() });
    state.userGames[game.id] = next;
    acquireWakeLock();
  } catch (err) {
    showToast(err.message || String(err), 4000);
    showScreen('dash');
  }
}

async function renderStatesGrid() {
  const grid = $('statesGrid');
  grid.innerHTML = '';
  const states = await db.getStates(state.activeProfile.id, state.playingGame.id);

  for (let slot = 1; slot <= 6; slot++) {
    const st = states[slot];
    const card = document.createElement('div');
    card.className = 'state-slot';
    card.innerHTML = `
      <div class="state-thumb">
        ${st?.thumb ? `<img src="${st.thumb}" alt="Slot ${slot}" />` : `<span>Slot ${slot}</span>`}
      </div>
      <div class="state-btns">
        <button type="button" data-act="save">Salvar</button>
        <button type="button" data-act="load" ${st ? '' : 'disabled'}>Carregar</button>
      </div>
    `;
    card.querySelector('[data-act="save"]').addEventListener('click', async () => {
      await emu.saveStateSlot(slot);
      sfx.play('save');
      showToast(`Estado salvo no Slot ${slot}!`);
      renderStatesGrid();
    });
    card.querySelector('[data-act="load"]').addEventListener('click', async () => {
      const ok = await emu.loadStateSlot(slot);
      if (ok) {
        sfx.play('load');
        toggleGuideMenu(false);
        showToast(`Slot ${slot} carregado!`);
      }
    });
    grid.appendChild(card);
  }
}

function toggleGuideMenu(forceOpen = null) {
  const overlay = $('guideOverlay');
  const open = forceOpen !== null ? forceOpen : overlay.classList.contains('hidden');
  if (open) {
    sfx.play('guide');
    emu.setPaused(true);
    input.inGame = false;
    overlay.classList.remove('hidden');
    renderStatesGrid();
  } else {
    sfx.play('back');
    overlay.classList.add('hidden');
    emu.setPaused(false);
    input.inGame = true;
  }
}

$('btnGuide').addEventListener('click', () => toggleGuideMenu(true));
$('btnGuideClose').addEventListener('click', () => toggleGuideMenu(false));
$('btnToggleTouch').addEventListener('click', () => $('touchOverlay').classList.toggle('hidden-touch'));

// Rewind & Fast-Forward HUD buttons
$('btnRewind').addEventListener('pointerdown', (e) => { e.preventDefault(); emu.rewinding = true; $('btnRewind').classList.add('active'); });
const stopRew = () => { emu.rewinding = false; $('btnRewind').classList.remove('active'); };
$('btnRewind').addEventListener('pointerup', stopRew);
$('btnRewind').addEventListener('pointercancel', stopRew);

$('btnFastFwd').addEventListener('click', () => {
  emu.fastForward = emu.fastForward === 1 ? 2 : (emu.fastForward === 2 ? 3 : 1);
  $('btnFastFwd').textContent = `${emu.fastForward}x`;
  $('btnFastFwd').classList.toggle('active', emu.fastForward > 1);
});

// Guide Menu settings
async function patchSettings(patch) {
  state.activeProfile.settings = { ...state.activeProfile.settings, ...patch };
  await db.saveProfile(state.activeProfile);
  applyProfileSettings();
}

document.querySelectorAll('#segFilter .seg-btn').forEach((b) => {
  b.addEventListener('click', () => { sfx.play('move'); patchSettings({ filter: b.dataset.val }); });
});
document.querySelectorAll('#segAspect .seg-btn').forEach((b) => {
  b.addEventListener('click', () => { sfx.play('move'); patchSettings({ aspect: b.dataset.val }); });
});
$('btnAutoRun').addEventListener('click', () => {
  sfx.play('move');
  patchSettings({ autoRun: !state.activeProfile.settings.autoRun });
});
$('btnComboToggle').addEventListener('click', () => {
  sfx.play('move');
  patchSettings({ comboBtn: state.activeProfile.settings.comboBtn === false });
});
$('btnMuteGame').addEventListener('click', () => {
  patchSettings({ muted: !state.activeProfile.settings.muted });
});

$('btnResetGame').addEventListener('click', () => {
  emu.reset();
  toggleGuideMenu(false);
  showToast('Jogo reiniciado.');
});

$('btnExitGame').addEventListener('click', async () => {
  showToast('Salvando Quick Resume...', 2000);
  await emu.quickSaveAndPersist();
  emu.stop();
  releaseWakeLock();
  $('guideOverlay').classList.add('hidden');
  state.playingGame = null;
  showScreen('dash');
  renderDashboard();
});

// Touch Layout Editor
function saveCurrentTouchLayout() {
  const key = getOrientKey();
  const scale = parseFloat($('rngScale').value);
  const opacity = parseFloat($('rngOpacity').value);
  const layout = input.readTouchLayout(scale, opacity);
  const layouts = { ...(state.activeProfile.settings.touchLayouts || {}), [key]: layout };
  patchSettings({ touchLayouts: layouts });
}

input.initLayoutEditor(saveCurrentTouchLayout);

$('btnEditLayout').addEventListener('click', () => {
  $('guideOverlay').classList.add('hidden');
  $('touchOverlay').classList.remove('hidden-touch');
  $('touchOverlay').classList.add('editing');
  $('editorBar').classList.remove('hidden');
  input.editMode = true;
  showToast('Arraste os controles na tela para reposicionar!');
});

$('rngScale').addEventListener('input', saveCurrentTouchLayout);
$('rngOpacity').addEventListener('input', saveCurrentTouchLayout);

$('btnResetLayout').addEventListener('click', () => {
  const key = getOrientKey();
  const layouts = { ...(state.activeProfile.settings.touchLayouts || {}) };
  delete layouts[key];
  patchSettings({ touchLayouts: layouts });
  showToast('Layout dos botões restaurado.');
});

$('btnDoneLayout').addEventListener('click', () => {
  input.editMode = false;
  $('touchOverlay').classList.remove('editing');
  $('editorBar').classList.add('hidden');
  emu.setPaused(false);
  input.inGame = true;
  showToast('Layout salvo!');
});

// Quick Resume auto-save when switching apps on mobile
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.screen === 'play' && emu.running) {
    emu.quickSaveAndPersist();
  }
});

// =========================================================================
// PHASE 3: GAMES FOLDER SCANNER + IPS/BPS PATCHER + SRAM EXPORT/IMPORT
// =========================================================================
async function scanLinkedFolder(silent = false) {
  try {
    if (!silent) showToast('Escaneando pasta de jogos...', 4000);
    const files = await folderManager.scanFolder();
    const existingNames = new Set(state.games.map((g) => g.filename));
    const freshFiles = files.filter((f) => !existingNames.has(f.name));
    if (freshFiles.length > 0) {
      await importRomFiles(freshFiles);
    } else if (!silent) {
      showToast('Pasta sincronizada — nenhum jogo novo encontrado.');
    }
  } catch (err) {
    if (!silent) showToast('Erro ao escanear pasta: ' + err.message, 4000);
  }
}

$('btnFolder').addEventListener('click', async () => {
  try {
    if (folderManager.mode === 'desktop' && !folderManager.pcDirHandle) {
      const res = await folderManager.pickFolder();
      $('btnFolder').textContent = `Escanear (${res.name})`;
      await scanLinkedFolder(false);
      return;
    }
    if (folderManager.mode === 'android' && !folderManager.folderName) {
      const res = await folderManager.pickFolder();
      if (res?.name) $('btnFolder').textContent = `Escanear (${res.name})`;
      await scanLinkedFolder(false);
      return;
    }
    await scanLinkedFolder(false);
  } catch (err) {
    if (err.name !== 'AbortError') showToast(err.message || String(err), 3500);
  }
});

// IPS / BPS Patcher
$('btnPatchGame').addEventListener('click', () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g) return;
  $('patchFileInput').click();
});

$('patchFileInput').addEventListener('change', async (e) => {
  const patchFile = e.target.files[0];
  e.target.value = '';
  const g = getFilteredGames()[state.selectedIdx];
  if (!patchFile || !g) return;
  try {
    showToast(`Aplicando patch ${patchFile.name}...`, 5000);
    const romBytes = await db.getRom(g.id);
    if (!romBytes) throw new Error('ROM base não encontrada.');
    const patchedBytes = await applyPatchFile(romBytes, patchFile);
    const newId = crc32Hex(patchedBytes);
    const patchLabel = patchFile.name.replace(/\.(ips|bps)$/i, '');
    const newGame = {
      ...g,
      id: newId,
      crc: newId,
      title: `${g.title} [${patchLabel}]`,
      filename: `${patchLabel}.sfc`,
      sizeKB: Math.round(patchedBytes.length / 1024),
      addedAt: Date.now()
    };
    await db.saveGame(newGame, patchedBytes);
    if (folderManager.hasFolderSupport() && (folderManager.pcDirHandle || folderManager.folderName)) {
      try {
        await folderManager.storeInFolder(new File([patchedBytes], newGame.filename), false);
      } catch (_) {}
    }
    state.games = await db.getGames();
    sfx.play('select');
    renderDashboard();
    showToast(`Patch aplicado! "${newGame.title}" adicionado à biblioteca.`, 3200);
  } catch (err) {
    showToast('Erro ao aplicar patch: ' + err.message, 4500);
  }
});

// SRAM (.srm) Export & Import
$('btnExportSram').addEventListener('click', async () => {
  if (!state.activeProfile || !state.playingGame) return;
  await emu.saveSram();
  const sram = await db.getSram(state.activeProfile.id, state.playingGame.id);
  if (!sram || sram.length === 0) {
    showToast('Este jogo ainda não possui save (.srm).');
    return;
  }
  const blob = new Blob([sram], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${state.playingGame.title.replace(/[^a-z0-9_-]/gi, '_')}.srm`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  showToast('Save (.srm) exportado!');
});

$('btnImportSram').addEventListener('click', () => $('sramFileInput').click());
$('sramFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !state.activeProfile || !state.playingGame) return;
  const bytes = new Uint8Array(await f.arrayBuffer());
  await db.saveSram(state.activeProfile.id, state.playingGame.id, bytes);
  const romBytes = await db.getRom(state.playingGame.id);
  if (romBytes) {
    await emu.loadGame(state.activeProfile.id, state.playingGame.id, romBytes, false);
    toggleGuideMenu(false);
    showToast('Save (.srm) importado e carregado!');
  }
});

// =========================================================================
// BOOT
// =========================================================================
async function boot() {
  state.profiles = await db.getProfiles();
  renderProfiles();
  showScreen('profiles');
}

boot();
