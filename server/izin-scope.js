// Aturan cakupan (scope) persetujuan & tampilan konfirmasi izin/keterangan.
//
// - Jika role pengguna memiliki daftar `permissions` eksplisit dari tabel absen_roles
//   (bukan SUPERADMIN / wildcard '*'), maka matriks hak akses role menjadi sumber
//   kebenaran utama (mencabut `admin.izin` & `keterangan.approve` langsung mematikan
//   akses konfirmasi; mencabut `keterangan.create` mematikan pengajuan izin).
// - Global approver (ADMIN, SUPERADMIN, KEPALA, SEKRETARIS, IRBAN, KASUBAG UMUM):
//   melihat dan mengonfirmasi pengajuan izin seluruh pegawai di instansinya.
// - KABID (baik via role='KABID' — meskipun is_admin=true dari absen-roles-db —
//   maupun via Jabatan 'Kepala Bidang' / 'Kabid'):
//   HANYA dapat melihat dan mengonfirmasi pengajuan izin pegawai di bidangnya sendiri.

export const GLOBAL_IZIN_APPROVER_ROLES = new Set([
  'ADMIN',
  'SUPERADMIN',
  'SUPER_ADMIN',
  'DEVELOPER',
  'PIMPINAN',
  'KABAN',
  'KEPALA',
  'SEKRETARIS',
  'IRBAN',
  'INSPEKTUR',
  'KASUBAG',
  'KASUBBAG',
]);

export const GLOBAL_IZIN_JABATAN_RE = /\b(kepala\s*(badan|bapperida|dinas)|sekretaris|kasubag\s*umum|kasubbag\s*umum|kepala\s*sub\s*bagian\s*umum)\b/i;
export const KABID_JABATAN_RE = /\b(kepala\s*bidang|kabid|ka\.?\s*bid)\b/i;

const APPROVE_PERMS = ['keterangan.approve', 'admin.izin', 'izin.approve', 'admin.keterangan'];
const CREATE_PERMS = ['keterangan.create', 'keterangan.approve', 'admin.izin'];
const VIEW_PERMS = ['keterangan.view', 'keterangan.create', 'keterangan.approve', 'admin.izin'];

export function normalizeRoleKey(role) {
  return String(role || '').trim().toUpperCase().replace(/\s+/g, '_');
}

export function normalizeBidang(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function sameBidang(a, b) {
  const na = normalizeBidang(a);
  const nb = normalizeBidang(b);
  return Boolean(na && nb && na === nb);
}

function getExplicitPerms(u) {
  const p = u?.permissions;
  return Array.isArray(p) && p.length > 0 ? p : null;
}

function matchAnyPerm(perms, requiredList) {
  if (!Array.isArray(perms) || !perms.length) return false;
  if (perms.includes('*')) return true;
  return requiredList.some((req) => {
    if (perms.includes(req)) return true;
    const mod = String(req).split('.')[0];
    return Boolean(mod && perms.includes(`${mod}.*`));
  });
}

// Menentukan apakah seorang pengguna termasuk KABID yang dibatasi ke bidangnya sendiri.
// Sengaja memeriksa role === 'KABID' lebih dulu daripada is_admin karena
// absen-roles-db.js menandai MEDIA_ROLE_IDS (termasuk KABID) dengan is_admin = true.
export function isKabidScopedUser(user) {
  if (!user) return false;
  const role = normalizeRoleKey(user.role);
  if (GLOBAL_IZIN_APPROVER_ROLES.has(role)) return false;
  if (role === 'KABID') return true;
  const jab = String(user.jabatan || user.Jabatan || '');
  if (GLOBAL_IZIN_JABATAN_RE.test(jab)) return false;
  return KABID_JABATAN_RE.test(jab);
}

export function canViewKeterangan(req) {
  const u = req?.user;
  if (!u) return false;
  const role = normalizeRoleKey(u.role);
  if (role === 'SUPERADMIN' || role === 'SUPER_ADMIN') return true;
  const perms = getExplicitPerms(u);
  if (!perms) return true;
  return matchAnyPerm(perms, VIEW_PERMS);
}

export function canCreateKeterangan(req) {
  const u = req?.user;
  if (!u) return false;
  const role = normalizeRoleKey(u.role);
  if (role === 'SUPERADMIN' || role === 'SUPER_ADMIN') return true;
  const perms = getExplicitPerms(u);
  if (!perms) return true;
  return matchAnyPerm(perms, CREATE_PERMS);
}

async function lookupUserJabatanBidang(u, query) {
  const hasJab = typeof u?.jabatan === 'string' && u.jabatan.trim() !== '';
  const hasBid = typeof u?.bidang === 'string' && u.bidang.trim() !== '';
  if (hasJab && hasBid) {
    return { jabatan: u.jabatan.trim(), bidang: u.bidang.trim() };
  }
  let jabatan = String(u?.jabatan || '').trim();
  let bidang = String(u?.bidang || '').trim();
  if (typeof query !== 'function') return { jabatan, bidang };
  const nip = String(u?.nip || '').trim();
  const uid = String(u?.id || '').trim();
  if (!nip && !uid) return { jabatan, bidang };
  try {
    const r = await query(
      `SELECT "Jabatan" AS jabatan, bidang FROM user_list WHERE ($1 <> '' AND "NIP" = $1) OR ($2 <> '' AND id::text = $2) LIMIT 1`,
      [nip, uid]
    );
    const row = r?.rows?.[0];
    if (row) {
      if (!jabatan && row.jabatan) jabatan = String(row.jabatan).trim();
      if (!bidang && row.bidang) bidang = String(row.bidang).trim();
    }
  } catch (_) {}
  return { jabatan, bidang };
}

export async function resolveIzinApproverScope(req, query, opts = {}) {
  const u = req?.user;
  if (!u) return { allowed: false, scope: 'self', bidang: '', jabatan: '' };
  const doLookup = opts.skipDbLookup ? null : query;

  const role = normalizeRoleKey(u.role);
  if (role === 'SUPERADMIN' || role === 'SUPER_ADMIN') {
    return { allowed: true, scope: 'all', bidang: '', jabatan: String(u.jabatan || '') };
  }

  // Jika role memiliki matriks permissions eksplisit dari absen_roles, hormati sepenuhnya:
  // mencabut admin.izin & keterangan.approve langsung menonaktifkan persetujuan izin.
  const explicitPerms = getExplicitPerms(u);
  if (explicitPerms) {
    if (!matchAnyPerm(explicitPerms, APPROVE_PERMS)) {
      return { allowed: false, scope: 'self', bidang: '', jabatan: String(u.jabatan || '') };
    }
    if (role === 'KABID') {
      const { jabatan, bidang } = await lookupUserJabatanBidang(u, doLookup);
      return { allowed: true, scope: 'bidang', bidang, jabatan };
    }
    if (GLOBAL_IZIN_APPROVER_ROLES.has(role)) {
      return { allowed: true, scope: 'all', bidang: '', jabatan: String(u.jabatan || '') };
    }
    const { jabatan, bidang } = await lookupUserJabatanBidang(u, doLookup);
    if (!GLOBAL_IZIN_JABATAN_RE.test(jabatan) && KABID_JABATAN_RE.test(jabatan)) {
      return { allowed: true, scope: 'bidang', bidang, jabatan };
    }
    return { allowed: true, scope: 'all', bidang, jabatan };
  }

  // Fallback untuk sesi/mock tanpa daftar permissions absen_roles
  if (GLOBAL_IZIN_APPROVER_ROLES.has(role)) {
    return { allowed: true, scope: 'all', bidang: '', jabatan: String(u.jabatan || '') };
  }

  if (role === 'KABID') {
    const { jabatan, bidang } = await lookupUserJabatanBidang(u, doLookup);
    return { allowed: true, scope: 'bidang', bidang, jabatan };
  }

  const { jabatan, bidang } = await lookupUserJabatanBidang(u, doLookup);
  if (GLOBAL_IZIN_JABATAN_RE.test(jabatan)) {
    return { allowed: true, scope: 'all', bidang, jabatan };
  }
  if (KABID_JABATAN_RE.test(jabatan)) {
    return { allowed: true, scope: 'bidang', bidang, jabatan };
  }

  if (u.is_admin === true || u.is_admin === 'true' || Number(u.is_admin) === 1) {
    return { allowed: true, scope: 'all', bidang, jabatan };
  }

  return { allowed: false, scope: 'self', bidang, jabatan };
}
