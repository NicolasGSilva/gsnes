// GSNES Main Application Controller — Phase 5 Complete
// Profiles w/ Circular Photo Cropper | 5 Console Themes | Wallpaper & Custom Sounds |
// General vs Per-Game Settings | Orientation Lock | Exit Without Saving | Dual Core 2P

import { db } from './db.js';
import { parseRomFile, crc32Hex } from './rom.js';
import { buildInitialMetadata, fetchCoversInParallel, fetchGameCover } from './scraper.js';
import { sfx } from './sfx.js';
import { ACHIEVEMENTS, calcGamerscore } from './achievements.js';
import { applyPatchFile } from './patcher.js';
import { folderManager } from './folder.js';
import { GsnesEmulator } from './emu.js';
import { InputController, BTN_META, BUTTON_STYLES, DEFAULT_KB_MAP, DEFAULT_GP_MAP } from './controls.js';
import {
  listGoogleDrive, listOneDrive, downloadCloudRom,
  uploadBackupToOneDrive, downloadBackupFromOneDrive,
  uploadBackupToGoogleDrive, downloadBackupFromGoogleDrive
} from './cloud.js';
import { hashSnesRomMd5, loginRetroAchievements, fetchGameRetroAchievements, RetroAchievementsRuntime } from './retroach.js';
import { NetplaySession } from './netplay.js';

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// Desktop Zoom-Lock: prevents accidental Chrome/touchpad pinch-zoom or Ctrl+Scroll during gameplay
window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
window.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
window.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', 'NumpadAdd', 'NumpadSubtract'].includes(e.key)) {
    e.preventDefault();
  }
});

const AVATARS = ['🎮', '🍄', '⭐', '🔥', '🦖', '🦊', '👾', '🏆', '💎', '⚡', '🌸', '🐱'];

const THEMES = [
  { id: 'aurora360', name: 'Aurora Classic', short: 'AC', color: '#22c55e', desc: 'Cover Flow 3D com brilho metálico e sons clássicos' },
  { id: 'switch', name: 'Neon Handheld', short: 'NH', color: '#00d4ff', desc: 'Capas quadradas, moldura ciano pulsante e cliques nítidos' },
  { id: 'ps5', name: 'Horizon Glass', short: 'HG', color: '#3b82f6', desc: 'Barra superior compacta, arte em tela cheia e sons suaves' },
  { id: 'steamdeck', name: 'Deck Dark', short: 'DD', color: '#1a9fff', desc: 'Cartões amplos com destaque azul e sons táteis' },
  { id: 'xboxseries', name: 'Series Blade', short: 'SB', color: '#107c10', desc: 'Bloco principal destacado na base + Menu Guia lateral' }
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
  editingProfileId: null,
  pendingSoundKey: null,
  wakeLock: null,
  cloudItems: [],
  cloudProv: 'onedrive'
};

const $ = (id) => document.getElementById(id);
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

function renderAvatarHtml(profile) {
  if (profile?.photo) return `<img src="${profile.photo}" alt="${profile.name}" />`;
  return profile?.avatar || '🎮';
}

function showScreen(name) {
  state.screen = name;
  $('screenProfiles').classList.toggle('hidden', name !== 'profiles');
  $('screenDash').classList.toggle('hidden', name !== 'dash');
  $('screenPlay').classList.toggle('hidden', name !== 'play');
  input.inGame = (name === 'play' && $('guideOverlay').classList.contains('hidden'));
}

// Clock & Battery Indicator
function updateClock() {
  $('dashClock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
updateClock();
setInterval(updateClock, 15000);

if (navigator.getBattery) {
  navigator.getBattery().then((b) => {
    const syncBatt = () => {
      const pct = Math.round(b.level * 100);
      const el = $('battChip');
      el.classList.remove('hidden');
      el.textContent = `${b.charging ? '⚡' : '🔋'} ${pct}%`;
    };
    syncBatt();
    b.addEventListener('levelchange', syncBatt);
    b.addEventListener('chargingchange', syncBatt);
  }).catch(() => {});
}

// Orientation Lock helper (Android APK & supported mobile browsers)
async function applyOrientationPreference(mode) {
  try {
    if (!screen.orientation) return;
    if (mode === 'landscape') await screen.orientation.lock('landscape');
    else if (mode === 'portrait') await screen.orientation.lock('portrait');
    else if (screen.orientation.unlock) screen.orientation.unlock();
  } catch (_) {}
}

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
// 2-TIER SETTINGS ENGINE (GENERAL DEFAULTS + PER-GAME OVERRIDES)
// =========================================================================
function getGeneralSettings() {
  return state.activeProfile?.settings || {};
}

function getEffectiveSettings(gameId = null) {
  const gen = getGeneralSettings();
  if (!gameId) return gen;
  const ov = gen.gameOverrides?.[gameId];
  return ov ? { ...gen, ...ov } : gen;
}

function hasGameOverride(gameId) {
  const ov = getGeneralSettings().gameOverrides?.[gameId];
  return !!(ov && Object.keys(ov).length > 0);
}

async function patchGeneralSettings(patch) {
  state.activeProfile.settings = { ...getGeneralSettings(), ...patch };
  await db.saveProfile(state.activeProfile);
  applyAllSettings();
}

async function patchGameSettings(patch) {
  if (!state.playingGame) return patchGeneralSettings(patch);
  const gid = state.playingGame.id;
  const gen = getGeneralSettings();
  const overrides = { ...(gen.gameOverrides || {}) };
  overrides[gid] = { ...(overrides[gid] || {}), ...patch };
  state.activeProfile.settings = { ...gen, gameOverrides: overrides };
  await db.saveProfile(state.activeProfile);
  applyAllSettings();
}

async function resetGameOverride() {
  if (!state.playingGame) return;
  const gen = getGeneralSettings();
  const overrides = { ...(gen.gameOverrides || {}) };
  delete overrides[state.playingGame.id];
  state.activeProfile.settings = { ...gen, gameOverrides: overrides };
  await db.saveProfile(state.activeProfile);
  applyAllSettings();
  showToast('Jogo voltou a usar as configurações gerais!');
}

// =========================================================================
// EMULATOR & INPUT CONTROLLER
// =========================================================================
const emu = new GsnesEmulator($('emuCanvas'), async (secs) => {
  if (!state.activeProfile || !state.playingGame) return;
  const cur = state.userGames[state.playingGame.id] || { playTimeSec: 0 };
  state.userGames[state.playingGame.id] = await db.saveUserGame(state.activeProfile.id, state.playingGame.id, {
    playTimeSec: (cur.playTimeSec || 0) + secs,
    lastPlayed: Date.now()
  });
});

const input = new InputController({
  onMaskChange: (port, mask) => emu.setInput(port, mask),
  onNav: (dir) => handleDashNav(dir),
  onGuide: () => toggleGuideMenu(),
  onRewind: (active) => { emu.rewinding = active; $('btnRewind').classList.toggle('active', active); },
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
// SCREEN 1: PROFILES + INTERACTIVE CIRCULAR PHOTO CROPPER
// =========================================================================
const crop = {
  img: null,
  zoom: 1,
  ox: 0,
  oy: 0,
  active: false,
  dragging: false,
  sx: 0,
  sy: 0,
  bx: 0,
  by: 0
};

function drawCropPreview() {
  const cv = $('cropCanvas');
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  if (!crop.img) return;
  const iw = crop.img.naturalWidth || crop.img.width;
  const ih = crop.img.naturalHeight || crop.img.height;
  const baseScale = Math.max(256 / iw, 256 / ih);
  const sc = baseScale * crop.zoom;
  const dw = iw * sc;
  const dh = ih * sc;
  const dx = (256 - dw) / 2 + crop.ox;
  const dy = (256 - dh) / 2 + crop.oy;
  ctx.drawImage(crop.img, dx, dy, dw, dh);
}

const cropStage = $('cropStage');
cropStage.addEventListener('pointerdown', (e) => {
  if (!crop.active) return;
  e.preventDefault();
  cropStage.setPointerCapture(e.pointerId);
  crop.dragging = true;
  crop.sx = e.clientX; crop.sy = e.clientY;
  crop.bx = crop.ox; crop.by = crop.oy;
});
cropStage.addEventListener('pointermove', (e) => {
  if (!crop.dragging) return;
  e.preventDefault();
  crop.ox = crop.bx + (e.clientX - crop.sx) * 1.3;
  crop.oy = crop.by + (e.clientY - crop.sy) * 1.3;
  drawCropPreview();
});
const stopCropDrag = () => { crop.dragging = false; };
cropStage.addEventListener('pointerup', stopCropDrag);
cropStage.addEventListener('pointercancel', stopCropDrag);

$('rngCropZoom').addEventListener('input', (e) => {
  crop.zoom = parseFloat(e.target.value);
  drawCropPreview();
});

$('btnPickAvatarPhoto').addEventListener('click', () => $('avatarPhotoInput').click());
$('avatarPhotoInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      crop.img = img;
      crop.zoom = 1;
      crop.ox = 0;
      crop.oy = 0;
      crop.active = true;
      $('rngCropZoom').value = '1';
      $('cropWrap').classList.remove('hidden');
      $('btnClearAvatarPhoto').classList.remove('hidden');
      $('avatarPicker').classList.add('hidden');
      drawCropPreview();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
});

$('btnClearAvatarPhoto').addEventListener('click', () => {
  crop.img = null;
  crop.active = false;
  $('cropWrap').classList.add('hidden');
  $('btnClearAvatarPhoto').classList.add('hidden');
  $('avatarPicker').classList.remove('hidden');
});

function renderProfiles() {
  const grid = $('profileGrid');
  grid.innerHTML = '';

  state.profiles.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'profile-card';
    card.innerHTML = `
      <button type="button" class="profile-edit-btn" title="Editar perfil">&#9998;</button>
      <div class="profile-avatar" style="border-color:${p.accent || '#22c55e'}">${renderAvatarHtml(p)}</div>
      <div class="profile-name">${p.name}</div>
      <div class="profile-meta">Entrar no GSNES</div>
    `;
    card.querySelector('.profile-edit-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openProfileModal(p);
    });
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
  add.addEventListener('click', () => openProfileModal(null));
  grid.appendChild(add);
}

let chosenAvatar = AVATARS[0];
function openProfileModal(existing = null) {
  sfx.play('select');
  state.editingProfileId = existing ? existing.id : null;
  $('profileModalTitle').textContent = existing ? 'Editar Perfil' : 'Novo Perfil de Jogador';
  $('inpProfileName').value = existing ? existing.name : '';
  $('btnDeleteProfile').classList.toggle('hidden', !existing || state.profiles.length <= 1);

  chosenAvatar = existing?.avatar || AVATARS[0];
  crop.img = null;
  crop.active = false;

  if (existing?.photo) {
    const img = new Image();
    img.onload = () => {
      crop.img = img; crop.zoom = 1; crop.ox = 0; crop.oy = 0; crop.active = true;
      $('rngCropZoom').value = '1';
      $('cropWrap').classList.remove('hidden');
      $('btnClearAvatarPhoto').classList.remove('hidden');
      $('avatarPicker').classList.add('hidden');
      drawCropPreview();
    };
    img.src = existing.photo;
  } else {
    $('cropWrap').classList.add('hidden');
    $('btnClearAvatarPhoto').classList.add('hidden');
    $('avatarPicker').classList.remove('hidden');
  }

  const picker = $('avatarPicker');
  picker.innerHTML = '';
  AVATARS.forEach((av) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar-opt' + (av === chosenAvatar ? ' selected' : '');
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
$('btnDeleteProfile').addEventListener('click', async () => {
  if (!state.editingProfileId || state.profiles.length <= 1) return;
  if (!confirm('Excluir este perfil?')) return;
  await db.deleteProfile(state.editingProfileId);
  state.profiles = await db.getProfiles();
  $('modalProfile').classList.add('hidden');
  sfx.play('back');
  renderProfiles();
});

$('btnSaveProfile').addEventListener('click', async () => {
  const name = $('inpProfileName').value.trim();
  if (!name) return;
  const photo = crop.active ? $('cropCanvas').toDataURL('image/jpeg', 0.84) : null;

  if (state.editingProfileId) {
    const existing = state.profiles.find((x) => x.id === state.editingProfileId);
    if (existing) {
      await db.saveProfile({ ...existing, name, avatar: chosenAvatar, photo });
    }
  } else {
    await db.saveProfile({
      id: 'p_' + Date.now(),
      name,
      avatar: chosenAvatar,
      photo,
      accent: '#22c55e',
      createdAt: Date.now(),
      settings: {
        theme: 'aurora360',
        btnStyle: 'nintendo',
        core: 'snes9x2010',
        filter: 'sharp',
        aspect: '4:3',
        orientation: 'auto',
        bgMode: 'theme',
        wallpaper: null,
        customSounds: {},
        autoRun: false,
        comboBtn: true,
        uiSounds: true,
        muted: false,
        kbMap: { ...DEFAULT_KB_MAP },
        gpMap: { ...DEFAULT_GP_MAP },
        touchLayouts: {},
        gameOverrides: {}
      }
    });
  }

  state.profiles = await db.getProfiles();
  $('modalProfile').classList.add('hidden');
  sfx.play('boot');
  renderProfiles();
});

async function selectProfile(profile) {
  sfx.play('boot');
  state.activeProfile = profile;
  $('dashUserAv').innerHTML = renderAvatarHtml(profile);
  $('dashUserName').textContent = profile.name;
  applyAllSettings();

  state.games = await db.getGames();
  state.userGames = await db.getUserGames(profile.id);
  state.selectedIdx = 0;
  showScreen('dash');
  renderDashboard();

  if (folderManager.hasFolderSupport()) {
    $('btnFolder').classList.remove('hidden');
    $('btnFolderLabel').textContent = folderManager.folderName ? `Escanear Pasta (${folderManager.folderName})` : 'Vincular Pasta de Jogos';
    if (folderManager.mode === 'android' && folderManager.folderName) scanLinkedFolder(true);
  }
  runParallelCoverSync();
}

function getOrientKey() {
  return window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
}

function applyAllSettings() {
  const gen = getGeneralSettings();
  const eff = getEffectiveSettings(state.playingGame?.id);

  // Theme & Background Mode
  const themeId = gen.theme || 'aurora360';
  const themeObj = THEMES.find((t) => t.id === themeId) || THEMES[0];
  document.body.dataset.theme = themeId;
  document.body.dataset.bgMode = gen.bgMode || 'theme';
  sfx.theme = themeId;
  sfx.enabled = gen.uiSounds !== false;
  sfx.setCustomClips(gen.customSounds || {});
  $('lblCurrentTheme').textContent = themeObj.name;
  $('btnGuideTheme').textContent = themeObj.name;

  // Orientation lock
  applyOrientationPreference(gen.orientation || 'auto');

  // Button Style & Mappings
  const btnStyle = gen.btnStyle || 'nintendo';
  const styleObj = BUTTON_STYLES[btnStyle] || BUTTON_STYLES.nintendo;
  input.applyButtonStyle(btnStyle);
  input.setMappings(gen.kbMap, gen.gpMap);
  input.hapticEnabled = eff.haptic !== false;
  $('btnGuideControls').textContent = styleObj.label;

  // Effective (Per-Game or General) video/audio/control settings
  emu.setFilter(eff.filter || 'sharp');
  emu.setAspect(eff.aspect || '4:3');
  emu.setMuted(!!eff.muted);
  emu.setVolume((eff.volume ?? 100) / 100);
  emu.setTurboMask(eff.turboMask || 0);
  input.autoRun = !!eff.autoRun;

  const showTouch = eff.showTouch !== false;
  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  $('touchOverlay').classList.toggle('hidden-touch', !showTouch || (!isTouchDevice && eff.showTouch === undefined));
  $('fpsBadge').classList.toggle('hidden', !eff.showFps);

  const cv = $('emuCanvas');
  cv.classList.toggle('aspect-wide', eff.aspect === 'wide');
  cv.classList.toggle('aspect-full', eff.aspect === 'full');
  cv.classList.toggle('aspect-integer', eff.aspect === 'integer');
  cv.classList.toggle('filter-smooth', eff.filter === 'smooth');
  if (eff.aspect === 'integer') {
    const box = cv.parentElement;
    const bw = box?.clientWidth || window.innerWidth;
    const bh = box?.clientHeight || window.innerHeight;
    const scale = Math.max(1, Math.floor(Math.min(bw / 256, bh / 224)));
    cv.style.width = `${256 * scale}px`;
    cv.style.height = `${224 * scale}px`;
  } else {
    cv.style.width = '';
    cv.style.height = '';
  }
  $('crtOverlay').classList.toggle('active', eff.filter === 'crt');
  $('lcdOverlay').classList.toggle('active', eff.filter === 'lcd');
  $('btnComboYB').classList.toggle('hidden', eff.comboBtn === false);

  const lay = gen.touchLayouts?.[getOrientKey()];
  input.applyTouchLayout(lay);
  $('rngScale').value = String(lay?.scale ?? 1);
  $('rngOpacity').value = String(lay?.opacity ?? 0.85);

  const genVol = gen.volume ?? 100;
  $('rngGenVolume').value = String(genVol);
  $('lblGenVolume').textContent = `${genVol}%`;
  const effVol = eff.volume ?? 100;
  $('rngGameVolume').value = String(effVol);
  $('lblGameVolume').textContent = `${effVol}%`;

  const genTurbo = gen.turboMask || 0;
  document.querySelectorAll('#genTurboGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', !!(genTurbo & (1 << Number(b.dataset.bit))));
  });
  const effTurbo = eff.turboMask || 0;
  document.querySelectorAll('#gameTurboGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', !!(effTurbo & (1 << Number(b.dataset.bit))));
  });

  // Sync General Settings Modal buttons
  document.querySelectorAll('#genCore .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (gen.core || 'snes9x2010')));
  document.querySelectorAll('#genFilter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (gen.filter || 'sharp')));
  document.querySelectorAll('#genAspect .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (gen.aspect || '4:3')));
  document.querySelectorAll('#genOrient .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (gen.orientation || 'auto')));
  document.querySelectorAll('#genBgMode .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (gen.bgMode || 'theme')));
  $('btnToggleUiSfx').textContent = gen.uiSounds === false ? 'OFF' : 'ON';
  $('btnToggleUiSfx').classList.toggle('active', gen.uiSounds !== false);
  $('btnGenShowFps').textContent = gen.showFps ? 'ON' : 'OFF';
  $('btnGenShowFps').classList.toggle('active', !!gen.showFps);
  $('btnGenShowTouch').textContent = gen.showTouch === false ? 'OFF' : 'ON';
  $('btnGenShowTouch').classList.toggle('active', gen.showTouch !== false);
  $('btnGenHaptic').textContent = gen.haptic === false ? 'OFF' : 'ON';
  $('btnGenHaptic').classList.toggle('active', gen.haptic !== false);
  $('btnGenCombo').textContent = gen.comboBtn === false ? 'OFF' : 'ON';
  $('btnGenCombo').classList.toggle('active', gen.comboBtn !== false);
  $('btnGenAutoRun').textContent = gen.autoRun ? 'ON' : 'OFF';
  $('btnGenAutoRun').classList.toggle('active', !!gen.autoRun);

  // Sync Per-Game Guide Menu buttons
  const activeCore = eff.core || 'snes9x2010';
  document.querySelectorAll('#segCore .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === activeCore));
  document.querySelectorAll('#segFilter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (eff.filter || 'sharp')));
  document.querySelectorAll('#segAspect .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === (eff.aspect || '4:3')));
  document.querySelectorAll('#segBtnStyle .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === btnStyle));
  $('btnToggleTouch').textContent = showTouch ? 'ON' : 'OFF';
  $('btnToggleTouch').classList.toggle('active', showTouch);
  $('btnHapticGame').textContent = eff.haptic === false ? 'OFF' : 'ON';
  $('btnHapticGame').classList.toggle('active', eff.haptic !== false);
  $('btnShowFpsGame').textContent = eff.showFps ? 'ON' : 'OFF';
  $('btnShowFpsGame').classList.toggle('active', !!eff.showFps);
  $('btnAutoRun').textContent = eff.autoRun ? 'ON' : 'OFF';
  $('btnAutoRun').classList.toggle('active', !!eff.autoRun);
  $('btnComboToggle').textContent = eff.comboBtn === false ? 'OFF' : 'ON';
  $('btnComboToggle').classList.toggle('active', eff.comboBtn !== false);
  $('btnMuteGame').textContent = eff.muted ? 'OFF' : 'ON';
  $('btnMuteGame').classList.toggle('active', !eff.muted);

  if (state.playingGame) {
    $('overrideBanner').classList.toggle('hidden', !hasGameOverride(state.playingGame.id));
  }

  // Update dashboard backdrop immediately if wallpaper mode changed
  if (state.screen === 'dash') {
    const cur = getFilteredGames()[state.selectedIdx];
    updateSelectedBackdrop(cur);
  }
}

window.addEventListener('resize', () => {
  if (state.activeProfile) {
    input.applyTouchLayout(getGeneralSettings().touchLayouts?.[getOrientKey()]);
  }
});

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
// SCREEN 2: MULTI-THEME DASHBOARD
// =========================================================================
function getFilteredGames() {
  let list = [...state.games];
  if (state.search) {
    const q = state.search.toLowerCase();
    list = list.filter((g) => (g.title || '').toLowerCase().includes(q) || (g.genre || '').toLowerCase().includes(q));
  }
  if (state.filter === 'fav') list = list.filter((g) => state.userGames[g.id]?.favorite);
  else if (state.filter === 'recent') list = list.filter((g) => (state.userGames[g.id]?.lastPlayed || 0) > 0);

  if (state.sort === 'recent' || state.filter === 'recent') {
    list.sort((a, b) => (state.userGames[b.id]?.lastPlayed || 0) - (state.userGames[a.id]?.lastPlayed || 0));
  } else if (state.sort === 'most') {
    list.sort((a, b) => (state.userGames[b.id]?.playTimeSec || 0) - (state.userGames[a.id]?.playTimeSec || 0));
  } else {
    list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  }
  return list;
}

function updateSelectedBackdrop(game) {
  const gen = getGeneralSettings();
  if (gen.bgMode === 'wallpaper' && gen.wallpaper) {
    $('dashBackdrop').style.backgroundImage = `url("${gen.wallpaper}")`;
    return;
  }
  const bg = game ? (game.snap || game.boxart) : null;
  $('dashBackdrop').style.backgroundImage = bg ? `url("${bg}")` : '';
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
    updateSelectedBackdrop(null);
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
  requestAnimationFrame(() => selectGameIndex(state.selectedIdx, false));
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
    if (sel) {
      const targetLeft = el.offsetLeft - (track.clientWidth - el.clientWidth) / 2;
      track.scrollTo({ left: Math.max(0, targetLeft), behavior: playSound ? 'smooth' : 'auto' });
    }
  });
  updateSelectedDetails(games[clamped]);
}

function updateSelectedDetails(game) {
  if (!game) return;
  const ug = state.userGames[game.id] || {};
  const eff = getEffectiveSettings(game.id);
  $('detTitle').textContent = game.title;
  $('detSummary').textContent = game.summary || '';
  const coreLabel = eff.core === 'snes9x163' ? '1.63 HD' : 'Leve';
  $('detChips').innerHTML = `
    <span class="chip">${game.year || 'SNES'}</span>
    <span class="chip">${game.developer || 'Nintendo'}</span>
    <span class="chip">${game.genre || 'Clássico'}</span>
    <span class="chip">${coreLabel}</span>
    <span class="chip">${formatPlayTime(ug.playTimeSec)}</span>
  `;
  const favBtn = $('btnFavGame');
  favBtn.innerHTML = ug.favorite ? '&#9733;' : '&#9734;';
  favBtn.classList.toggle('favorited', !!ug.favorite);
  updateSelectedBackdrop(game);
}

let gpFocusIdx = -1;
function getActiveModalContainer() {
  const ids = [
    'modalConfirmQuitApp', 'modalConfirmExit', 'modalAbout', 'modalOnboarding',
    'modalNetplay', 'modalCheats', 'modalAchievements', 'modalEditGame',
    'modalTheme', 'modalCloud', 'modalGeneral', 'modalMenu', 'modalCrop',
    'modalProfile', 'guideOverlay'
  ];
  for (const id of ids) {
    const el = $(id);
    if (el && !el.classList.contains('hidden')) return el;
  }
  return null;
}

function handleDashNav(dir) {
  const modal = getActiveModalContainer();
  if (modal) {
    if (dir === 'back') {
      document.querySelectorAll('.gp-focus').forEach((x) => x.classList.remove('gp-focus'));
      gpFocusIdx = -1;
      window.dispatchEvent(new CustomEvent('gsnesBack'));
      return;
    }
    const items = Array.from(modal.querySelectorAll('button:not([disabled]):not(.hidden), input:not([hidden])'))
      .filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    if (dir === 'ok') {
      const target = items[Math.max(0, Math.min(items.length - 1, gpFocusIdx))];
      target?.click();
      return;
    }
    const delta = (dir === 'down' || dir === 'right') ? 1 : -1;
    gpFocusIdx = gpFocusIdx < 0 ? 0 : (gpFocusIdx + delta + items.length) % items.length;
    document.querySelectorAll('.gp-focus').forEach((x) => x.classList.remove('gp-focus'));
    const cur = items[gpFocusIdx];
    if (cur) {
      cur.classList.add('gp-focus');
      cur.scrollIntoView({ block: 'nearest' });
      sfx.play('move');
    }
    return;
  }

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

// Actions Menu & General Settings Modals
$('btnQuickAdd').addEventListener('click', () => $('romFileInput').click());
$('btnOpenMenu').addEventListener('click', () => {
  sfx.play('select');
  const totalSec = Object.values(state.userGames).reduce((acc, u) => acc + (u.playTimeSec || 0), 0);
  const achMap = state.activeProfile?.achievements || {};
  const unlockedCount = ACHIEVEMENTS.filter((a) => achMap[a.id]).length;
  $('statGames').textContent = String(state.games.length);
  $('statScore').textContent = `${calcGamerscore(achMap)}G`;
  $('statHours').textContent = formatPlayTime(totalSec);
  $('lblAchCount').textContent = `${unlockedCount} / ${ACHIEVEMENTS.length}`;
  $('modalMenu').classList.remove('hidden');
});
$('btnCloseMenu').addEventListener('click', () => { sfx.play('back'); $('modalMenu').classList.add('hidden'); });

$('btnOpenGeneral').addEventListener('click', () => {
  $('modalMenu').classList.add('hidden');
  sfx.play('select');
  selectSettingsCat('video');
  applyAllSettings();
  $('modalGeneral').classList.remove('hidden');
});
$('btnCloseGeneral').addEventListener('click', () => { input.cancelCapture(); sfx.play('back'); $('modalGeneral').classList.add('hidden'); });

// General Settings Controls
document.querySelectorAll('#genCore .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ core: b.dataset.val }); }));
document.querySelectorAll('#genFilter .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ filter: b.dataset.val }); }));
document.querySelectorAll('#genAspect .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ aspect: b.dataset.val }); }));
document.querySelectorAll('#genOrient .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ orientation: b.dataset.val }); showToast('Orientação padrão atualizada!'); }));
document.querySelectorAll('#genBgMode .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ bgMode: b.dataset.val }); }));

$('btnPickWallpaper').addEventListener('click', () => $('wallpaperFileInput').click());
$('wallpaperFileInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const fr = new FileReader();
  fr.onload = async () => {
    await patchGeneralSettings({ wallpaper: fr.result, bgMode: 'wallpaper' });
    showToast('Wallpaper personalizado salvo!');
  };
  fr.readAsDataURL(f);
});
$('btnClearWallpaper').addEventListener('click', () => {
  patchGeneralSettings({ wallpaper: null, bgMode: 'theme' });
  showToast('Wallpaper removido.');
});

$('btnToggleUiSfx').addEventListener('click', () => patchGeneralSettings({ uiSounds: getGeneralSettings().uiSounds === false }));
$('btnCustomSfxMove').addEventListener('click', () => { state.pendingSoundKey = 'move'; $('soundFileInput').click(); });
$('btnCustomSfxSelect').addEventListener('click', () => { state.pendingSoundKey = 'select'; $('soundFileInput').click(); });
$('soundFileInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !state.pendingSoundKey) return;
  const fr = new FileReader();
  fr.onload = async () => {
    const clips = { ...(getGeneralSettings().customSounds || {}), [state.pendingSoundKey]: fr.result };
    await patchGeneralSettings({ customSounds: clips });
    sfx.play(state.pendingSoundKey);
    showToast(`Som "${state.pendingSoundKey}" personalizado salvo!`);
  };
  fr.readAsDataURL(f);
});
$('btnResetSfx').addEventListener('click', async () => {
  await patchGeneralSettings({ customSounds: {} });
  showToast('Sons originais do sintetizador restaurados.');
});

$('inpSearch').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.selectedIdx = 0; renderDashboard(); });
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

// Theme Picker
function openThemeModal() {
  $('modalMenu').classList.add('hidden');
  sfx.play('select');
  const cur = getGeneralSettings().theme || 'aurora360';
  const grid = $('themeGrid');
  grid.innerHTML = '';
  THEMES.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-opt' + (t.id === cur ? ' selected' : '');
    btn.innerHTML = `<div class="theme-swatch" style="background:${t.color}">${t.short}</div><div class="theme-meta"><strong>${t.name}</strong><small>${t.desc}</small></div>`;
    btn.addEventListener('click', async () => {
      await patchGeneralSettings({ theme: t.id });
      sfx.play('boot');
      grid.querySelectorAll('.theme-opt').forEach((x) => x.classList.remove('selected'));
      btn.classList.add('selected');
      showToast(`Interface: ${t.name}!`);
    });
    grid.appendChild(btn);
  });
  $('modalTheme').classList.remove('hidden');
}

$('btnOpenTheme').addEventListener('click', openThemeModal);
$('btnGuideTheme').addEventListener('click', openThemeModal);
$('btnCloseTheme').addEventListener('click', () => { sfx.play('back'); $('modalTheme').classList.add('hidden'); });

// Controls & Button Style Remapper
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
        if (isKb) await patchGeneralSettings({ kbMap: { ...input.kbMap, [item.bit]: captured } });
        else await patchGeneralSettings({ gpMap: { ...input.gpMap, [item.bit]: captured } });
        sfx.play('select');
      }
      renderRemapList();
    });
    list.appendChild(row);
  });
}

function selectSettingsCat(cat) {
  input.cancelCapture();
  document.querySelectorAll('#settingsCatTabs .cat-tab').forEach((b) => b.classList.toggle('active', b.dataset.cat === cat));
  $('catVideo').classList.toggle('hidden', cat !== 'video');
  $('catControls').classList.toggle('hidden', cat !== 'controls');
  $('catUi').classList.toggle('hidden', cat !== 'ui');
  $('catData').classList.toggle('hidden', cat !== 'data');
  if (cat === 'data') refreshStorageStatus();
}

function selectCtrlSub(sub) {
  input.cancelCapture();
  document.querySelectorAll('#ctrlSubTabs .sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
  $('ctrlSubTouch').classList.toggle('hidden', sub !== 'touch');
  $('ctrlSubMap').classList.toggle('hidden', sub === 'touch');
  if (sub === 'kb' || sub === 'gp') {
    state.remapMode = sub;
    renderRemapList();
  }
}

async function refreshStorageStatus() {
  const box = $('storageStatusBox');
  if (!box) return;
  const info = await folderManager.getStorageInfo();
  if (folderManager.mode === 'android') {
    box.innerHTML = `<strong>✅ Armazenamento Nativo Ativo</strong><br/>Pasta de dados: <code>${info.dataPath}</code>`;
  } else {
    box.innerHTML = `<strong>${info.persisted ? '✅ Armazenamento Persistente Ativo' : 'ℹ️ Armazenamento Local'}</strong><br/>Use Exportar Backup ou instale o APK Android para pasta dedicada.`;
  }
}

document.querySelectorAll('#settingsCatTabs .cat-tab').forEach((b) => {
  b.addEventListener('click', () => { sfx.play('move'); selectSettingsCat(b.dataset.cat); });
});

document.querySelectorAll('#ctrlSubTabs .sub-tab').forEach((b) => {
  b.addEventListener('click', () => { sfx.play('move'); selectCtrlSub(b.dataset.sub); });
});

$('btnGuideControls').addEventListener('click', () => {
  sfx.play('select');
  selectSettingsCat('controls');
  selectCtrlSub('touch');
  $('modalGeneral').classList.remove('hidden');
});

document.querySelectorAll('#segBtnStyle .seg-btn').forEach((b) => {
  b.addEventListener('click', async () => {
    sfx.play('move');
    await patchGeneralSettings({ btnStyle: b.dataset.val });
    showToast(`Botões: ${BUTTON_STYLES[b.dataset.val].label}!`);
  });
});

$('btnGenShowFps').addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ showFps: !getGeneralSettings().showFps }); });
$('btnGenShowTouch').addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ showTouch: getGeneralSettings().showTouch === false }); });
$('btnGenHaptic').addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ haptic: getGeneralSettings().haptic === false }); });
$('btnGenCombo').addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ comboBtn: getGeneralSettings().comboBtn === false }); });
$('btnGenAutoRun').addEventListener('click', () => { sfx.play('move'); patchGeneralSettings({ autoRun: !getGeneralSettings().autoRun }); });

$('btnResetMap').addEventListener('click', async () => {
  await patchGeneralSettings({ kbMap: { ...DEFAULT_KB_MAP }, gpMap: { ...DEFAULT_GP_MAP } });
  renderRemapList();
  showToast('Mapeamento padrão restaurado.');
});

$('btnSyncCoversNow').addEventListener('click', async () => {
  const missing = state.games.filter((g) => !g.boxart).length;
  if (missing === 0) { showToast('Todos os jogos já possuem capa!'); return; }
  showToast(`Buscando ${missing} capa(s) online...`, 3500);
  await runParallelCoverSync();
  showToast('Sincronização de capas concluída!');
});

$('btnExportBackup').addEventListener('click', async () => {
  try {
    const data = await db.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gsnes-backup-v0.8.0.json`;
    a.click();
    showToast('Backup completo exportado!');
  } catch (err) {
    showToast('Erro ao exportar backup: ' + err.message, 3500);
  }
});

$('btnImportBackup').addEventListener('click', () => $('backupFileInput').click());
$('backupFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const parsed = JSON.parse(await f.text());
    await db.importBackup(parsed);
    state.profiles = await db.getProfiles();
    if (state.activeProfile) {
      state.activeProfile = state.profiles.find((p) => p.id === state.activeProfile.id) || state.profiles[0];
      state.userGames = await db.getUserGames(state.activeProfile.id);
      applyAllSettings();
      renderDashboard();
    }
    showToast('Backup restaurado com sucesso!');
  } catch (err) {
    showToast('Backup inválido: ' + err.message, 3800);
  }
});

// ROM Importer + Custom Cover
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
    showToast(`${added} jogo(s) adicionados! Baixando capas em paralelo...`, 2400);
    runParallelCoverSync();
  }
}

$('btnAddRom').addEventListener('click', () => { $('modalMenu').classList.add('hidden'); $('romFileInput').click(); });
$('btnEmptyAdd').addEventListener('click', () => $('romFileInput').click());
$('romFileInput').addEventListener('change', (e) => { importRomFiles(e.target.files, true); e.target.value = ''; });

$('btnCustomCover').addEventListener('click', () => { if (getFilteredGames()[state.selectedIdx]) $('coverFileInput').click(); });
$('coverFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  const g = getFilteredGames()[state.selectedIdx];
  if (!f || !g) return;
  const fr = new FileReader();
  fr.onload = async () => {
    await db.saveGame({ ...g, boxart: fr.result }, null);
    state.games = await db.getGames();
    $('editCoverPreview').innerHTML = `<img src="${fr.result}" alt="${g.title}" />`;
    renderDashboard();
    showToast('Capa personalizada salva!');
  };
  fr.readAsDataURL(f);
});

$('btnPlayGame').addEventListener('click', () => { const g = getFilteredGames()[state.selectedIdx]; if (g) launchGame(g); });
$('btnFavGame').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g || !state.activeProfile) return;
  const cur = state.userGames[g.id] || {};
  const nextFav = !cur.favorite;
  state.userGames[g.id] = await db.saveUserGame(state.activeProfile.id, g.id, { favorite: nextFav });
  sfx.play('select');
  renderDashboard();
  showToast(nextFav ? `★ ${g.title} adicionado aos Favoritos!` : `☆ ${g.title} removido dos Favoritos.`);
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
// SCREEN 3: DUAL-CORE PLAYER + PER-GAME GUIDE MENU + SAFE EXIT
// =========================================================================
async function launchGame(game, forcedCore = null) {
  sfx.play('select');
  const eff = getEffectiveSettings(game.id);
  const coreId = forcedCore || eff.core || 'snes9x2010';
  showToast(`Carregando ${game.title} (${coreId === 'snes9x163' ? '1.63 HD' : 'Snes9x Leve'})...`, 3200);
  try {
    const romBytes = await db.getRom(game.id);
    if (!romBytes) throw new Error('ROM não encontrada no armazenamento local.');
    state.playingGame = game;
    $('guideGameTitle').textContent = game.title;
    showScreen('play');
    applyAllSettings();

    await emu.loadGame(state.activeProfile.id, game.id, romBytes, true, coreId);
    applyAllSettings();
    if (game.cheats && game.cheats.length > 0) emu.applyCheats(game.cheats);
    const raCreds = getGeneralSettings().ra;
    if (raCreds?.user && raCreds?.token) {
      raRuntime.startForGame(raCreds.user, raCreds.token, romBytes).catch(() => {});
    } else {
      raRuntime.reset();
    }
    state.userGames[game.id] = await db.saveUserGame(state.activeProfile.id, game.id, { lastPlayed: Date.now() });
    unlockAchievement('first_play');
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
    applyAllSettings();
    renderStatesGrid();
  } else {
    sfx.play('back');
    overlay.classList.add('hidden');
    emu.setPaused(false);
    input.inGame = true;
  }
}

function selectGuideCat(gcat) {
  document.querySelectorAll('#guideCatTabs .cat-tab').forEach((b) => b.classList.toggle('active', b.dataset.gcat === gcat));
  $('gcatGame').classList.toggle('hidden', gcat !== 'game');
  $('gcatVideo').classList.toggle('hidden', gcat !== 'video');
  $('gcatCtrl').classList.toggle('hidden', gcat !== 'ctrl');
  $('gcatSaves').classList.toggle('hidden', gcat !== 'saves');
}

document.querySelectorAll('#guideCatTabs .cat-tab').forEach((b) => {
  b.addEventListener('click', () => { sfx.play('move'); selectGuideCat(b.dataset.gcat); });
});

emu.onFps = (fps) => {
  const el = $('fpsBadge');
  if (el && !el.classList.contains('hidden')) el.textContent = `${fps} FPS`;
};

$('btnGuide').addEventListener('click', () => { selectGuideCat('game'); toggleGuideMenu(true); });
$('btnGuideClose').addEventListener('click', () => toggleGuideMenu(false));
$('btnToggleTouch').addEventListener('click', () => {
  sfx.play('move');
  patchGameSettings({ showTouch: getEffectiveSettings(state.playingGame?.id).showTouch === false });
});
$('btnHapticGame').addEventListener('click', () => {
  sfx.play('move');
  patchGameSettings({ haptic: getEffectiveSettings(state.playingGame?.id).haptic === false });
});
$('btnShowFpsGame').addEventListener('click', () => {
  sfx.play('move');
  patchGameSettings({ showFps: !getEffectiveSettings(state.playingGame?.id).showFps });
});
$('btnResetGameOverride').addEventListener('click', resetGameOverride);

$('btnRewind').addEventListener('pointerdown', (e) => { e.preventDefault(); emu.rewinding = true; $('btnRewind').classList.add('active'); });
const stopRew = () => { emu.rewinding = false; $('btnRewind').classList.remove('active'); };
$('btnRewind').addEventListener('pointerup', stopRew);
$('btnRewind').addEventListener('pointercancel', stopRew);

$('btnFastFwd').addEventListener('click', () => {
  const order = [1, 2, 3, 0.5];
  const next = order[(order.indexOf(emu.fastForward) + 1) % order.length];
  emu.fastForward = next;
  $('btnFastFwd').textContent = `${next}x`;
  $('btnFastFwd').classList.toggle('active', next !== 1);
});

// Per-Game Settings inside Guide Menu
document.querySelectorAll('#segCore .seg-btn').forEach((b) => {
  b.addEventListener('click', async () => {
    const newCore = b.dataset.val;
    if (!state.playingGame || emu.coreId === newCore) return;
    sfx.play('select');
    await emu.saveSram();
    await patchGameSettings({ core: newCore });
    $('guideOverlay').classList.add('hidden');
    await launchGame(state.playingGame, newCore);
  });
});

document.querySelectorAll('#segFilter .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGameSettings({ filter: b.dataset.val }); }));
document.querySelectorAll('#segAspect .seg-btn').forEach((b) => b.addEventListener('click', () => { sfx.play('move'); patchGameSettings({ aspect: b.dataset.val }); }));
$('btnAutoRun').addEventListener('click', () => { sfx.play('move'); patchGameSettings({ autoRun: !getEffectiveSettings(state.playingGame?.id).autoRun }); });
$('btnComboToggle').addEventListener('click', () => { sfx.play('move'); patchGameSettings({ comboBtn: getEffectiveSettings(state.playingGame?.id).comboBtn === false }); });
$('btnMuteGame').addEventListener('click', () => patchGameSettings({ muted: !getEffectiveSettings(state.playingGame?.id).muted }));

$('btnResetGame').addEventListener('click', () => { emu.reset(); toggleGuideMenu(false); showToast('Jogo reiniciado.'); });

// Exit WITH Quick Resume Save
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

// Exit WITHOUT Saving (with Confirmation Modal to prevent miss-clicks!)
$('btnExitNoSave').addEventListener('click', () => {
  sfx.play('back');
  $('modalConfirmExit').classList.remove('hidden');
});
$('btnCancelExitNoSave').addEventListener('click', () => {
  sfx.play('back');
  $('modalConfirmExit').classList.add('hidden');
});
$('btnConfirmExitNoSave').addEventListener('click', () => {
  $('modalConfirmExit').classList.add('hidden');
  emu.stop();
  releaseWakeLock();
  $('guideOverlay').classList.add('hidden');
  state.playingGame = null;
  showScreen('dash');
  renderDashboard();
  showToast('Saiu do jogo sem salvar.');
});

// Touch Layout Editor
function saveCurrentTouchLayout() {
  const key = getOrientKey();
  const layout = input.readTouchLayout(parseFloat($('rngScale').value), parseFloat($('rngOpacity').value));
  patchGeneralSettings({ touchLayouts: { ...(getGeneralSettings().touchLayouts || {}), [key]: layout } });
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
  const layouts = { ...(getGeneralSettings().touchLayouts || {}) };
  delete layouts[getOrientKey()];
  patchGeneralSettings({ touchLayouts: layouts });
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

// Folder Scanner + Patcher + SRAM Export/Import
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
  $('modalGeneral').classList.add('hidden');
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

// =========================================================================
// PHASE 6: ACHIEVEMENTS (GAMERSCORE), CHEATS & METADATA EDITOR
// =========================================================================
const achPopupQueue = [];
let achShowing = false;

function enqueueAchPopup({ iconHtml, head, title }) {
  achPopupQueue.push({ iconHtml, head, title });
  if (!achShowing) pumpAchPopup();
}

function pumpAchPopup() {
  if (achPopupQueue.length === 0) { achShowing = false; return; }
  achShowing = true;
  const next = achPopupQueue.shift();
  sfx.play('achievement');
  $('achPopIcon').innerHTML = next.iconHtml;
  $('achPopHead').textContent = next.head;
  $('achPopTitle').textContent = next.title;
  $('achPopup').classList.add('show');
  setTimeout(() => {
    $('achPopup').classList.remove('show');
    setTimeout(pumpAchPopup, 380);
  }, 3800);
}

const raRuntime = new RetroAchievementsRuntime({
  onUnlock: (ach) => {
    const iconHtml = ach.badge
      ? `<img src="${ach.badge}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`
      : '🏆';
    enqueueAchPopup({
      iconHtml,
      head: `RetroAchievements • +${ach.points} pts`,
      title: ach.title
    });
  }
});

emu.onFrame = (wram) => raRuntime.tick(wram);

async function unlockAchievement(id) {
  if (!state.activeProfile) return;
  const ach = ACHIEVEMENTS.find((a) => a.id === id);
  if (!ach) return;
  const map = state.activeProfile.achievements || {};
  if (map[id]) return;
  map[id] = Date.now();
  state.activeProfile.achievements = map;
  await db.saveProfile(state.activeProfile);

  enqueueAchPopup({
    iconHtml: ach.icon,
    head: `Conquista Desbloqueada • +${ach.points}G`,
    title: ach.title
  });
}

function checkCollectionAchievements() {
  if (state.games.length >= 1) unlockAchievement('first_rom');
  if (state.games.length >= 5) unlockAchievement('collector_5');
  if (state.games.length >= 15) unlockAchievement('collector_15');
  const totalSec = Object.values(state.userGames).reduce((a, u) => a + (u.playTimeSec || 0), 0);
  if (totalSec >= 3600) unlockAchievement('play_1h');
}

$('btnOpenAch').addEventListener('click', () => {
  $('modalMenu').classList.add('hidden');
  sfx.play('select');
  checkCollectionAchievements();
  const map = state.activeProfile?.achievements || {};
  $('achTotalG').textContent = `${calcGamerscore(map)}G`;
  const list = $('achList');
  list.innerHTML = '';
  ACHIEVEMENTS.forEach((a) => {
    const unlocked = !!map[a.id];
    const row = document.createElement('div');
    row.className = 'ach-row' + (unlocked ? ' unlocked' : '');
    row.innerHTML = `
      <div class="ach-ico">${unlocked ? a.icon : '🔒'}</div>
      <div class="ach-info"><strong>${a.title}</strong><small>${a.desc}</small></div>
      <div class="ach-pts">+${a.points}G</div>
    `;
    list.appendChild(row);
  });
  $('modalAchievements').classList.remove('hidden');
});
$('btnCloseAch').addEventListener('click', () => { sfx.play('back'); $('modalAchievements').classList.add('hidden'); });

function renderCheatsList() {
  const list = $('cheatList');
  list.innerHTML = '';
  const cheats = state.playingGame?.cheats || [];
  if (cheats.length === 0) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:8px;">Nenhum cheat adicionado para este jogo.</div>';
    return;
  }
  cheats.forEach((c, idx) => {
    const row = document.createElement('div');
    row.className = 'cheat-row';
    row.innerHTML = `
      <div class="cheat-info"><strong>${c.name || 'Cheat'}</strong><small>${c.code}</small></div>
      <div class="cheat-actions">
        <button type="button" class="seg-btn ${c.enabled ? 'active' : ''}" data-act="toggle">${c.enabled ? 'ON' : 'OFF'}</button>
        <button type="button" class="seg-btn" data-act="del">&times;</button>
      </div>
    `;
    row.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
      c.enabled = !c.enabled;
      await saveAndApplyCheats();
      renderCheatsList();
    });
    row.querySelector('[data-act="del"]').addEventListener('click', async () => {
      state.playingGame.cheats.splice(idx, 1);
      await saveAndApplyCheats();
      renderCheatsList();
    });
    list.appendChild(row);
  });
}

async function saveAndApplyCheats() {
  if (!state.playingGame) return;
  await db.saveGame(state.playingGame, null);
  const gi = state.games.findIndex((x) => x.id === state.playingGame.id);
  if (gi >= 0) state.games[gi] = state.playingGame;
  emu.applyCheats(state.playingGame.cheats || []);
}

$('btnOpenCheats').addEventListener('click', () => {
  sfx.play('select');
  $('inpCheatName').value = '';
  $('inpCheatCode').value = '';
  renderCheatsList();
  $('modalCheats').classList.remove('hidden');
});
$('btnCloseCheats').addEventListener('click', () => { sfx.play('back'); $('modalCheats').classList.add('hidden'); });
$('btnAddCheat').addEventListener('click', async () => {
  const code = $('inpCheatCode').value.trim().toUpperCase();
  const name = $('inpCheatName').value.trim() || code;
  if (!code || !state.playingGame) return;
  state.playingGame.cheats = state.playingGame.cheats || [];
  state.playingGame.cheats.push({ name, code, enabled: true });
  await saveAndApplyCheats();
  $('inpCheatName').value = '';
  $('inpCheatCode').value = '';
  sfx.play('select');
  renderCheatsList();
  unlockAchievement('used_cheat');
  showToast(`Cheat "${name}" ativado!`);
});

$('btnEditGame').addEventListener('click', () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g) return;
  sfx.play('select');
  $('editCoverPreview').innerHTML = g.boxart
    ? `<img src="${g.boxart}" alt="${g.title}" />`
    : `<span>Sem capa</span>`;
  $('modalEditGame').classList.remove('hidden');
});
$('btnCancelEditGame').addEventListener('click', () => { sfx.play('back'); $('modalEditGame').classList.add('hidden'); });
$('btnRefetchCover').addEventListener('click', async () => {
  const g = getFilteredGames()[state.selectedIdx];
  if (!g) return;
  showToast(`Buscando capa de ${g.title}...`, 3000);
  const { boxart, snap } = await fetchGameCover(g);
  if (!boxart) {
    showToast('Capa não encontrada automaticamente. Escolha uma da galeria!', 3400);
    return;
  }
  await db.saveGame({ ...g, boxart, snap: snap || g.snap }, null);
  state.games = await db.getGames();
  $('editCoverPreview').innerHTML = `<img src="${boxart}" alt="${g.title}" />`;
  sfx.play('select');
  renderDashboard();
  showToast('Capa atualizada com sucesso!');
});

$('btnRewind').addEventListener('pointerdown', () => unlockAchievement('used_rewind'));
$('wallpaperFileInput').addEventListener('change', () => unlockAchievement('custom_look'));
$('coverFileInput').addEventListener('change', () => unlockAchievement('custom_look'));
$('patchFileInput').addEventListener('change', () => setTimeout(() => unlockAchievement('first_patch'), 600));
$('btnOpenTheme').addEventListener('click', () => unlockAchievement('theme_swap'));

// =========================================================================
// PHASE 7: CLOUD DOWNLOAD STORE (ONEDRIVE & GOOGLE DRIVE)
// =========================================================================
function openCloudModal() {
  $('modalMenu').classList.add('hidden');
  sfx.play('select');
  const saved = getGeneralSettings().cloud || {};
  $('inpOdUrl').value = saved.odUrl || '';
  $('inpOdToken').value = saved.odToken || '';
  $('inpGdUrl').value = saved.gdUrl || '';
  $('inpGdKey').value = saved.gdKey || '';
  $('modalCloud').classList.remove('hidden');
}

$('btnQuickCloud').addEventListener('click', openCloudModal);
$('btnOpenCloud').addEventListener('click', openCloudModal);
$('btnCloseCloud').addEventListener('click', () => {
  sfx.play('back');
  $('modalCloud').classList.add('hidden');
});

document.querySelectorAll('#segCloudProv .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    sfx.play('move');
    state.cloudProv = b.dataset.val;
    document.querySelectorAll('#segCloudProv .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    $('cloudOdBox').classList.toggle('hidden', state.cloudProv !== 'onedrive');
    $('cloudGdBox').classList.toggle('hidden', state.cloudProv !== 'gdrive');
  });
});

function renderCloudGrid() {
  const grid = $('cloudGrid');
  grid.innerHTML = '';
  const q = ($('inpCloudSearch').value || '').trim().toLowerCase();
  const existingNames = new Set(state.games.map((g) => (g.filename || '').toLowerCase()));
  const filtered = state.cloudItems.filter((it) => {
    if (!q) return true;
    return (it.meta.title || '').toLowerCase().includes(q) || (it.name || '').toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    grid.innerHTML = '<div style="grid-column:1/-1;font-size:12px;color:var(--muted);text-align:center;padding:12px;">Nenhum jogo encontrado com esse filtro.</div>';
    return;
  }

  filtered.forEach((item) => {
    const inLib = existingNames.has((item.name || '').toLowerCase());
    const sizeLabel = item.size ? `${Math.max(1, Math.round(item.size / 1024))} KB` : 'SNES';
    const card = document.createElement('div');
    card.className = 'cloud-card';
    card.dataset.rid = item.remoteId;
    card.innerHTML = `
      <div class="cloud-art">
        ${item.meta.boxart
          ? `<img src="${item.meta.boxart}" alt="${item.meta.title}" />`
          : `<span style="font-size:28px;opacity:0.45;">🎮</span>`}
        <span class="cloud-badge">${inLib ? '✓ Na Biblioteca' : (item.provider === 'onedrive' ? 'OneDrive' : 'GDrive')}</span>
      </div>
      <div class="cloud-body">
        <div class="cloud-title" title="${item.meta.title}">${item.meta.title}</div>
        <div class="cloud-meta">${item.meta.genre} • ${sizeLabel}</div>
        <div class="cloud-btns">
          <button type="button" class="c-dl">${inLib ? '✓ Salvo' : '⬇ Baixar'}</button>
          <button type="button" class="c-play">▶ Jogar</button>
        </div>
      </div>
    `;

    // Download to offline Library (+ copy to linked Android/PC folder)
    const btnDl = card.querySelector('.c-dl');
    btnDl.addEventListener('click', async () => {
      btnDl.disabled = true;
      btnDl.textContent = 'Baixando...';
      try {
        const file = await downloadCloudRom(item);
        await importRomFiles([file], true);
        btnDl.textContent = '✓ Salvo';
        const badge = card.querySelector('.cloud-badge');
        if (badge) badge.textContent = '✓ Na Biblioteca';
        showToast(`${item.meta.title} baixado para a biblioteca!`);
      } catch (err) {
        btnDl.disabled = false;
        btnDl.textContent = '⬇ Baixar';
        showToast(err.message || String(err), 4000);
      }
    });

    // Play Now directly in RAM (no permanent save to library)
    const btnPlay = card.querySelector('.c-play');
    btnPlay.addEventListener('click', async () => {
      btnPlay.disabled = true;
      btnPlay.textContent = 'Abrindo...';
      try {
        showToast(`Carregando ${item.meta.title} direto da nuvem...`, 3500);
        const file = await downloadCloudRom(item);
        const parsed = await parseRomFile(file);
        const tempGame = { ...buildInitialMetadata(parsed), boxart: item.meta.boxart || null, isCloudStream: true };
        const eff = getEffectiveSettings(tempGame.id);
        const coreId = eff.core || 'snes9x2010';
        state.playingGame = tempGame;
        $('guideGameTitle').textContent = `${tempGame.title} (Nuvem)`;
        $('modalCloud').classList.add('hidden');
        showScreen('play');
        applyAllSettings();
        await emu.loadGame(state.activeProfile.id, parsed.id, parsed.bytes, false, coreId);
        applyAllSettings();
        unlockAchievement('first_play');
        acquireWakeLock();
      } catch (err) {
        showToast(err.message || String(err), 4200);
      } finally {
        btnPlay.disabled = false;
        btnPlay.textContent = '▶ Jogar';
      }
    });

    grid.appendChild(card);
  });
}

async function loadCloudCatalog(provider) {
  const statusEl = $('cloudStatus');
  const odUrl = $('inpOdUrl').value.trim();
  const odToken = $('inpOdToken').value.trim();
  const gdUrl = $('inpGdUrl').value.trim();
  const gdKey = $('inpGdKey').value.trim();

  await patchGeneralSettings({
    cloud: { odUrl, odToken, gdUrl, gdKey }
  });

  statusEl.textContent = 'Conectando e listando jogos na nuvem...';
  $('cloudGrid').innerHTML = '';

  try {
    let rawItems = [];
    if (provider === 'onedrive') {
      rawItems = await listOneDrive({ shareUrl: odUrl, token: odToken });
    } else {
      const isOAuth = gdKey.startsWith('ya29.');
      rawItems = await listGoogleDrive({
        folderUrl: gdUrl,
        apiKey: isOAuth ? '' : gdKey,
        token: isOAuth ? gdKey : ''
      });
    }

    if (rawItems.length === 0) {
      statusEl.textContent = 'Nenhum arquivo SNES (.sfc, .smc, .zip) encontrado nessa pasta.';
      $('inpCloudSearch').classList.add('hidden');
      state.cloudItems = [];
      return;
    }

    state.cloudItems = rawItems
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((it) => ({
        ...it,
        meta: buildInitialMetadata({
          id: it.remoteId,
          crc: it.remoteId,
          filename: it.name,
          internalTitle: '',
          region: 'Cloud',
          sizeKB: Math.round((it.size || 0) / 1024)
        })
      }));

    $('inpCloudSearch').value = '';
    $('inpCloudSearch').classList.remove('hidden');
    statusEl.textContent = `${state.cloudItems.length} jogos encontrados! Carregando capas automaticamente...`;
    renderCloudGrid();

    // Fetch cover previews in parallel without downloading any ROMs!
    const metas = state.cloudItems.map((it) => it.meta);
    let coversLoaded = 0;
    await fetchCoversInParallel(metas, (meta, boxart) => {
      if (!boxart) return;
      meta.boxart = boxart;
      coversLoaded++;
      const card = $('cloudGrid').querySelector(`.cloud-card[data-rid="${CSS.escape(meta.id)}"] .cloud-art`);
      if (card) {
        const badge = card.querySelector('.cloud-badge');
        card.innerHTML = `<img src="${boxart}" alt="${meta.title}" />`;
        if (badge) card.appendChild(badge);
      }
    });
    statusEl.textContent = `${state.cloudItems.length} jogos prontos (${coversLoaded} capas carregadas). Escolha Baixar ou Jogar direto!`;
  } catch (err) {
    statusEl.textContent = `Erro: ${err.message || String(err)}`;
    showToast(err.message || String(err), 4200);
  }
}

$('btnLoadOneDrive').addEventListener('click', () => loadCloudCatalog('onedrive'));
$('btnLoadGDrive').addEventListener('click', () => loadCloudCatalog('gdrive'));
$('inpCloudSearch').addEventListener('input', renderCloudGrid);

// =========================================================================
// ANDROID BACK GESTURE GUARD (NEVER CLOSES GAME OR APP ACCIDENTALLY!)
// =========================================================================
$('btnCancelQuitApp').addEventListener('click', () => {
  sfx.play('back');
  $('modalConfirmQuitApp').classList.add('hidden');
});
$('btnConfirmQuitApp').addEventListener('click', async () => {
  $('modalConfirmQuitApp').classList.add('hidden');
  if (state.screen === 'play' && emu.running) {
    await emu.quickSaveAndPersist();
    emu.stop();
  }
  await folderManager.exitApp();
});

// =========================================================================
// ABOUT, LICENSES & INTERACTIVE MINI TUTORIAL (v1.0.2)
// =========================================================================
const TUTORIAL_SLIDES = [
  {
    title: '1. Sua Biblioteca & Nuvem',
    items: [
      '<strong>Adicionar jogos (+):</strong> toque no botão <code>+</code> no topo para importar arquivos <code>.sfc</code>, <code>.smc</code> ou <code>.zip</code> com capas automáticas.',
      '<strong>Pasta &amp; Nuvem (☁):</strong> vincule uma pasta do celular em <em>Configurações → Dados</em> ou conecte seu próprio OneDrive / Google Drive.',
      '<strong>Aviso Legal:</strong> o GSNES não inclui jogos; use suas próprias cópias legais ou homebrews.'
    ]
  },
  {
    title: '2. Controles Touch, Teclado & BT',
    items: [
      '<strong>Multi-Touch Pro:</strong> aperte vários botões ao mesmo tempo ou deslize o polegar entre <code>Y+B</code>, <code>A</code> e <code>X</code> sem travar.',
      '<strong>Personalize tudo:</strong> escolha o formato dos botões (<em>Clássico, Moderno ou Símbolos</em>), ative Vibração Tátil ou edite a posição na tela.',
      '<strong>Controle Bluetooth (1P e 2P):</strong> ao conectar, o touch some sozinho (e volta ao desconectar). Use <code>L2</code> para Rewind e <code>R2</code> para Fast-Forward.'
    ]
  },
  {
    title: '3. Durante o Jogo (Menu Guia)',
    items: [
      '<strong>Abrir Menu Guia:</strong> toque em <code>☰ Menu</code> no topo, pressione <code>Esc</code> no PC ou <strong>arraste para voltar</strong> no Android (nunca fecha o jogo por acidente!).',
      '<strong>Save States &amp; Quick Resume:</strong> 6 slots com miniatura + salvamento automático ao sair.',
      '<strong>Geral vs. Por Jogo:</strong> ajustes no Menu Guia valem só para o jogo atual; ajustes nas Configurações Gerais valem para todos.'
    ]
  },
  {
    title: '4. Visual, Conquistas & Backup',
    items: [
      '<strong>5 Interfaces &amp; Wallpapers:</strong> troque entre <em>Aurora Classic, Neon Handheld, Horizon Glass, Deck Dark e Series Blade</em> em <em>Configurações → Interface</em>.',
      '<strong>Saves Protegidos:</strong> no APK Android seus dados ficam salvos fora do cache, e você ainda pode fazer <strong>Exportar/Restaurar Backup (.json)</strong>.',
      '<strong>Rever quando quiser:</strong> basta abrir <em>Configurações → Dados → Rever Mini Tutorial</em>.'
    ]
  }
];

let tutStep = 0;

function renderTutorialSlide() {
  const s = TUTORIAL_SLIDES[tutStep];
  $('tutTitle').textContent = s.title;
  $('tutStepLabel').textContent = `Passo ${tutStep + 1} de ${TUTORIAL_SLIDES.length}`;
  $('tutBody').innerHTML = s.items.map((html) => `<div class="tut-item">&bull; ${html}</div>`).join('');
  document.querySelectorAll('#tutDots .tut-dot').forEach((d, i) => d.classList.toggle('active', i === tutStep));
  $('btnTutPrev').disabled = tutStep === 0;
  $('btnTutPrev').style.opacity = tutStep === 0 ? '0.45' : '1';
  $('btnFinishOnboarding').textContent = tutStep === TUTORIAL_SLIDES.length - 1 ? 'Começar!' : 'Próximo →';
}

function openTutorialModal(startStep = 0) {
  tutStep = startStep;
  $('chkHideTutorial').checked = localStorage.getItem('gsnes_hide_tutorial') === '1';
  renderTutorialSlide();
  $('modalOnboarding').classList.remove('hidden');
}

function closeTutorialModal() {
  if ($('chkHideTutorial').checked) {
    localStorage.setItem('gsnes_hide_tutorial', '1');
  } else {
    localStorage.removeItem('gsnes_hide_tutorial');
  }
  $('modalOnboarding').classList.add('hidden');
}

$('btnOpenAbout').addEventListener('click', () => {
  sfx.play('select');
  $('modalAbout').classList.remove('hidden');
});
$('btnCloseAbout').addEventListener('click', () => {
  sfx.play('back');
  $('modalAbout').classList.add('hidden');
});
$('btnOpenTutorial').addEventListener('click', () => {
  $('modalGeneral').classList.add('hidden');
  sfx.play('select');
  openTutorialModal(0);
});
$('btnTutPrev').addEventListener('click', () => {
  if (tutStep > 0) {
    tutStep--;
    sfx.play('move');
    renderTutorialSlide();
  }
});
$('btnTutSkip').addEventListener('click', () => {
  sfx.play('back');
  closeTutorialModal();
});
$('btnFinishOnboarding').addEventListener('click', () => {
  if (tutStep < TUTORIAL_SLIDES.length - 1) {
    tutStep++;
    sfx.play('move');
    renderTutorialSlide();
  } else {
    sfx.play('select');
    closeTutorialModal();
  }
});

// =========================================================================
// v2.0.0: VOLUME, TURBO, SCREENSHOT, CLOUD SAVE SYNC, RETROACHIEVEMENTS & NETPLAY
// =========================================================================
$('rngGenVolume').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  $('lblGenVolume').textContent = `${v}%`;
  patchGeneralSettings({ volume: v });
});
$('rngGameVolume').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10);
  $('lblGameVolume').textContent = `${v}%`;
  patchGameSettings({ volume: v });
});

document.querySelectorAll('#genTurboGroup .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    sfx.play('move');
    const bit = 1 << Number(b.dataset.bit);
    const cur = getGeneralSettings().turboMask || 0;
    patchGeneralSettings({ turboMask: cur ^ bit });
  });
});
document.querySelectorAll('#gameTurboGroup .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    sfx.play('move');
    const bit = 1 << Number(b.dataset.bit);
    const cur = getEffectiveSettings(state.playingGame?.id).turboMask || 0;
    patchGameSettings({ turboMask: cur ^ bit });
  });
});

$('btnScreenshot').addEventListener('click', () => {
  const dataUrl = emu.captureScreenshot();
  if (!dataUrl) { showToast('Nenhuma imagem disponível.'); return; }
  const a = document.createElement('a');
  a.href = dataUrl;
  const safeName = (state.playingGame?.title || 'gsnes').replace(/[^a-z0-9_-]/gi, '_');
  a.download = `${safeName}_screenshot.png`;
  a.click();
  sfx.play('save');
  showToast('📸 Captura de tela salva!');
});

// Cloud Save Sync (OneDrive & Google Drive)
$('btnCloudPushSaves').addEventListener('click', async () => {
  const prov = state.cloudProv || 'onedrive';
  const odUrl = $('inpOdUrl').value.trim();
  const odToken = $('inpOdToken').value.trim();
  const gdUrl = $('inpGdUrl').value.trim();
  const gdKey = $('inpGdKey').value.trim();
  await patchGeneralSettings({ cloud: { odUrl, odToken, gdUrl, gdKey } });
  $('cloudStatus').textContent = 'Enviando perfis e saves para a nuvem...';
  try {
    const backupObj = await db.exportBackup();
    if (prov === 'onedrive') {
      await uploadBackupToOneDrive({ shareUrl: odUrl, token: odToken, backupObj });
    } else {
      await uploadBackupToGoogleDrive({ folderUrl: gdUrl, token: gdKey, backupObj });
    }
    sfx.play('save');
    $('cloudStatus').textContent = '✅ Saves e perfis enviados para a nuvem com sucesso!';
    showToast('☁️ Saves sincronizados na nuvem!');
  } catch (err) {
    $('cloudStatus').textContent = `Erro ao enviar saves: ${err.message}`;
    showToast(err.message, 4200);
  }
});

$('btnCloudPullSaves').addEventListener('click', async () => {
  const prov = state.cloudProv || 'onedrive';
  const odUrl = $('inpOdUrl').value.trim();
  const odToken = $('inpOdToken').value.trim();
  const gdUrl = $('inpGdUrl').value.trim();
  const gdKey = $('inpGdKey').value.trim();
  await patchGeneralSettings({ cloud: { odUrl, odToken, gdUrl, gdKey } });
  $('cloudStatus').textContent = 'Baixando saves da nuvem...';
  try {
    let data = null;
    if (prov === 'onedrive') {
      data = await downloadBackupFromOneDrive({ shareUrl: odUrl, token: odToken });
    } else {
      const isOAuth = gdKey.startsWith('ya29.');
      data = await downloadBackupFromGoogleDrive({ folderUrl: gdUrl, apiKey: isOAuth ? '' : gdKey, token: isOAuth ? gdKey : '' });
    }
    await db.importBackup(data);
    state.profiles = await db.getProfiles();
    if (state.activeProfile) {
      state.activeProfile = state.profiles.find((p) => p.id === state.activeProfile.id) || state.profiles[0];
      state.userGames = await db.getUserGames(state.activeProfile.id);
      applyAllSettings();
      renderDashboard();
    }
    sfx.play('load');
    $('cloudStatus').textContent = '✅ Saves e perfis restaurados da nuvem!';
    showToast('☁️ Saves baixados da nuvem!');
  } catch (err) {
    $('cloudStatus').textContent = `Erro ao baixar saves: ${err.message}`;
    showToast(err.message, 4200);
  }
});

// RetroAchievements Tab & Login
async function loadRetroAchievementsForSelected() {
  const ra = getGeneralSettings().ra;
  const listEl = $('raList');
  const statusEl = $('raStatus');
  if (!ra?.user || !ra?.token) {
    $('raLoginBox').classList.remove('hidden');
    listEl.innerHTML = '';
    return;
  }
  $('raLoginBox').classList.add('hidden');
  const game = state.playingGame || getFilteredGames()[state.selectedIdx];
  if (!game) {
    statusEl.textContent = `Conectado como ${ra.user}. Selecione um jogo na biblioteca para ver seus troféus oficiais.`;
    listEl.innerHTML = '';
    return;
  }
  statusEl.textContent = `Conectado como ${ra.user} • Buscando troféus de ${game.title}...`;
  listEl.innerHTML = '';
  try {
    const romBytes = await db.getRom(game.id);
    if (!romBytes) { statusEl.textContent = 'ROM não encontrada localmente.'; return; }
    const md5 = hashSnesRomMd5(romBytes);
    const res = await fetchGameRetroAchievements(ra.user, ra.token, md5);
    if (!res || !res.gameId || res.achievements.length === 0) {
      statusEl.textContent = `Conectado como ${ra.user} • Nenhum conjunto oficial encontrado para esta ROM (MD5: ${md5.slice(0, 8)}...).`;
      return;
    }
    const list = (state.playingGame && raRuntime.activeList.length > 0)
      ? raRuntime.activeList
      : res.achievements;
    const unlockedCount = list.filter((a) => a.unlocked).length;
    statusEl.textContent = `Conectado como ${ra.user} • ${res.title || game.title}: ${unlockedCount}/${list.length} desbloqueadas`;
    list.slice(0, 60).forEach((a) => {
      const row = document.createElement('div');
      row.className = 'ach-row' + (a.unlocked ? ' unlocked' : '');
      row.innerHTML = `
        <div class="ach-ico">${a.badge ? `<img src="${a.badge}" alt="" style="width:28px;height:28px;border-radius:6px;${a.unlocked ? '' : 'filter:grayscale(1) opacity(0.55);'}" />` : (a.unlocked ? '🏆' : '🔒')}</div>
        <div class="ach-info"><strong>${a.unlocked ? '✓ ' : ''}${a.title}</strong><small>${a.desc}</small></div>
        <div class="ach-pts">+${a.points}</div>
      `;
      listEl.appendChild(row);
    });
  } catch (err) {
    statusEl.textContent = `Erro ao consultar RetroAchievements: ${err.message}`;
  }
}

document.querySelectorAll('#segAchTab .sub-tab').forEach((b) => {
  b.addEventListener('click', () => {
    sfx.play('move');
    const tab = b.dataset.atab;
    document.querySelectorAll('#segAchTab .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
    $('achPaneLocal').classList.toggle('hidden', tab !== 'local');
    $('achPaneRa').classList.toggle('hidden', tab !== 'ra');
    if (tab === 'ra') loadRetroAchievementsForSelected();
  });
});

$('btnGameAchievements').addEventListener('click', () => {
  sfx.play('select');
  checkCollectionAchievements();
  const map = state.activeProfile?.achievements || {};
  $('achTotalG').textContent = `${calcGamerscore(map)}G`;
  document.querySelectorAll('#segAchTab .sub-tab').forEach((x) => x.classList.toggle('active', x.dataset.atab === 'ra'));
  $('achPaneLocal').classList.add('hidden');
  $('achPaneRa').classList.remove('hidden');
  $('modalAchievements').classList.remove('hidden');
  loadRetroAchievementsForSelected();
});

$('btnRaLogin').addEventListener('click', async () => {
  try {
    $('raStatus').textContent = 'Conectando ao RetroAchievements.org...';
    const creds = await loginRetroAchievements($('inpRaUser').value, $('inpRaPass').value);
    await patchGeneralSettings({ ra: { user: creds.user, token: creds.token } });
    $('inpRaPass').value = '';
    sfx.play('achievement');
    showToast(`RetroAchievements conectado: ${creds.user}!`);
    loadRetroAchievementsForSelected();
  } catch (err) {
    $('raStatus').textContent = `Erro: ${err.message}`;
    showToast(err.message, 4000);
  }
});

// P2P Online Multiplayer (WebRTC)
const netplay = new NetplaySession({
  onStatus: (msg) => {
    if ($('netplayStatus')) $('netplayStatus').textContent = msg;
  },
  onRemoteInput: (mask) => {
    if (netplay.role === 'host') emu.setInput(1, mask);
  },
  onRemoteStream: (stream) => {
    const vid = $('netplayVideo');
    vid.srcObject = stream;
    vid.classList.remove('hidden');
    $('emuCanvas').classList.add('hidden');
    $('modalNetplay').classList.add('hidden');
    $('guideOverlay').classList.add('hidden');
    showScreen('play');
    input.inGame = true;
    showToast('🌐 Conectado como Jogador 2 Online!');
  }
});

// Forward local P1 input to Host when playing as WebRTC Guest
const origOnMask = input.onMaskChange;
input.onMaskChange = (port, mask) => {
  if (netplay.role === 'guest' && port === 0) {
    netplay.sendInputMask(mask);
    return;
  }
  origOnMask(port, mask);
};

$('btnOpenNetplay').addEventListener('click', () => {
  sfx.play('select');
  $('modalNetplay').classList.remove('hidden');
});
$('btnCloseNetplay').addEventListener('click', () => {
  sfx.play('back');
  $('modalNetplay').classList.add('hidden');
});
$('txtNetLocal').addEventListener('click', () => {
  if (!$('txtNetLocal').value) return;
  navigator.clipboard?.writeText($('txtNetLocal').value).then(() => showToast('Código copiado!')).catch(() => {});
});
$('btnNetHost').addEventListener('click', async () => {
  try {
    const code = await netplay.createHostOffer($('emuCanvas'));
    $('txtNetLocal').value = code;
    navigator.clipboard?.writeText(code).catch(() => {});
    showToast('Sala criada! Código copiado para enviar ao P2.');
  } catch (err) {
    showToast('Erro WebRTC: ' + err.message, 4000);
  }
});
$('btnNetJoin').addEventListener('click', async () => {
  try {
    const remote = $('txtNetRemote').value.trim();
    if (!remote) { showToast('Cole o código da sala do Host primeiro.'); return; }
    const answer = await netplay.joinHostOffer(remote);
    $('txtNetLocal').value = answer;
    navigator.clipboard?.writeText(answer).catch(() => {});
    showToast('Resposta gerada e copiada! Envie de volta ao Host.');
  } catch (err) {
    showToast('Código inválido: ' + err.message, 4000);
  }
});
$('btnNetAccept').addEventListener('click', async () => {
  try {
    const remote = $('txtNetRemote').value.trim();
    if (!remote) { showToast('Cole o código de resposta do Jogador 2.'); return; }
    await netplay.acceptGuestAnswer(remote);
    showToast('Conectando Jogador 2...');
  } catch (err) {
    showToast('Erro ao aceitar P2: ' + err.message, 4000);
  }
});
$('btnNetDisconnect').addEventListener('click', () => {
  netplay.close();
  $('netplayVideo').classList.add('hidden');
  $('netplayVideo').srcObject = null;
  $('emuCanvas').classList.remove('hidden');
  showToast('Multiplayer online desconectado.');
});

window.addEventListener('gsnesBack', () => {
  // 1. Close any open modal first
  const modals = [
    'modalConfirmQuitApp', 'modalConfirmExit', 'modalAbout', 'modalOnboarding',
    'modalNetplay', 'modalCheats', 'modalAchievements', 'modalEditGame',
    'modalTheme', 'modalCloud', 'modalGeneral', 'modalMenu', 'modalCrop', 'modalProfile'
  ];
  for (const id of modals) {
    const el = $(id);
    if (el && !el.classList.contains('hidden')) {
      input.cancelCapture();
      sfx.play('back');
      if (id === 'modalOnboarding') closeTutorialModal();
      else el.classList.add('hidden');
      return;
    }
  }

  // 2. If in-game: toggle Guide Menu safely instead of closing the app!
  if (state.screen === 'play') {
    if (!$('guideOverlay').classList.contains('hidden')) {
      toggleGuideMenu(false);
    } else {
      selectGuideCat('game');
      toggleGuideMenu(true);
    }
    return;
  }

  // 3. On Dashboard or Profiles: ask for confirmation before closing the app
  sfx.play('back');
  $('modalConfirmQuitApp').classList.remove('hidden');
});

async function boot() {
  await db.initPersistence();
  state.profiles = await db.getProfiles();
  renderProfiles();
  showScreen('profiles');
  if (localStorage.getItem('gsnes_hide_tutorial') !== '1') {
    openTutorialModal(0);
  }
}

boot();
