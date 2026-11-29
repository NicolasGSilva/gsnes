// GSNES Unified Games Folder & Persistent Android Storage Manager
// Supports:
// 1. Native Android APK (Capacitor Plugin 'GsnesFolder': SAF Games Folder + Persistent App Data dir)
// 2. Desktop Chrome/Edge (File System Access API: link local folder + auto-scan)
// 3. Fallback PWA / iOS (standard file picker + Persistent Storage API)

const ROM_EXT = /\.(sfc|smc|zip|fig|swc)$/i;

function getNativePlugin() {
  return window.Capacitor?.Plugins?.GsnesFolder || null;
}

export function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

class FolderManager {
  constructor() {
    this.pcDirHandle = null;
    this.folderName = localStorage.getItem('gsnes_folder_name') || '';
  }

  get mode() {
    if (getNativePlugin()) return 'android';
    if (typeof window.showDirectoryPicker === 'function') return 'desktop';
    return 'pwa';
  }

  hasFolderSupport() {
    return this.mode === 'android' || this.mode === 'desktop';
  }

  async getStorageInfo() {
    const native = getNativePlugin();
    if (native?.getStorageInfo) {
      try { return await native.getStorageInfo(); } catch (_) {}
    }
    let persisted = false;
    try {
      if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
    } catch (_) {}
    return { dataPath: persisted ? 'Armazenamento Persistente do Navegador' : 'Cache Local do Navegador', hasFolder: !!this.pcDirHandle, persisted };
  }

  async requestPersistentStorage() {
    const native = getNativePlugin();
    if (native?.requestStoragePermission) {
      try { await native.requestStoragePermission(); } catch (_) {}
    }
    let persisted = false;
    try {
      if (navigator.storage?.persist) persisted = await navigator.storage.persist();
    } catch (_) {}
    return persisted || !!native;
  }

  async exitApp() {
    const native = getNativePlugin();
    if (native?.exitApp) {
      try { await native.exitApp(); return true; } catch (_) {}
    }
    return false;
  }

  async saveAppData(key, obj) {
    const native = getNativePlugin();
    if (!native?.saveAppData) return false;
    try {
      await native.saveAppData({ key, value: JSON.stringify(obj) });
      return true;
    } catch (_) {
      return false;
    }
  }

  async loadAppData(key) {
    const native = getNativePlugin();
    if (!native?.loadAppData) return null;
    try {
      const res = await native.loadAppData({ key });
      return res?.value ? JSON.parse(res.value) : null;
    } catch (_) {
      return null;
    }
  }

  async pickFolder() {
    const native = getNativePlugin();
    if (native) {
      const res = await native.pickFolder();
      if (res?.name) {
        this.folderName = res.name;
        localStorage.setItem('gsnes_folder_name', res.name);
      }
      return res;
    }
    if (typeof window.showDirectoryPicker === 'function') {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.pcDirHandle = handle;
      this.folderName = handle.name;
      localStorage.setItem('gsnes_folder_name', handle.name);
      return { name: handle.name };
    }
    throw new Error('Seleção de pasta real disponível no APK Android ou Chrome/Edge no PC.');
  }

  async scanFolder() {
    const native = getNativePlugin();
    if (native) {
      const res = await native.listRoms();
      const entries = res?.files || [];
      const files = [];
      for (const entry of entries) {
        const data = await native.readRom({ uri: entry.uri });
        if (data?.base64) {
          const bytes = base64ToUint8(data.base64);
          files.push(new File([bytes], entry.name, { type: 'application/octet-stream' }));
        }
      }
      return files;
    }

    if (this.pcDirHandle) {
      const files = [];
      for await (const [, handle] of this.pcDirHandle.entries()) {
        if (handle.kind === 'file' && ROM_EXT.test(handle.name)) {
          files.push(await handle.getFile());
        }
      }
      return files;
    }
    return [];
  }

  async storeInFolder(file, move = false) {
    const native = getNativePlugin();
    if (native) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await native.writeRom({
        name: file.name,
        base64: uint8ToBase64(bytes),
        move
      });
      return true;
    }
    if (this.pcDirHandle) {
      const fh = await this.pcDirHandle.getFileHandle(file.name, { create: true });
      const writable = await fh.createWritable();
      await writable.write(await file.arrayBuffer());
      await writable.close();
      return true;
    }
    return false;
  }
}

export const folderManager = new FolderManager();
