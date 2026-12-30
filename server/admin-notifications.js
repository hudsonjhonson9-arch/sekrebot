// Notifikasi in-app real-time (tabel notifications + SSE stream) khusus admin
// saat pegawai mengajukan IZIN (status PENDING). Semua operasi DB dan stream
// bersifat fail-soft agar tidak pernah memblokir penyimpanan pengajuan izin.
import { hasAnyPerm } from './auth.js';
import { isKabidScopedUser, sameBidang } from './izin-scope.js';

const ADMIN_ROLE_SET = new Set([
  'ADMIN',
  'SUPERADMIN',
  'SUPER_ADMIN',
  'KEPALA',
  'SEKRETARIS',
  'KABID',
  'IRBAN',
]);

const IZIN_ADMIN_PERMS = ['keterangan.approve', 'admin.izin'];

function normalizeRole(role) {
  return String(role || '').trim().toUpperCase().replace(/\s+/g, '_');
}

function parsePermissions(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

export function isIzinAdminUser(user) {
  if (!user) return false;
  if (user.is_admin === true || user.is_admin === 'true' || Number(user.is_admin) === 1) return true;
  const normRole = normalizeRole(user.role);
  if (ADMIN_ROLE_SET.has(normRole)) return true;
  const perms = parsePermissions(user.permissions ?? user.role_permissions);
  return hasAnyPerm({ role: normRole, permissions: perms }, IZIN_ADMIN_PERMS);
}

function truncateText(text, maxLen = 220) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '-';
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

export function buildIzinAdminNotifContent({ nama, nip, tglRange, durasi, ket }) {
  const cleanNama = String(nama || 'Pegawai').trim() || 'Pegawai';
  const cleanNip = String(nip || '').trim();
  const cleanRange = String(tglRange || '-').trim() || '-';
  const hari = Math.max(1, Number(durasi) || 1);
  const alasan = truncateText(ket, 220);
  const title = `Pengajuan Izin Baru - ${cleanNama}`;
  const nipPart = cleanNip ? ` (NIP ${cleanNip})` : '';
  const message = `${cleanNama}${nipPart} mengajukan IZIN (${cleanRange}, ${hari} hari): ${alasan}`;
  return { title, message };
}

function writeSseEvent(res, eventName, payload) {
  const data = JSON.stringify(payload);
  res.write(`event: ${eventName}\ndata: ${data}\n\n`);
}

export function createAdminNotificationHub({ query, heartbeatMs = 25000 } = {}) {
  const clients = new Set();

  async function findAdminRecipients(instansiId, empBidang = '') {
    if (typeof query !== 'function') return [];
    const inst = String(instansiId || 'bapperida').trim() || 'bapperida';
    let rows = [];
    try {
      const res = await query(
        `SELECT u.id::text AS id, COALESCE(u."NIP", '') AS nip, u.role, u.is_admin, u.instansi_id,
                u.bidang, u."Jabatan" AS jabatan, ar.permissions AS role_permissions
         FROM user_list u
         LEFT JOIN absen_roles ar ON ar.id = UPPER(REPLACE(TRIM(COALESCE(u.role, '')), ' ', '_'))
         WHERE UPPER(COALESCE(u."Status", 'AKTIF')) NOT IN ('NONAKTIF', 'INACTIVE')
           AND (
             u.instansi_id = $1
             OR UPPER(TRIM(COALESCE(u.role, ''))) IN ('SUPERADMIN', 'SUPER ADMIN')
           )`,
        [inst],
      );
      rows = Array.isArray(res?.rows) ? res.rows : [];
    } catch (_) {
      try {
        const res = await query(
          `SELECT id::text AS id, COALESCE("NIP", '') AS nip, role, is_admin, instansi_id, bidang, "Jabatan" AS jabatan
           FROM user_list
           WHERE UPPER(COALESCE("Status", 'AKTIF')) NOT IN ('NONAKTIF', 'INACTIVE')
             AND (
               instansi_id = $1
               OR UPPER(TRIM(COALESCE(role, ''))) IN ('SUPERADMIN', 'SUPER ADMIN')
             )`,
          [inst],
        );
        rows = Array.isArray(res?.rows) ? res.rows : [];
      } catch (err) {
        console.warn('[admin-notif] gagal memuat daftar admin:', err?.message || err);
        return [];
      }
    }

    const seen = new Set();
    const recipients = [];
    for (const row of rows) {
      if (!isIzinAdminUser(row)) continue;
      if (isKabidScopedUser(row) && !sameBidang(row.bidang, empBidang)) continue;
      const nip = String(row.nip || '').trim();
      const id = String(row.id || '').trim();
      const targetUserId = nip || id;
      if (!targetUserId || seen.has(targetUserId)) continue;
      seen.add(targetUserId);
      recipients.push({
        id,
        nip,
        targetUserId,
        instansi_id: row.instansi_id || inst,
      });
    }
    return recipients;
  }

  function broadcastToInstansi(instansiId, eventName, payload, empBidang = '') {
    const inst = String(instansiId || 'bapperida').trim() || 'bapperida';
    let delivered = 0;
    for (const client of clients) {
      const sameInst = client.isSuperadmin || !client.instansiId || client.instansiId === inst;
      if (!sameInst) continue;
      if (client.isKabidScoped && !sameBidang(client.bidang, empBidang)) continue;
      try {
        writeSseEvent(client.res, eventName, payload);
        delivered += 1;
      } catch (_) {
        client.cleanup();
      }
    }
    return delivered;
  }

  async function notifyIzinPending({
    idKet = '',
    nama = '',
    nip = '',
    jabatan = '',
    bidang = '',
    ket = '',
    tglRange = '',
    durasi = 1,
    instansi_id = 'bapperida',
  } = {}) {
    const inst = String(instansi_id || 'bapperida').trim() || 'bapperida';
    const { title, message } = buildIzinAdminNotifContent({ nama, nip, tglRange, durasi, ket });
    const createdAt = new Date().toISOString();
    const recipients = await findAdminRecipients(inst, bidang);

    let savedId = null;
    if (typeof query === 'function' && recipients.length > 0) {
      const inserted = await Promise.all(
        recipients.map(async (adm) => {
          try {
            const r = await query(
              `INSERT INTO notifications (user_id, title, message, type, is_read)
               VALUES ($1, $2, $3, 'izin_pending', false)
               RETURNING id, created_at`,
              [adm.targetUserId, title, message],
            );
            return r?.rows?.[0] || null;
          } catch (err) {
            console.warn('[admin-notif] gagal simpan ke tabel notifications:', err?.message || err);
            return null;
          }
        }),
      );
      const firstRow = inserted.find((row) => row && row.id != null);
      if (firstRow) savedId = firstRow.id;
    }

    const eventPayload = {
      id: savedId || `${idKet || 'izin'}_${Date.now()}`,
      id_ket: String(idKet || ''),
      type: 'izin_pending',
      title,
      message,
      nama: String(nama || 'Pegawai').trim() || 'Pegawai',
      nip: String(nip || '').trim(),
      jabatan: String(jabatan || '').trim(),
      bidang: String(bidang || '').trim(),
      tgl_range: String(tglRange || '').trim(),
      durasi: Math.max(1, Number(durasi) || 1),
      keterangan: truncateText(ket, 220),
      instansi_id: inst,
      created_at: createdAt,
    };

    const delivered = broadcastToInstansi(inst, 'izin_pending', eventPayload, bidang);
    return {
      recipients: recipients.map((r) => r.targetUserId),
      delivered,
      payload: eventPayload,
    };
  }

  function notifyIzinResolved({
    idKet = '',
    status = 'DISETUJUI',
    nama = '',
    nip = '',
    bidang = '',
    instansi_id = 'bapperida',
  } = {}) {
    const inst = String(instansi_id || 'bapperida').trim() || 'bapperida';
    const payload = {
      id_ket: String(idKet || ''),
      status: String(status || 'DISETUJUI').toUpperCase(),
      nama: String(nama || '').trim(),
      nip: String(nip || '').trim(),
      bidang: String(bidang || '').trim(),
      instansi_id: inst,
      updated_at: new Date().toISOString(),
    };
    const delivered = broadcastToInstansi(inst, 'izin_resolved', payload, bidang);
    return { delivered, payload };
  }

  function subscribe(req, res) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const normRole = normalizeRole(req.user?.role);
    const client = {
      res,
      userId: String(req.user?.id || '').trim(),
      nip: String(req.user?.nip || '').trim(),
      instansiId: String(req.user?.instansi_id || '').trim(),
      bidang: String(req.user?.bidang || '').trim(),
      isKabidScoped: isKabidScopedUser(req.user),
      isSuperadmin: normRole === 'SUPERADMIN' || normRole === 'SUPER_ADMIN',
      timer: null,
      cleanup: null,
    };

    let closed = false;
    client.cleanup = () => {
      if (closed) return;
      closed = true;
      if (client.timer) {
        clearInterval(client.timer);
        client.timer = null;
      }
      clients.delete(client);
    };

    clients.add(client);

    try {
      res.write(': connected\n\n');
    } catch (_) {
      client.cleanup();
      return client;
    }

    if (heartbeatMs > 0) {
      client.timer = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch (_) {
          client.cleanup();
        }
      }, heartbeatMs);
      if (typeof client.timer.unref === 'function') client.timer.unref();
    }

    if (typeof req.on === 'function') {
      req.on('close', client.cleanup);
      req.on('error', client.cleanup);
    }
    return client;
  }

  function closeAll() {
    for (const client of Array.from(clients)) {
      try {
        client.res.end();
      } catch (_) {}
      client.cleanup();
    }
  }

  return {
    notifyIzinPending,
    notifyIzinResolved,
    subscribe,
    closeAll,
    get clientCount() {
      return clients.size;
    },
  };
}
