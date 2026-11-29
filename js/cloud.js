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
