// GSNES Cloud Store / Download Area (Google Drive API v3 + OneDrive Microsoft Graph + JSON Catalog)
// 100% client-side — supports listing ROMs with automatic cover preview, Downloading to Library, and Play Now (in-RAM)!

const ROM_EXT = /\.(sfc|smc|zip|fig|swc)$/i;

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

export function extractGDriveFolderId(input) {
  const s = (input || '').trim();
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : s;
}

// List ROMs from Google Drive folder (API Key for shared folders OR Bearer Token for private folders)
export async function listGoogleDrive({ folderUrl, apiKey, token }) {
  const folderId = extractGDriveFolderId(folderUrl);
  if (!folderId) throw new Error('Informe o link ou ID da pasta do Google Drive.');
  if (!apiKey && !token) throw new Error('Informe uma API Key do Google (pasta compartilhada) ou Token OAuth (pasta privada).');

  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent('files(id,name,size,mimeType)');
  let url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=200`;
  if (apiKey && !token) url += `&key=${encodeURIComponent(apiKey.trim())}`;

  const headers = token ? { Authorization: `Bearer ${token.trim()}` } : {};
  const resp = await fetch(url, { headers });
  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => '');
    throw new Error(`Google Drive erro ${resp.status}: ${errTxt.slice(0, 140) || 'Verifique o link da pasta e a chave/token.'}`);
  }
  const data = await resp.json();
  return (data.files || [])
    .filter((f) => ROM_EXT.test(f.name || ''))
    .map((f) => ({
      provider: 'gdrive',
      remoteId: f.id,
      name: f.name,
      size: parseInt(f.size || '0', 10) || 0,
      downloadUrl: `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media` + (apiKey && !token ? `&key=${encodeURIComponent(apiKey.trim())}` : ''),
      authToken: token ? token.trim() : null
    }));
}

// List ROMs from OneDrive shared folder link (via Microsoft Graph API + Bearer Token)
export async function listOneDrive({ shareUrl, token }) {
  const cleanUrl = (shareUrl || '').trim();
  const cleanTok = (token || '').trim();
  if (!cleanUrl) throw new Error('Informe o link compartilhado da pasta do OneDrive.');
  if (!cleanTok) {
    throw new Error('A Microsoft exige um Token do Graph para links 1drv.ms/f/c/. Clique em "Como pegar Token" abaixo para gerar em 15s.');
  }

  const encoded = 'u!' + toBase64Url(cleanUrl);
  const url = `https://graph.microsoft.com/v1.0/shares/${encoded}/driveItem/children?$top=200&$select=id,name,size,file,@microsoft.graph.downloadUrl`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${cleanTok}` }
  });
  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => '');
    throw new Error(`OneDrive erro ${resp.status}: ${errTxt.slice(0, 140) || 'Token expirado ou sem permissão.'}`);
  }
  const data = await resp.json();
  return (data.value || [])
    .filter((f) => f.file && ROM_EXT.test(f.name || ''))
    .map((f) => ({
      provider: 'onedrive',
      remoteId: f.id,
      name: f.name,
      size: f.size || 0,
      downloadUrl: f['@microsoft.graph.downloadUrl'] || `https://graph.microsoft.com/v1.0/shares/${encoded}/items/${f.id}/content`,
      authToken: f['@microsoft.graph.downloadUrl'] ? null : cleanTok
    }));
}

// Download a single remote ROM into a browser File object
export async function downloadCloudRom(item) {
  const headers = item.authToken ? { Authorization: `Bearer ${item.authToken}` } : {};
  const resp = await fetch(item.downloadUrl, { headers });
  if (!resp.ok) {
    throw new Error(`Falha ao baixar ${item.name} (HTTP ${resp.status}).`);
  }
  const buf = await resp.arrayBuffer();
  return new File([buf], item.name, { type: 'application/octet-stream' });
}


// =========================================================================
// CLOUD SAVE SYNC (v2.0.0 — Upload & Download gsnes-cloud-saves.json)
// =========================================================================
const CLOUD_SAVE_FILE = 'gsnes-cloud-saves.json';

export async function uploadBackupToOneDrive({ shareUrl, token, backupObj }) {
  const cleanUrl = (shareUrl || '').trim();
  const cleanTok = (token || '').trim();
  if (!cleanUrl || !cleanTok) throw new Error('Informe o link da pasta OneDrive e o Token do Graph.');
  const encoded = 'u!' + toBase64Url(cleanUrl);
  const url = `https://graph.microsoft.com/v1.0/shares/${encoded}/driveItem:/${CLOUD_SAVE_FILE}:/content`;
  const resp = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${cleanTok}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(backupObj)
  });
  if (!resp.ok) throw new Error(`OneDrive erro ${resp.status} ao enviar saves.`);
  return true;
}

export async function downloadBackupFromOneDrive({ shareUrl, token }) {
  const cleanUrl = (shareUrl || '').trim();
  const cleanTok = (token || '').trim();
  if (!cleanUrl || !cleanTok) throw new Error('Informe o link da pasta OneDrive e o Token do Graph.');
  const encoded = 'u!' + toBase64Url(cleanUrl);
  const url = `https://graph.microsoft.com/v1.0/shares/${encoded}/driveItem:/${CLOUD_SAVE_FILE}:/content`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${cleanTok}` } });
  if (!resp.ok) throw new Error(`Nenhum backup de saves encontrado no OneDrive (HTTP ${resp.status}).`);
  return await resp.json();
}

export async function uploadBackupToGoogleDrive({ folderUrl, token, backupObj }) {
  const folderId = extractGDriveFolderId(folderUrl);
  const cleanTok = (token || '').trim();
  if (!folderId || !cleanTok.startsWith('ya29.')) {
    throw new Error('Para enviar saves ao Google Drive, informe o link da pasta e um Token OAuth (ya29...).');
  }
  // Check if file already exists
  const q = encodeURIComponent(`'${folderId}' in parents and name = '${CLOUD_SAVE_FILE}' and trashed = false`);
  const listResp = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${cleanTok}` }
  });
  const listData = await listResp.json();
  const existingId = listData?.files?.[0]?.id;

  const content = JSON.stringify(backupObj);
  if (existingId) {
    const resp = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${cleanTok}`, 'Content-Type': 'application/json' },
      body: content
    });
    if (!resp.ok) throw new Error(`Google Drive erro ${resp.status} ao atualizar saves.`);
    return true;
  }

  const boundary = 'gsnes_sync_boundary';
  const meta = JSON.stringify({ name: CLOUD_SAVE_FILE, parents: [folderId] });
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanTok}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body
  });
  if (!resp.ok) throw new Error(`Google Drive erro ${resp.status} ao criar backup.`);
  return true;
}

export async function downloadBackupFromGoogleDrive({ folderUrl, apiKey, token }) {
  const folderId = extractGDriveFolderId(folderUrl);
  if (!folderId || (!apiKey && !token)) throw new Error('Informe o link da pasta e a API Key ou Token do Google Drive.');
  const q = encodeURIComponent(`'${folderId}' in parents and name = '${CLOUD_SAVE_FILE}' and trashed = false`);
  let listUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`;
  if (apiKey && !token) listUrl += `&key=${encodeURIComponent(apiKey.trim())}`;
  const headers = token ? { Authorization: `Bearer ${token.trim()}` } : {};
  const listResp = await fetch(listUrl, { headers });
  if (!listResp.ok) throw new Error(`Google Drive erro ${listResp.status}.`);
  const listData = await listResp.json();
  const fileId = listData?.files?.[0]?.id;
  if (!fileId) throw new Error('Nenhum arquivo de saves (gsnes-cloud-saves.json) encontrado nessa pasta.');

  let dlUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
  if (apiKey && !token) dlUrl += `&key=${encodeURIComponent(apiKey.trim())}`;
  const dlResp = await fetch(dlUrl, { headers });
  if (!dlResp.ok) throw new Error(`Falha ao baixar saves (HTTP ${dlResp.status}).`);
  return await dlResp.json();
}
