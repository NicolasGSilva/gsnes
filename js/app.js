// GSNES Main Application Controller — Phase 4 Complete
// Profiles | 5 Console Themes | Instant Parallel Covers | Dual SNES Core | 2P Multiplayer | Button Styles & Remapper

import { db } from './db.js';
import { parseRomFile, crc32Hex } from './rom.js';
import { buildInitialMetadata, fetchCoversInParallel } from './scraper.js';
import { sfx } from './sfx.js';
import { applyPatchFile } from './patcher.js';
import { folderManager } from './folder.js';
import { GsnesEmulator } from './emu.js';
import { InputController, BTN_META, BUTTON_STYLES, DEFAULT_KB_MAP, DEFAULT_GP_MAP } from './controls.js';

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

const AVATARS = ['🎮', '🍄', '⭐', '🔥', '🦖', '🦊', '👾', '🏆', '💎', '⚡', '🌸', '🐱'];

const THEMES = [
  { id: 'aurora360', name: 'Aurora 360', short: '360', color: '#22c55e', desc: 'Carrossel 3D Cover Flow estilo Xbox 360 desbloqueado + sons metálicos' },
  { id: 'switch', name: 'Switch', short: 'SW', color: '#00d4ff', desc: 'Capas quadradas limpas, destaque ciano e cliques rápidos estilo Nintendo' },
  { id: 'ps5', name: 'PS5', short: 'PS5', color: '#3b82f6', desc: 'Barra superior compacta, arte em tela cheia cinematográfica e sons suaves' },
  { id: 'steamdeck', name: 'Steam Deck', short: 'SD', color: '#1a9fff', desc: 'Cartões widescreen Big Picture com painel de informações e sons táteis' },
  { id: 'xboxseries', name: 'Xbox Series', short: 'XSX', color: '#107c10', desc: 'Bloco principal destacado na base + Menu Guia em gaveta lateral esquerda' }
];

const state = {
  screen: 'profiles',
  profiles: [],
  activeProfile: null,
  games: [],
  userGames: {},
  filter: 'all',
  sort: 'az',
  search: '',
  selectedIdx: 0,
  playingGame: null,
  remapMode: 'kb',
  wakeLock: null
};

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
  if (!sec || sec < 60) return '< 1m';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function showScreen(name) {
  state.screen = name;
  screenProfiles.classList.toggle('hidden', name !== 'profiles');
  screenDash.classList.toggle('hidden', name !== 'dash');
  screenPlay.classList.toggle('hidden', name !== 'play');
  input.inGame = (name === 'play' && $('guideOverlay').classList.contains('hidden'));
}

function updateClock() {
  $('dashClock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
updateClock();
setInterval(updateClock, 15000);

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
  onMaskChange: (port, mask) => emu.setInput(port, mask),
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
  },
  onPadCountChange: (count) => {
    const badge = $('padBadge');
    badge.classList.toggle('hidden', count === 0);
    badge.textContent = count >= 2 ? '🎮 2P Local' : '🎮 1P BT';
    if (count >= 2) showToast('2 controles conectados! Modo 2 Jogadores ativo.');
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

$('btnCancelProfile').addEventListener('click', () => { sfx.play('back'); $('modalProfile').classList.add('hidden'); });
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
      btnStyle: 'nintendo',
      core: 'snes9x2010',
      filter: 'sharp',
      aspect: '4:3',
      autoRun: false,
      comboBtn: true,
      uiSounds: true,
      muted: false,
      kbMap: { ...DEFAULT_KB_MAP },
      gpMap: { ...DEFAULT_GP_MAP },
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

  if (folderManager.hasFolderSupport()) {
    $('btnFolder').classList.remove('hidden');
    $('btnFolderLabel').textContent = folderManager.folderName ? `Escanear Pasta (${folderManager.folderName})` : 'Vincular Pasta de Jogos';
    if (folderManager.mode === 'android' && folderManager.folderName) {
      scanLinkedFolder(true);
    }
  }
  runParallelCoverSync();
}

function getOrientKey() {
  return window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
}

function applyProfileSettings() {
  const s = state.activeProfile?.settings || {};
  const themeId = s.theme || 'aurora360';
  const themeObj = THEMES.find((t) => t.id === themeId) || THEMES[0];
  document.body.dataset.theme = themeId;
  sfx.theme = themeId;
  $('lblCurrentTheme').textContent = themeObj.name;
  $('btnGuideTheme').textContent = themeObj.name;

  const btnStyle = s.btnStyle || 'nintendo';
  const styleObj = BUTTON_STYLES[btnStyle] || BUTTON_STYLES.nintendo;
  input.applyButtonStyle(btnStyle);
  input.setMappings(s.kbMap, s.gpMap);
  $('lblCurrentBtnStyle').textContent = styleObj.label;
  $('btnGuideControls').textContent = styleObj.label;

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
  $('rngOpacity').value = String(lay?.opacity ?? 0.85);

  const activeCore = state.playingGame?.core || s.core || 'snes9x2010';
  document.querySelectorAll('#segCore .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === activeCore));
  document.querySelectorAll('#segFilter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (s.filter || 'sharp')));
  document.querySelectorAll('#segAspect .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (s.aspect || '4:3')));
  document.querySelectorAll('#segBtnStyle .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === btnStyle));
  $('btnAutoRun').textContent = s.autoRun ? 'ON' : 'OFF';
  $('btnAutoRun').classList.toggle('active', !!s.autoRun);
  $('btnComboToggle').textContent = s.comboBtn === false ? 'OFF' : 'ON';
  $('btnComboToggle').classList.toggle('active', s.comboBtn !== false);
  $('btnMuteGame').textContent = s.muted ? 'OFF' : 'ON';
  $('btnMuteGame').classList.toggle('active', !s.muted);
}

window.addEventListener('resize', () => {
  if (state.activeProfile) {
    input.applyTouchLayout(state.activeProfile.settings?.touchLayouts?.[getOrientKey()]);
  }
});

async function patchSettings(patch) {
  state.activeProfile.settings = { ...state.activeProfile.settings, ...patch };
  await db.saveProfile(state.activeProfile);
  applyProfileSettings();
}

// =========================================================================
// FAST PARALLEL BACKGROUND COVER SYNC
// =========================================================================
let syncingCovers = false;
async function runParallelCoverSync() {
  if (syncingCovers) return;
  const missing = state.games.filter((g) => !g.boxart);
  if (missing.length === 0) return;
  syncingCovers = true;
  try {
    await fetchCoversInParallel(missing, async (game, boxart, snap) => {
      const merged = { ...game, boxart: boxart || game.boxart, snap: snap || game.snap };
      await db.saveGame(merged, null);
      const idx = state.games.findIndex((x) => x.id === game.id);
      if (idx >= 0) state.games[idx] = merged;
      if (state.screen === 'dash') {
        // Update tile artwork live without jarring scroll reset
        const tile = document.querySelector(`.game-tile[data-id="${game.id}"] .tile-art`);
        if (tile && merged.boxart) {
          const favHtml = state.userGames[game.id]?.favorite ? '<span class="tile-fav">&#9733;</span>' : '';
          tile.innerHTML = `<img src="${merged.boxart}" alt="${merged.title}" />${favHtml}`;
        }
        const cur = getFilteredGames()[state.selectedIdx];
        if (cur && cur.id === game.id) updateSelectedDetails(merged);
      }
    }, 6);
  } finally {
    syncingCovers = false;
  }
}

// =========================================================================
// SCREEN 2: MULTI-THEME DASHBOARD & ACTIONS MENU
// =========================================================================
function getFilteredGames() {
  let list = [...state.games];
  if (state.search) {
    const q = state.search.toLowerCase();
    list = list.filter((g) => (g.title || '').toLowerCase().includes(q) || (g.genre || '').toLowerCase().includes(q));
  }
  if (state.filter === 'fav') {
    list = list.filter((g) => state.userGames[g.id]?.favorite);
  } else if (state.filter === 'recent') {
    list = list.filter((g) => (state.userGames[g.id]?.lastPlayed || 0) > 0);
  }

  if (state.sort === 'recent' || state.filter === 'recent') {
    list.sort((a, b) => (state.userGames[b.id]?.lastPlayed || 0) - (state.userGames[a.id]?.lastPlayed || 0));
  } else if (state.sort === 'most') {
    list.sort((a, b) => (state.userGames[b.id]?.playTimeSec || 0) - (state.userGames[a.id]?.playTimeSec || 0));
  } else {
    list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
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
    tile.dataset.id = g.id;
    tile.innerHTML = `
      <div class="tile-art">
        ${g.boxart ? `<img src="${g.boxart}" alt="${g.title}" loading="lazy" />` : `<div class="tile-fallback">${g.title}</div>`}
        ${ug.favorite ? '<span class="tile-fav">&#9733;</span>' : ''}
      </div>
      <div class="tile-label">${g.title}</div>
    `;
    tile.addEventListener('click', () => {
      if (state.selectedIdx === idx) launchGame(g);
      else selectGameIndex(idx);
    });
    track.appendChild(tile);
  });

  updateSelectedDetails(games[state.selectedIdx]);
}

function selectGameIndex(idx, playSound = true) {
  const games = getFilteredGames();
  if (games.length === 0) return;
  const clamped = Math.max(0, Math.min(games.length - 1, idx));
  if (clamped !== state.selectedIdx && playSound) sfx.play('move');
  state.selectedIdx = clamped;

  $('coverflowTrack').querySelectorAll('.game-tile').forEach((el, i) => {
    const sel = i === clamped;
    el.classList.toggle('selected', sel);
    if (sel) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });
  updateSelectedDetails(games[clamped]);
}

function updateSelectedDetails(game) {
  if (!game) return;
  const ug = state.userGames[game.id] || {};
  $('detTitle').textContent = game.title;
  $('detSummary').textContent = game.summary || '';
  const coreLabel = (game.core || state.activeProfile?.settings?.core) === 'snes9x163' ? '1.63 HD' : 'Leve';
  $('detChips').innerHTML = `
    <span class="chip">${game.year || 'SNES'}</span>
    <span class="chip">${game.developer || 'Nintendo'}</span>
    <span class="chip">${game.genre || 'Clássico'}</span>
    <span class="chip">${coreLabel}</span>
    <span class="chip">${formatPlayTime(ug.playTimeSec)}</span>
  `;
  $('btnFavGame').innerHTML = ug.favorite ? '&#9733; Favorito' : '&#9734; Favorito';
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

// Actions Menu Modal (keeps mobile header 100% clean!)
function openActionsMenu() {
  sfx.play('select');
  const totalSec = Object.values(state.userGames).reduce((acc, u) => acc + (u.playTimeSec || 0), 0);
  const favCount = Object.values(state.userGames).filter((u) => u.favorite).length;
  $('statGames').textContent = String(state.games.length);
  $('statFavs').textContent = String(favCount);
  $('statHours').textContent = formatPlayTime(totalSec);
  $('modalMenu').classList.remove('hidden');
}

$('btnOpenMenu').addEventListener('click', openActionsMenu);
$('btnCloseMenu').addEventListener('click', () => { sfx.play('back'); $('modalMenu').classList.add('hidden'); });

$('inpSearch').addEventListener('input', (e) => {
  state.search = e.target.value.trim();
  state.selectedIdx = 0;
  renderDashboard();
});

document.querySelectorAll('#segSort .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    sfx.play('move');
    state.sort = b.dataset.val;
    document.querySelectorAll('#segSort .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderDashboard();
  });
});

document.querySelectorAll('.ftab').forEach((btn) => {
  btn.addEventListener('click', () => {
    sfx.play('move');
    state.filter = btn.dataset.filter;
    state.selectedIdx = 0;
    document.querySelectorAll('.ftab').forEach((b) => b.classList.toggle('active', b === btn));
    renderDashboard();
  });
});

$('btnSwitchUser').addEventListener('click', () => { sfx.play('back'); showScreen('profiles'); });

// Theme Picker Modal
function openThemeModal() {
  $('modalMenu').classList.add('hidden');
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
      <div class="theme-meta"><strong>${t.name}</strong><small>${t.desc}</small></div>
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
$('btnCloseTheme').addEventListener('click', () => { sfx.play('back'); $('modalTheme').classList.add('hidden'); });

// Controls & Button Style Remapper Modal
function renderRemapList() {
  const list = $('remapList');
  list.innerHTML = '';
  const isKb = state.remapMode === 'kb';
  const curMap = isKb ? input.kbMap : input.gpMap;

  BTN_META.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'remap-item';
    const val = curMap[item.bit];
    const lbl = isKb ? String(val || '-').replace('Key', '').replace('Arrow', '') : `Btn ${val ?? '-'}`;
    row.innerHTML = `<span>${item.name}</span><button type="button" class="remap-key">${lbl}</button>`;
    const keyBtn = row.querySelector('.remap-key');
    keyBtn.addEventListener('click', async () => {
      input.cancelCapture();
      keyBtn.classList.add('listening');
      keyBtn.textContent = isKb ? 'Tecla...' : 'Botão...';
      const captured = await input.captureNextInput(state.remapMode);
      keyBtn.classList.remove('listening');
      if (captured !== null && captured !== undefined) {
        if (isKb) {
          const next = { ...input.kbMap, [item.bit]: captured };
          await patchSettings({ kbMap: next });
        } else {
          const next = { ...input.gpMap, [item.bit]: captured };
          await patchSettings({ gpMap: next });
        }
        sfx.play('select');
      }
      renderRemapList();
    });
    list.appendChild(row);
  });
}

function openControlsModal() {
  $('modalMenu').classList.add('hidden');
  sfx.play('select');
  renderRemapList();
  $('modalControls').classList.remove('hidden');
}

$('btnOpenControls').addEventListener('click', openControlsModal);
$('btnGuideControls').addEventListener('click', openControlsModal);
$('btnCloseControls').addEventListener('click', () => {
  input.cancelCapture();
  sfx.play('back');
  $('modalControls').classList.add('hidden');
});

document.querySelectorAll('#segBtnStyle .seg-btn').forEach((b) => {
  b.addEventListener('click', async () => {
    sfx.play('move');
    await patchSettings({ btnStyle: b.dataset.val });
    showToast(`Botões alterados para ${BUTTON_STYLES[b.dataset.val].label}!`);
  });
});

document.querySelectorAll('#segRemapMode .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    input.cancelCapture();
    sfx.play('move');
    state.remapMode = b.dataset.val;
    document.querySelectorAll('#segRemapMode .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderRemapList();
  });
});

$('btnResetMap').addEventListener('click', async () => {
  await patchSettings({ kbMap: { ...DEFAULT_KB_MAP }, gpMap: { ...DEFAULT_GP_MAP } });
  renderRemapList();
  showToast('Mapeamento padrão restaurado.');
});

// Instant ROM Importer + Parallel Background Covers
async function importRomFiles(files, copyToFolder = false) {
  if (!files || files.length === 0) return;
  let added = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const parsed = await parseRomFile(f);
      const meta = buildInitialMetadata(parsed);
      await db.saveGame(meta, parsed.bytes);
      if (copyToFolder && folderManager.hasFolderSupport() && (folderManager.pcDirHandle || folderManager.folderName)) {
        try { await folderManager.storeInFolder(f, false); } catch (_) {}
      }
      added++;
    } catch (err) {
      showToast(`Erro em ${f.name}: ${err.message}`, 3500);
    }
  }
  if (added > 0) {
    sfx.play('select');
    state.games = await db.getGames();
    state.filter = 'all';
    document.querySelectorAll('.ftab').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
    renderDashboard();
    showToast(`${added} jogo(s) adicionados! Baixando capas em paralelo...`, 2600);
    runParallelCoverSync();
  }
}

$('btnAddRom').addEventListener('click', () => { $('modalMenu').classList.add('hidden'); $('romFileInput').click(); });
$('btnEmptyAdd').addEventListener('click', () => $('romFileInput').click());
$('romFileInput').addEventListener('change', (e) => { importRomFiles(e.target.files, true); e.target.value = ''; });

// Custom Cover Picker from Gallery
$('btnCustomCover').addEventListener('click', () => {
  if (getFilteredGames()[state.selectedIdx]) $('coverFileInput').click();
});
$('coverFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  const g = getFilteredGames()[state.selectedIdx];
  if (!f || !g) return;
  const dataUrl = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onloadend = () => resolve(fr.result);
    fr.readAsDataURL(f);
  });
  const updated = { ...g, boxart: dataUrl };
  await db.saveGame(updated, null);
  state.games = await db.getGames();
  renderDashboard();
  showToast('Capa personalizada salva!');
});

$('btnPlayGame').addEventListener('click', () => { const g = getFilteredGames()[state.selectedIdx]; if (g) launchGame(g); });
$('btnFavGame').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g || !state.activeProfile) return;
  const cur = state.userGames[g.id] || {};
  state.userGames[g.id] = await db.saveUserGame(state.activeProfile.id, g.id, { favorite: !cur.favorite });
  sfx.play('select');
  renderDashboard();
});
$('btnDelGame').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g || !confirm(`Remover "${g.title}" da biblioteca GSNES?`)) return;
  await db.deleteGame(g.id);
  state.games = await db.getGames();
  sfx.play('back');
  renderDashboard();
  showToast('Jogo removido.');
});

// =========================================================================
// SCREEN 3: DUAL-CORE PLAYER + GUIDE MENU + TOUCH EDITOR
// =========================================================================
async function launchGame(game, forcedCore = null) {
  sfx.play('select');
  const coreId = forcedCore || game.core || state.activeProfile?.settings?.core || 'snes9x2010';
  showToast(`Carregando ${game.title} (${coreId === 'snes9x163' ? 'Snes9x 1.63 HD' : 'Snes9x Leve'})...`, 3500);
  try {
    const romBytes = await db.getRom(game.id);
    if (!romBytes) throw new Error('ROM não encontrada no armazenamento local.');
    state.playingGame = game;
    $('guideGameTitle').textContent = game.title;
    showScreen('play');
    applyProfileSettings();

    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    $('touchOverlay').classList.toggle('hidden-touch', !isTouch);

    await emu.loadGame(state.activeProfile.id, game.id, romBytes, true, coreId);
    state.userGames[game.id] = await db.saveUserGame(state.activeProfile.id, game.id, { lastPlayed: Date.now() });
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
      <div class="state-thumb">${st?.thumb ? `<img src="${st.thumb}" alt="Slot ${slot}" />` : `<span>Slot ${slot}</span>`}</div>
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
      if (await emu.loadStateSlot(slot)) {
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
    applyProfileSettings();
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

$('btnRewind').addEventListener('pointerdown', (e) => { e.preventDefault(); emu.rewinding = true; $('btnRewind').classList.add('active'); });
const stopRew = () => { emu.rewinding = false; $('btnRewind').classList.remove('active'); };
$('btnRewind').addEventListener('pointerup', stopRew);
$('btnRewind').addEventListener('pointercancel', stopRew);

$('btnFastFwd').addEventListener('click', () => {
  emu.fastForward = emu.fastForward === 1 ? 2 : (emu.fastForward === 2 ? 3 : 1);
  $('btnFastFwd').textContent = `${emu.fastForward}x`;
  $('btnFastFwd').classList.toggle('active', emu.fastForward > 1);
});

// Dual Core Switcher (saves per-game preference & reloads with SRAM intact!)
document.querySelectorAll('#segCore .seg-btn').forEach((b) => {
  b.addEventListener('click', async () => {
    const newCore = b.dataset.val;
    if (!state.playingGame || emu.coreId === newCore) return;
    sfx.play('select');
    await emu.saveSram();
    const updated = { ...state.playingGame, core: newCore };
    await db.saveGame(updated, null);
    state.playingGame = updated;
    const idx = state.games.findIndex((x) => x.id === updated.id);
    if (idx >= 0) state.games[idx] = updated;
    $('guideOverlay').classList.add('hidden');
    await launchGame(updated, newCore);
  });
});

document.querySelectorAll('#segFilter .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchSettings({ filter: b.dataset.val }); }));
document.querySelectorAll('#segAspect .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchSettings({ aspect: b.dataset.val }); }));
$('btnAutoRun').addEventListener('click', () => { sfx.play('move'); patchSettings({ autoRun: !state.activeProfile.settings.autoRun }); });
$('btnComboToggle').addEventListener('click', () => { sfx.play('move'); patchSettings({ comboBtn: state.activeProfile.settings.comboBtn === false }); });
$('btnMuteGame').addEventListener('click', () => patchSettings({ muted: !state.activeProfile.settings.muted }));

$('btnResetGame').addEventListener('click', () => { emu.reset(); toggleGuideMenu(false); showToast('Jogo reiniciado.'); });
$('btnExitGame').addEventListener('click', async () => {
  showToast('Salvando Quick Resume...', 1800);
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
  const layout = input.readTouchLayout(parseFloat($('rngScale').value), parseFloat($('rngOpacity').value));
  patchSettings({ touchLayouts: { ...(state.activeProfile.settings.touchLayouts || {}), [key]: layout } });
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
  const layouts = { ...(state.activeProfile.settings.touchLayouts || {}) };
  delete layouts[getOrientKey()];
  patchSettings({ touchLayouts: layouts });
  showToast('Layout restaurado.');
});
$('btnDoneLayout').addEventListener('click', () => {
  input.editMode = false;
  $('touchOverlay').classList.remove('editing');
  $('editorBar').classList.add('hidden');
  emu.setPaused(false);
  input.inGame = true;
  showToast('Layout salvo!');
});

// Folder Scanner + IPS/BPS Patcher + SRAM Export/Import
async function scanLinkedFolder(silent = false) {
  try {
    if (!silent) showToast('Escaneando pasta de jogos...', 3500);
    const files = await folderManager.scanFolder();
    const existingNames = new Set(state.games.map((g) => g.filename));
    const freshFiles = files.filter((f) => !existingNames.has(f.name));
    if (freshFiles.length > 0) await importRomFiles(freshFiles, false);
    else if (!silent) showToast('Pasta sincronizada — nenhum jogo novo.');
  } catch (err) {
    if (!silent) showToast('Erro ao escanear pasta: ' + err.message, 3500);
  }
}

$('btnFolder').addEventListener('click', async () => {
  $('modalMenu').classList.add('hidden');
  try {
    if ((folderManager.mode === 'desktop' && !folderManager.pcDirHandle) ||
        (folderManager.mode === 'android' && !folderManager.folderName)) {
      const res = await folderManager.pickFolder();
      if (res?.name) $('btnFolderLabel').textContent = `Escanear Pasta (${res.name})`;
    }
    await scanLinkedFolder(false);
  } catch (err) {
    if (err.name !== 'AbortError') showToast(err.message || String(err), 3500);
  }
});

$('btnPatchGame').addEventListener('click', () => { if (getFilteredGames()[state.selectedIdx]) $('patchFileInput').click(); });
$('patchFileInput').addEventListener('change', async (e) => {
  const patchFile = e.target.files[0];
  e.target.value = '';
  const g = getFilteredGames()[state.selectedIdx];
  if (!patchFile || !g) return;
  try {
    showToast(`Aplicando patch ${patchFile.name}...`, 4000);
    const romBytes = await db.getRom(g.id);
    const patchedBytes = await applyPatchFile(romBytes, patchFile);
    const newId = crc32Hex(patchedBytes);
    const patchLabel = patchFile.name.replace(/\.(ips|bps)$/i, '');
    const newGame = { ...g, id: newId, crc: newId, title: `${g.title} [${patchLabel}]`, filename: `${patchLabel}.sfc`, sizeKB: Math.round(patchedBytes.length / 1024), addedAt: Date.now() };
    await db.saveGame(newGame, patchedBytes);
    state.games = await db.getGames();
    sfx.play('select');
    renderDashboard();
    showToast(`Patch aplicado! "${newGame.title}" criado.`, 3000);
  } catch (err) {
    showToast('Erro no patch: ' + err.message, 4000);
  }
});

$('btnExportSram').addEventListener('click', async () => {
  if (!state.activeProfile || !state.playingGame) return;
  await emu.saveSram();
  const sram = await db.getSram(state.activeProfile.id, state.playingGame.id);
  if (!sram || sram.length === 0) { showToast('Sem save (.srm) ainda.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([sram], { type: 'application/octet-stream' }));
  a.download = `${state.playingGame.title.replace(/[^a-z0-9_-]/gi, '_')}.srm`;
  a.click();
  showToast('Save (.srm) exportado!');
});

$('btnImportSram').addEventListener('click', () => $('sramFileInput').click());
$('sramFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !state.activeProfile || !state.playingGame) return;
  await db.saveSram(state.activeProfile.id, state.playingGame.id, new Uint8Array(await f.arrayBuffer()));
  const romBytes = await db.getRom(state.playingGame.id);
  if (romBytes) {
    await emu.loadGame(state.activeProfile.id, state.playingGame.id, romBytes, false, emu.coreId);
    toggleGuideMenu(false);
    showToast('Save (.srm) importado!');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.screen === 'play' && emu.running) emu.quickSaveAndPersist();
});

async function boot() {
  state.profiles = await db.getProfiles();
  renderProfiles();
  showScreen('profiles');
}

boot();
