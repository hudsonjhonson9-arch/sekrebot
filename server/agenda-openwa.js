// Pengirim WhatsApp via OpenWA untuk Agenda Surat Masuk & Disposisi (fail-soft).
const LINE = '━━━━━━━━━━━━━━━━━━';

const PIMPINAN_ROLES = new Set([
  'ADMIN', 'SUPERADMIN', 'SUPER_ADMIN', 'DEVELOPER',
  'PIMPINAN', 'KABAN', 'KEPALA', 'SEKRETARIS', 'KABID',
]);

export function canUserSubmitDisposisi(user) {
  if (!user) return false;
  const role = String(user.role || '').toUpperCase().trim();
  if (PIMPINAN_ROLES.has(role)) return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (perms.includes('arsip.disposisi') || perms.includes('admin.all') || perms.includes('*')) return true;
  const jab = String(user.jabatan || '').trim();
  if (/\b(kepala\s*(badan|bapperida|bidang)|sekretaris)\b/i.test(jab)) return true;
  return false;
}

function stripDataUrl(b64) {
  const s = String(b64 || '');
  const idx = s.indexOf('base64,');
  return idx !== -1 ? s.slice(idx + 7) : s;
}

export function parseMediaFromUrl(urlOrData, fallbackFilename = 'surat-masuk') {
  const raw = String(urlOrData || '').trim();
  if (!raw) return null;
  if (raw.startsWith('data:')) {
    const m = /^data:([^;,]+);base64,(.+)$/s.exec(raw);
    if (!m) return null;
    const mime = m[1];
    const ext = (mime.split('/')[1] || 'jpg').split('+')[0];
    const filename = fallbackFilename.includes('.') ? fallbackFilename : `${fallbackFilename}.${ext}`;
    return { base64: m[2], mime, filename };
  }
  if (/^https?:\/\//i.test(raw)) {
    const lower = raw.split('?')[0].toLowerCase();
    let mime = 'application/octet-stream';
    if (/\.(jpe?g)$/.test(lower)) mime = 'image/jpeg';
    else if (/\.png$/.test(lower)) mime = 'image/png';
    else if (/\.webp$/.test(lower)) mime = 'image/webp';
    else if (/\.pdf$/.test(lower)) mime = 'application/pdf';
    return { url: raw, mime, filename: fallbackFilename };
  }
  return null;
}

export function resolvePublicOrigin(req) {
  const envUrl = String(process.env.APP_PUBLIC_URL || process.env.PUBLIC_URL || '').trim().replace(/\/$/, '');
  if (envUrl) return envUrl;
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (host) return `${proto}://${host}`;
  return 'https://absensi.mindcloud.my.id';
}

export function buildDisposisiLink(suratId, req) {
  return `${resolvePublicOrigin(req)}/arsip.html?disposisi=${encodeURIComponent(String(suratId))}#agenda-surat`;
}

export function openwaSender({ url, apiKey, session = 'default', chatId }) {
  const base = String(url || '').replace(/\/$/, '');
  const headers = { 'Content-Type': 'application/json', ...(apiKey ? { 'X-Api-Key': apiKey } : {}) };
  let resolvedId = null;

  async function resolveSessionId() {
    if (resolvedId) return resolvedId;
    const r = await fetch(`${base}/api/sessions`, { headers: apiKey ? { 'X-Api-Key': apiKey } : {} });
    if (r.ok) {
      const list = await r.json().catch(() => []);
      const found = Array.isArray(list) ? list.find((s) => s.id === session || s.name === session) : null;
      if (found?.id) {
        resolvedId = found.id;
        return resolvedId;
      }
    }
    return session;
  }

  return async ({ text, chatId: ke, media }) => {
    const target = ke || chatId;
    if (!target) throw new Error('chatId OpenWA belum dikonfigurasi');
    const sid = await resolveSessionId();
    let endpoint = 'send-text';
    let body;
    if (media && (media.base64 || media.url)) {
      const mime = String(media.mime || 'application/octet-stream');
      const isImage = mime.startsWith('image/');
      endpoint = isImage ? 'send-image' : 'send-document';
      body = {
        chatId: target,
        ...(media.base64
          ? { base64: stripDataUrl(media.base64), mimetype: mime }
          : { url: media.url }),
        ...(media.filename || !isImage ? { filename: media.filename || 'lampiran' } : {}),
        ...(text ? { caption: text } : {}),
      };
    } else {
      body = { chatId: target, text };
    }
    const r = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}/messages/${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 400 || r.status === 404) resolvedId = null;
      throw new Error(d.message || `OpenWA HTTP ${r.status}`);
    }
    return d;
  };
}

let _cachedSender = undefined;
export function getAgendaOpenwaSender() {
  if (_cachedSender !== undefined) return _cachedSender;
  if (!process.env.OPENWA_URL) { _cachedSender = null; return null; }
  const chatId = process.env.OPENWA_AGENDA_GROUP || process.env.OPENWA_KET_GROUP || process.env.WA_GROUP_ID || '';
  if (!chatId) { _cachedSender = null; return null; }
  _cachedSender = openwaSender({
    url: process.env.OPENWA_URL,
    apiKey: process.env.OPENWA_API_KEY,
    session: process.env.OPENWA_SESSION || 'default',
    chatId,
  });
  return _cachedSender;
}

export function buildSuratMasukWaText(item, disposisiUrl) {
  const linkFile = item.drive_url || (/^https?:\/\//i.test(item.file_url || '') ? item.file_url : '');
  return `📥 *SURAT MASUK BARU*\n${LINE}\n`
    + `🔢 *No. Agenda* : ${item.nomor_agenda || '—'}\n`
    + `📄 *No. Surat*  : ${item.nomor_surat_asli || '—'}\n`
    + `📅 *Tgl. Surat* : ${item.tanggal_surat || '—'} (Diterima: ${item.tanggal_terima || '—'})\n`
    + `🏢 *Asal Surat* : ${item.asal_surat || '—'}\n`
    + `⚡ *Sifat*      : ${item.sifat || 'Biasa'}\n`
    + `📝 *Perihal*    :\n${item.perihal || '—'}\n`
    + (linkFile ? `📎 *Berkas*     : ${linkFile}\n` : '')
    + (disposisiUrl ? `\n✍️ *Link Disposisi Pimpinan*:\n${disposisiUrl}\n` : '')
    + `${LINE}\n_Dicatat oleh ${item.created_by || 'Admin TU'} • Login akun Pimpinan untuk mengisi disposisi_`;
}

export function buildDisposisiWaText({ surat = {}, disposisi = {}, disposisiUrl = '' }) {
  const dit = Array.isArray(disposisi.diteruskan_kepada)
    ? disposisi.diteruskan_kepada
    : (() => { try { return JSON.parse(disposisi.diteruskan_kepada || '[]'); } catch { return []; } })();
  const arahan = Array.isArray(disposisi.arahan)
    ? disposisi.arahan
    : (() => { try { return JSON.parse(disposisi.arahan || '[]'); } catch { return []; } })();
  return `📌 *DISPOSISI SURAT MASUK*\n${LINE}\n`
    + `🔢 *No. Agenda* : ${surat.nomor_agenda || '—'}\n`
    + `📄 *No. Surat*  : ${surat.nomor_surat_asli || '—'}\n`
    + `🏢 *Asal Surat* : ${surat.asal_surat || '—'}\n`
    + `📝 *Perihal*    : ${surat.perihal || '—'}\n\n`
    + `👤 *Dari*       : ${disposisi.pemberi_disposisi || 'Kepala BAPPERIDA'}\n`
    + `📅 *Tanggal*    : ${disposisi.tanggal_disposisi || '—'}\n`
    + (dit.length ? `➡️ *Diteruskan* : ${dit.join(', ')}\n` : '')
    + (arahan.length ? `📋 *Arahan*     : ${arahan.join(', ')}\n` : '')
    + (disposisi.catatan_instruksi ? `💬 *Catatan*    :\n${disposisi.catatan_instruksi}\n` : '')
    + (disposisi.batas_waktu ? `⏰ *Batas Waktu*: ${disposisi.batas_waktu}\n` : '')
    + (disposisiUrl ? `🔗 *Lihat Detail* : ${disposisiUrl}\n` : '')
    + `${LINE}\n_Status: ${disposisi.status_tindaklanjut || 'Didisposisi'} • Agenda Surat BAPPERIDA_`;
}

export function notifySuratMasukWa(item, req) {
  const send = getAgendaOpenwaSender();
  if (!send || !item) return;
  const disposisiUrl = buildDisposisiLink(item.id, req);
  const text = buildSuratMasukWaText(item, disposisiUrl);
  const rawFile = item.file_url || item.drive_url || '';
  const absFile = rawFile.startsWith('/') ? `${resolvePublicOrigin(req)}${rawFile}` : rawFile;
  const parsed = parseMediaFromUrl(absFile, item.file_name || `surat-masuk-${item.id}`);
  const media = parsed && (parsed.base64 || parsed.url) ? parsed : undefined;
  Promise.resolve(send({ text, ...(media ? { media } : {}) })).catch((err) => {
    console.error('[Agenda/WA] kirim surat masuk gagal:', err.message);
  });
}

export function notifyDisposisiWa({ surat, disposisi }, req) {
  const send = getAgendaOpenwaSender();
  if (!send || !disposisi) return;
  const disposisiUrl = surat?.id ? buildDisposisiLink(surat.id, req) : '';
  const text = buildDisposisiWaText({ surat, disposisi, disposisiUrl });
  Promise.resolve(send({ text })).catch((err) => {
    console.error('[Agenda/WA] kirim disposisi gagal:', err.message);
  });
}
