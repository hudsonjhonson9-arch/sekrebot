import { fileIdFromDriveUrl } from './media-payload.js';

const TIMEOUT_MS = 45_000;
const ARSIP_UPLOAD_TIMEOUT_MS = 120_000;
export const DEFAULT_ARSIP_GAS_URL = 'https://script.google.com/macros/s/AKfycbyjrDE_5NnsTsKSyRvEwLLMJH3lWeGsg7jpM44btardExAFX1Vxvp246pazjQdH4UL5/exec';

function cleanEnv_(raw) {
  let v = String(raw || '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

function cleanUrl_(raw) {
  return cleanEnv_(raw).replace(/\/+$/, '');
}

// Fail-fast saat dipanggil, bukan saat import: test meng-import modul tanpa env.
// Token ikut di query string karena Apps Script tidak mengekspos custom header ke
// doGet/doPost -- satu-satunya channel yang tersedia adalah e.parameter.
function gasUrl_(path = '') {
  const base = cleanUrl_(process.env.GAS_WEBAPP_URL);
  if (!base) throw new Error('GAS_WEBAPP_URL belum diset');
  const token = cleanEnv_(process.env.GAS_SHARED_SECRET);
  if (!token) throw new Error('GAS_SHARED_SECRET belum diset');
  const full = base + path;
  const sep = full.indexOf('?') === -1 ? '?' : '&';
  return full + sep + 'token=' + encodeURIComponent(token);
}

async function callGas_(path, init = {}) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(gasUrl_(path), { ...init, signal: ctrl.signal });
    let json;
    try {
      json = await res.json();
    } catch {
      // body HTML = halaman login Google, artinya deployment belum dibuka untuk
      // "Anyone". Status tetap 200, jadi "HTTP 200" saja akan menyesatkan.
      throw new Error(`Apps Script HTTP ${res.status} (respons bukan JSON — cek izin deploy "Anyone" dan URL /exec)`);
    }
    // `?.` menutup dua kasus: body JSON `null` dan body `{}` tanpa field ok
    if (!res.ok || !json?.ok) {
      // pesan dari Apps Script diteruskan apa adanya (mis. batas 10 MB)
      throw new Error(json?.message || `Apps Script HTTP ${res.status}`);
    }
    return json;
  } finally {
    clearTimeout(tid);
  }
}

export function gasHealth() {
  // path mulai '?' bukan '/?' — base sudah berakhir /exec, tambahan '/' menghasilkan
  // /exec/ yang dijawab 404 oleh Google.
  return callGas_('?action=health');
}

export async function gasUpsert({ filename, mimeType, dataBase64, fileId }) {
  // dataBase64 dikirim verbatim, tanpa re-wrap: Code.gs menghitung panjang string
  // sebelum decode dan akan 413 kalau ada line break. Buffer#toString('base64')
  // sudah tidak menghasilkan newline.
  const out = await callGas_('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'mediaUpsert', filename, mimeType, dataBase64, fileId: fileId || null }),
  });
  if (!out.fileId || !out.url) throw new Error('Apps Script tidak mengembalikan fileId');
  return { fileId: out.fileId, url: out.url };
}

// Upload dokumen arsip / agenda surat / kertas kerja (PDF, DOCX, XLSX, gambar)
// ke Google Drive melalui Apps Script Arsip Digital (peta-ekonomi Code.gs mode
// direct dengan group: true agar tidak menduplikasi POST /api/docs di sisi GAS).
export async function gasArsipUpload({ filename, mimeType, dataBase64, title }) {
  const targetUrl = cleanUrl_(process.env.ARSIP_GAS_WEBAPP_URL) || DEFAULT_ARSIP_GAS_URL;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), ARSIP_UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'direct',
        file: dataBase64,
        filename,
        mimeType: mimeType || 'application/octet-stream',
        title: String(title || filename).trim(),
        group: true,
      }),
      signal: ctrl.signal,
    });
    let json;
    try {
      json = await res.json();
    } catch {
      throw new Error(`Apps Script Arsip HTTP ${res.status} (respons bukan JSON — cek ARSIP_GAS_WEBAPP_URL dan izin deploy "Anyone")`);
    }
    if (!res.ok || json?.error) {
      throw new Error(json?.error || json?.message || `Apps Script Arsip HTTP ${res.status}`);
    }
    const fileId = json?.fileId || '';
    const url = json?.fileUrl || json?.url || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');
    if (!fileId && !url) throw new Error('Apps Script Arsip tidak mengembalikan fileId atau URL');
    return { fileId, url, size: json?.size || null };
  } finally {
    clearTimeout(tid);
  }
}

// Code.gs hanya menerima id file Drive polos, bukan URL — URL disimpan di DB,
// jadi id diekstrak di sisi server ini.
export function existingFileId(previousUrl) {
  return fileIdFromDriveUrl(previousUrl);
}
