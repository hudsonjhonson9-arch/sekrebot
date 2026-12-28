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

// Deteksi format biner nyata dari magic bytes agar file yang ekstensinya salah
// (mis. gambar WhatsApp berformat WebP/PNG yang tersimpan sebagai .jpeg) tetap
// cocok dengan validasi isi file di Apps Script.
function normalizeArsipFile_({ filename, mimeType, dataBase64 }) {
  const rawName = String(filename || 'dokumen.bin').trim();
  let nextName = rawName;
  let nextMime = mimeType || 'application/octet-stream';
  try {
    const head = Buffer.from(String(dataBase64 || '').slice(0, 32), 'base64');
    if (head.length >= 12) {
      const extM = rawName.match(/\.([A-Za-z0-9]+)$/);
      const ext = extM ? extM[1].toLowerCase() : '';
      const base = extM ? rawName.slice(0, -extM[0].length) : rawName;
      let detected = null;
      if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) {
        detected = { exts: ['jpg', 'jpeg'], ext: 'jpg', mime: 'image/jpeg' };
      } else if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47) {
        detected = { exts: ['png'], ext: 'png', mime: 'image/png' };
      } else if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
                 head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) {
        detected = { exts: ['webp'], ext: 'webp', mime: 'image/webp' };
      } else if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38) {
        detected = { exts: ['gif'], ext: 'gif', mime: 'image/gif' };
      } else if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) {
        detected = { exts: ['pdf'], ext: 'pdf', mime: 'application/pdf' };
      }
      if (detected && !detected.exts.includes(ext)) {
        nextName = `${base}.${detected.ext}`;
        nextMime = detected.mime;
      }
    }
  } catch (_) {}
  return { filename: nextName, mimeType: nextMime };
}

// Upload dokumen arsip / agenda surat / kertas kerja (PDF, DOCX, XLSX, gambar)
// ke Google Drive melalui Apps Script Arsip Digital (peta-ekonomi Code.gs mode
// direct dengan group: true agar tidak menduplikasi POST /api/docs di sisi GAS).
export async function gasArsipUpload({ filename, mimeType, dataBase64, title }) {
  const targetUrl = cleanUrl_(process.env.ARSIP_GAS_WEBAPP_URL) || DEFAULT_ARSIP_GAS_URL;
  const norm = normalizeArsipFile_({ filename, mimeType, dataBase64 });
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), ARSIP_UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'direct',
        file: dataBase64,
        filename: norm.filename,
        mimeType: norm.mimeType,
        title: String(title || norm.filename).trim(),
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
