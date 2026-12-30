import express from 'express';
import crypto from 'node:crypto';
import { sameInstansi, hasAnyPerm } from './auth.js';
import { waChatId } from './keterangan-notify.js';

const MEDIA = new Set(['ADMIN','SUPERADMIN','KEPALA','SEKRETARIS','KABID','IRBAN']);
const ROLES = ['USER','ADMIN','SUPERADMIN','KEPALA','SEKRETARIS','KABID','IRBAN','INSPEKTUR','BENDAHARA BARANG'];
const s = (v) => v === undefined || v === null ? '' : String(v).trim();
const bool = (v) => v === true || v === 'true' || v === 1 || v === '1';

// Router ini di-mount untuk seluruh ABSEN_ROLES, karena pegawai biasa butuh
// profil, riwayat, jam, periode, dan lokasi instansinya sendiri. Endpoint tulis
// dan daftar lintas-instansi tetap eksklusif media (admin/kepala/sekre/kabid/
// irban): ditolak DI SINI, bukan di mount, supaya satu router bisa dipakai dua
// macam pemanggil.
const requireMedia = (req, res) => {
  if (MEDIA.has(String(req.user?.role || '').toUpperCase())) return false;
  if (hasAnyPerm(req.user, ['admin.users', 'admin.geofence', 'admin.jam_libur', 'admin.instansi', 'admin.opd_bidang', 'admin.monitoring', 'admin.izin', 'admin.rekap', 'admin.tambah_log', 'presensi.manual_entry'])) return false;
  res.status(403).json({ ok: false, message: 'Forbidden' });
  return true;
};

function scope(req, requested) {
  const want = s(requested || req.user?.instansi_id || '');
  if (!want) return { id: req.user?.instansi_id || '', ok: true };
  return { id: want, ok: sameInstansi(req.user, want) };
}
function ok(res, data = {}, message) { return res.json({ ok: true, ...(message ? { message } : {}), ...data }); }
function fail(res, status, message) { return res.status(status).json({ ok: false, message }); }

export function createCoreAdminRouter({ query, openwaWatchdog = null, sendWhatsApp = null, getSchedulerActive = null } = {}) {
  const router = express.Router();

  async function isValidRole(roleStr) {
    const r = s(roleStr).toUpperCase();
    if (!r) return false;
    if (ROLES.includes(r) || ROLES.includes(r.replace(/_/g, ' ')) || ROLES.includes(r.replace(/\s+/g, '_'))) {
      return true;
    }
    try {
      const norm = r.replace(/\s+/g, '_');
      const chk = await query('SELECT id FROM absen_roles WHERE id = $1 LIMIT 1', [norm]);
      return Boolean(chk?.rows?.length);
    } catch {
      return false;
    }
  }

  // ── Master instansi & bidang ──────────────────────────────────────────────
  router.get('/instansi-list', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const { rows } = await query('SELECT * FROM instansi_list ORDER BY nama_instansi ASC', []);
      return ok(res, { data: rows, rows });
    } catch (e) { console.error('[instansi-list]', e); return fail(res, 503, 'Layanan instansi tidak tersedia.'); }
  });

  router.post('/instansi-update', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {}; const id = s(b.id);
      if (!id) return fail(res, 400, 'id instansi wajib diisi.');
      if (!sameInstansi(req.user, id) && req.user.role !== 'SUPERADMIN') return fail(res, 403, 'Forbidden');
      const sets = []; const vals = [];
      for (const [col, val] of [['nama_instansi',b.nama_instansi],['logo_url',b.logo_url],['alamat',b.alamat],['header',b.header]]) {
        if (val !== undefined) { vals.push(val); sets.push(`"${col}"=$${vals.length}`); }
      }
      if (!sets.length) return fail(res, 400, 'Tidak ada perubahan.');
      vals.push(id);
      const r = await query(`UPDATE instansi_list SET ${sets.join(', ')} WHERE id=$${vals.length} RETURNING *`, vals);
      if (!r.rows.length) return fail(res, 404, 'Instansi tidak ditemukan.');
      return ok(res, { data: r.rows[0] }, 'Instansi diperbarui.');
    } catch (e) { console.error('[instansi-update]', e); return fail(res, 500, 'Gagal memperbarui instansi.'); }
  });

  router.post('/instansi-add', async (req, res) => {
    if (requireMedia(req, res)) return;
    if (String(req.user?.role || '').toUpperCase() !== 'SUPERADMIN' && String(req.user?.role || '').toUpperCase() !== 'ADMIN') {
      return fail(res, 403, 'Hanya Admin/Superadmin yang dapat menambah OPD.');
    }
    try {
      const b = req.body || {};
      const id = s(b.id).toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const nama = s(b.nama_instansi);
      if (!id || id.length < 2) return fail(res, 400, 'Kode OPD minimal 2 karakter (huruf kecil/angka/strip).');
      if (!nama) return fail(res, 400, 'Nama instansi wajib diisi.');
      const header = s(b.header || nama.toUpperCase());
      const alamat = s(b.alamat || '');
      const logo = s(b.logo_url || '');
      const r = await query(
        `INSERT INTO instansi_list (id, nama_instansi, header, alamat, logo_url)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [id, nama, header, alamat, logo]
      );
      return res.status(201).json({ ok: true, data: r.rows[0], message: 'OPD berhasil ditambahkan.' });
    } catch (e) {
      if (e && e.code === '23505') return fail(res, 409, 'Kode OPD sudah terdaftar.');
      console.error('[instansi-add]', e);
      return fail(res, 500, 'Gagal menambah OPD.');
    }
  });

  router.delete('/instansi-delete', async (req, res) => {
    if (requireMedia(req, res)) return;
    if (String(req.user?.role || '').toUpperCase() !== 'SUPERADMIN') {
      return fail(res, 403, 'Hanya SUPERADMIN yang dapat menghapus OPD.');
    }
    try {
      const id = s(req.query.id);
      if (!id) return fail(res, 400, 'id OPD wajib diisi.');
      if (id === 'bapperida') return fail(res, 400, 'OPD utama tidak dapat dihapus.');
      const used = await query('SELECT 1 FROM user_list WHERE instansi_id=$1 LIMIT 1', [id]);
      if (used.rows?.length) {
        return fail(res, 400, 'OPD masih memiliki pegawai terdaftar. Pindahkan atau hapus pegawai terlebih dahulu.');
      }
      await query('DELETE FROM bidang_list WHERE instansi_id=$1', [id]);
      const r = await query('DELETE FROM instansi_list WHERE id=$1 RETURNING *', [id]);
      if (!r.rows.length) return fail(res, 404, 'OPD tidak ditemukan.');
      return ok(res, { data: r.rows[0] }, 'OPD berhasil dihapus.');
    } catch (e) {
      console.error('[instansi-delete]', e);
      return fail(res, 500, 'Gagal menghapus OPD.');
    }
  });

  router.get('/bidang-list', async (req, res) => {
    try {
      const sc = scope(req, req.query.instansi_id); if (!sc.ok) return fail(res, 403, 'Forbidden');
      if (!sc.id) return ok(res, { data: [], rows: [] });
      const { rows } = await query('SELECT * FROM bidang_list WHERE instansi_id=$1 ORDER BY id ASC', [sc.id]);
      return ok(res, { data: rows, rows });
    } catch (e) { console.error('[bidang-list]', e); return fail(res, 503, 'Layanan bidang tidak tersedia.'); }
  });

  router.post('/bidang-add', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const inst = s(b.instansi_id || req.user.instansi_id || 'bapperida');
      if (!sameInstansi(req.user, inst) && req.user.role !== 'SUPERADMIN') return fail(res, 403, 'Forbidden');
      const nama = s(b.nama_bidang || b.nama);
      if (!nama) return fail(res, 400, 'Nama bidang wajib diisi.');
      const r = await query(
        `INSERT INTO bidang_list (nama_bidang, instansi_id) VALUES ($1, $2) RETURNING *`,
        [nama, inst]
      );
      return res.status(201).json({ ok: true, data: r.rows[0], message: 'Bidang berhasil ditambahkan.' });
    } catch (e) {
      console.error('[bidang-add]', e);
      return fail(res, 500, 'Gagal menambah bidang.');
    }
  });

  router.post('/bidang-update', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const id = s(b.id);
      const nama = s(b.nama_bidang || b.nama);
      if (!id || !nama) return fail(res, 400, 'id dan nama_bidang wajib diisi.');
      const old = (await query('SELECT instansi_id FROM bidang_list WHERE id=$1', [id])).rows[0];
      if (!old) return fail(res, 404, 'Bidang tidak ditemukan.');
      if (!sameInstansi(req.user, old.instansi_id) && req.user.role !== 'SUPERADMIN') return fail(res, 403, 'Forbidden');
      const r = await query('UPDATE bidang_list SET nama_bidang=$1 WHERE id=$2 RETURNING *', [nama, id]);
      return ok(res, { data: r.rows[0] }, 'Bidang diperbarui.');
    } catch (e) {
      console.error('[bidang-update]', e);
      return fail(res, 500, 'Gagal memperbarui bidang.');
    }
  });

  router.delete('/bidang-delete', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const id = s(req.query.id);
      if (!id) return fail(res, 400, 'id bidang wajib diisi.');
      const old = (await query('SELECT instansi_id FROM bidang_list WHERE id=$1', [id])).rows[0];
      if (!old) return fail(res, 404, 'Bidang tidak ditemukan.');
      if (!sameInstansi(req.user, old.instansi_id) && req.user.role !== 'SUPERADMIN') return fail(res, 403, 'Forbidden');
      const r = await query('DELETE FROM bidang_list WHERE id=$1 RETURNING *', [id]);
      return ok(res, { data: r.rows[0] }, 'Bidang dihapus.');
    } catch (e) {
      console.error('[bidang-delete]', e);
      return fail(res, 500, 'Gagal menghapus bidang.');
    }
  });

  // ── Pegawai ────────────────────────────────────────────────────────────────
  const USER_SELECT = `SELECT id::text AS id, username AS nama, username, "NIP" AS nip, "NIP",
    "Jabatan" AS jabatan, "Jabatan", pangkat, "Status" AS status, "Status",
    "no" AS no, bidang, nomorhp, role, COALESCE(is_admin,false) AS is_admin,
    instansi_id, jam_masuk, jam_pulang, face_photo, COALESCE(face_descriptor, face_histogram) AS face_descriptor, face_histogram, face_saved_at, face_model,
    COALESCE(status_aktif, true) AS status_aktif,
    COALESCE(app_permissions, '{"absensi":{"enabled":true,"role":"PEGAWAI"},"simapo":{"enabled":true,"role":"PEGAWAI"},"satudata":{"enabled":false,"role":null},"perencanaan":{"enabled":false,"role":null},"webadmin":{"enabled":false,"role":null}}'::jsonb) AS app_permissions
    FROM user_list`;

  const USER_SELECT_COMPACT = `SELECT id::text AS id, username AS nama, username, "NIP" AS nip, "NIP",
    "Jabatan" AS jabatan, "Jabatan", pangkat, "Status" AS status, "Status",
    "no" AS no, bidang, nomorhp, role, COALESCE(is_admin,false) AS is_admin,
    instansi_id, jam_masuk, jam_pulang,
    (face_photo IS NOT NULL AND face_photo <> '') AS has_face, face_saved_at, face_model,
    COALESCE(status_aktif, true) AS status_aktif
    FROM user_list`;

  router.get('/user-list', async (req, res) => {
    try {
      const isMedia = MEDIA.has(String(req.user?.role || '').toUpperCase()) || req.authKind === 'device';
      const q = req.query || {};
      const vals = []; let where = [];
      if (!isMedia) {
        // Pegawai biasa hanya boleh menarik datanya sendiri: daftar pegawai
        // se-instansi adalah wewenang media, dan baris sendiri selalu dalam
        // wewenangnya apa pun instansi_id yang dikirim.
        vals.push(req.user.id); where.push(`id=$${vals.length}::bigint`);
      } else {
        const sc = scope(req, q.instansi_id);
        if (!sc.ok) return fail(res, 403, 'Forbidden');
        if (q.user_id || q.id) { vals.push(s(q.user_id || q.id)); where.push(`id=$${vals.length}::bigint`); }
        else if (q.nip) { vals.push(s(q.nip)); where.push(`"NIP"=$${vals.length}`); }
        else if (sc.id) { vals.push(sc.id); where.push(`instansi_id=$${vals.length}`); }
        else if (req.user.role !== 'SUPERADMIN') return fail(res, 403, 'Instansi wajib ditentukan.');
      }
      const isCompact = s(q.format).toLowerCase() === 'compact';
      const selectClause = isCompact ? USER_SELECT_COMPACT : USER_SELECT;
      const sql = `${selectClause}${where.length ? ' WHERE '+where.join(' AND ') : ''} ORDER BY "no" ASC NULLS LAST, id ASC`;
      const { rows } = await query(sql, vals);
      return ok(res, isCompact
        ? { data: rows }
        : { data: rows, rows, ...(rows.length === 1 && (q.user_id || q.id || q.nip) ? { single: rows[0] } : {}) });
    } catch (e) { console.error('[user-list]', e); return fail(res, 503, 'Layanan pegawai tidak tersedia.'); }
  });

  router.post('/user-add', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const nama = s(b.nama);
      const nip = s(b.nip);
      let id = s(b.id);
      const rawInst = s(b.instansi_id);
      const inst = (rawInst && rawInst.toUpperCase() !== 'ALL') ? rawInst : (s(req.user?.instansi_id) || 'bapperida');
      if (!nama || !nip) return fail(res, 400, 'Nama lengkap dan NIP wajib diisi.');
      if (id && !/^\d+$/.test(id)) return fail(res, 400, 'ID Pegawai harus berupa angka.');
      if (!sameInstansi(req.user, inst)) return fail(res, 403, 'Forbidden');
      const role = s(b.role || 'USER').toUpperCase();
      if (!(await isValidRole(role))) return fail(res, 400, 'Role tidak valid.');
      if (!id) {
        const nextRow = (await query('SELECT (COALESCE(MAX(id), 0) + 1)::text AS next_id FROM user_list', [])).rows[0];
        id = s(nextRow?.next_id) || String(Date.now());
      }
      const status = s(b.status || 'AKTIF').toUpperCase();
      const statusAktif = !['NONAKTIF', 'INACTIVE'].includes(status);
      const noVal = /^\d+$/.test(s(b.no)) ? s(b.no) : null;
      const sql = `INSERT INTO user_list (id,username,"NIP","Jabatan",bidang,"Status","no",pangkat,nomorhp,role,instansi_id,jam_masuk,jam_pulang,is_admin,status_aktif)
        VALUES ($1::bigint,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id::text AS id, username AS nama,"NIP" AS nip,role,instansi_id`;
      const r = await query(sql, [
        id, nama, nip, s(b.jabatan), s(b.bidang), status, noVal, s(b.pangkat), s(b.nomorhp),
        role, inst, s(b.jam_masuk) || null, s(b.jam_pulang) || null, MEDIA.has(role), statusAktif,
      ]);
      return res.status(201).json({ ok: true, data: r.rows[0], message: 'Pegawai berhasil ditambahkan.' });
    } catch (e) {
      if (e?.code === '23505') {
        const isNip = String(e?.constraint || e?.detail || '').toLowerCase().includes('nip');
        return fail(res, 409, isNip ? 'NIP sudah terdaftar pada pegawai lain.' : 'ID Pegawai sudah digunakan.');
      }
      if (e?.code === '22P02') return fail(res, 400, 'Format angka ID/No. Urut tidak valid.');
      console.error('[user-add]', e);
      return fail(res, 500, 'Gagal menambah pegawai.');
    }
  });

  router.post('/user-edit', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b=req.body||{}, id=s(b.id); if(!/^\d+$/.test(id)) return fail(res,400,'id tidak valid.');
      const old=(await query('SELECT id::text AS id,instansi_id FROM user_list WHERE id=$1::bigint',[id])).rows[0];
      if(!old || !sameInstansi(req.user,old.instansi_id)) return fail(res,403,'Forbidden');
      const vals=[]; const sets=[];
      const noClean = b.no === undefined ? undefined : (/^\d+$/.test(s(b.no)) ? s(b.no) : '');
      const instClean = b.instansi_id === undefined ? undefined : (s(b.instansi_id).toUpperCase() === 'ALL' ? undefined : s(b.instansi_id));
      const fields=[['username',b.nama],['NIP',b.nip],['no',noClean],['Jabatan',b.jabatan],['bidang',b.bidang],['Status',b.status],['pangkat',b.pangkat],['nomorhp',b.nomorhp],['role',b.role],['instansi_id',instClean],['jam_masuk',b.jam_masuk],['jam_pulang',b.jam_pulang]];
      for(const [col,v] of fields){if(v!==undefined){vals.push(v===''?null:v);sets.push(`"${col}"=$${vals.length}`);}}
      if(b.role!==undefined){const r=s(b.role).toUpperCase();if(!(await isValidRole(r)))return fail(res,400,'Role tidak valid.');vals.push(MEDIA.has(r));sets.push(`is_admin=$${vals.length}`);}
      if(b.status!==undefined){const isAktif=!['NONAKTIF','INACTIVE'].includes(s(b.status).toUpperCase());vals.push(isAktif);sets.push(`status_aktif=$${vals.length}`);}
      if(!sets.length)return fail(res,400,'Tidak ada perubahan.');
      if(instClean!==undefined && !sameInstansi(req.user,instClean)) return fail(res,403,'Forbidden');
      vals.push(id);const r=await query(`UPDATE user_list SET ${sets.join(', ')} WHERE id=$${vals.length}::bigint RETURNING id::text AS id,username AS nama,"NIP" AS nip,role,instansi_id`,vals);
      if (b.status !== undefined && ['NONAKTIF', 'INACTIVE'].includes(s(b.status).toUpperCase())) {
        await query('UPDATE auth_sessions SET is_active=false WHERE user_id=$1', [id]).catch(() => {});
      }
      return ok(res,{data:r.rows[0]},'Data pegawai diperbarui.');
    }catch(e){
      if (e?.code === '23505') return fail(res, 409, 'NIP sudah digunakan oleh pegawai lain.');
      if (e?.code === '22P02') return fail(res, 400, 'Format angka tidak valid.');
      console.error('[user-edit]',e);return fail(res,500,'Gagal memperbarui pegawai.');
    }
  });

  router.post('/user-delete', async (req,res)=>{
    if (requireMedia(req, res)) return;
    try{
      const id = s(req.body?.id);
      if (!/^\d+$/.test(id)) return fail(res, 400, 'id tidak valid.');
      if (String(req.user?.id || '') === id) return fail(res, 400, 'Tidak dapat menghapus akun sendiri.');
      const old = (await query('SELECT id::text AS id, username AS nama, "NIP" AS nip, instansi_id FROM user_list WHERE id=$1::bigint', [id])).rows[0];
      if (!old) return fail(res, 404, 'Pegawai tidak ditemukan.');
      if (!sameInstansi(req.user, old.instansi_id)) return fail(res, 403, 'Forbidden');

      const nip = s(old.nip);
      const force = bool(req.body?.force);

      // Cek kepemilikan aset, PJ ruangan, dan peminjaman aktif di SIMAPO sebelum hapus.
      const [assetRes, roomRes, loanRes] = await Promise.all([
        query(
          `SELECT ua.id, COALESCE(b.nama, '-') AS nama_barang, COALESCE(ua.nomorinventaris, ua.kode_aset, '-') AS nomor_inventaris, COALESCE(ua.kondisi, '-') AS kondisi
           FROM "SIMAPO".unit_aset ua
           LEFT JOIN "SIMAPO".barang b ON b.id = ua.barangid
           WHERE ua.pegawai_id = $1 OR ($2 <> '' AND ua.pegawai_id = $2)
           ORDER BY b.nama ASC, ua.nomorinventaris ASC`,
          [id, nip]
        ).catch(() => ({ rows: [] })),
        query(
          `SELECT id, COALESCE(kode, '') AS kode, nama
           FROM "SIMAPO".ruangan
           WHERE penanggung_id = $1 OR ($2 <> '' AND (penanggung_id = $2 OR penanggung_nip = $2))
           ORDER BY nama ASC`,
          [id, nip]
        ).catch(() => ({ rows: [] })),
        query(
          `SELECT p.id, COALESCE(b.nama, '-') AS nama_barang, COALESCE(ua.nomorinventaris, b.kodebarang, '-') AS nomor_inventaris, p.status
           FROM "SIMAPO".peminjaman p
           LEFT JOIN "SIMAPO".unit_aset ua ON ua.id = p.unitasetid
           LEFT JOIN "SIMAPO".barang b ON b.id = ua.barangid
           WHERE (p.userid = $1 OR ($2 <> '' AND p.userid = $2))
             AND UPPER(COALESCE(p.status, '')) IN ('DIPINJAM', 'PENDING', 'DIAJUKAN')
           ORDER BY p.createdat DESC`,
          [id, nip]
        ).catch(() => ({ rows: [] })),
      ]);

      const assets = assetRes?.rows || [];
      const rooms = roomRes?.rows || [];
      const loans = loanRes?.rows || [];

      if ((assets.length || rooms.length || loans.length) && !force) {
        const parts = [];
        if (assets.length) parts.push(`${assets.length} unit aset`);
        if (rooms.length) parts.push(`${rooms.length} PJ ruangan`);
        if (loans.length) parts.push(`${loans.length} peminjaman aktif`);
        return res.status(409).json({
          ok: false,
          has_assets: true,
          assets,
          rooms,
          loans,
          message: `Pegawai ${old.nama || id} masih tercatat pada ${parts.join(', ')}. Alihkan kepemilikan aset terlebih dahulu sebelum menghapus.`,
        });
      }

      if (force) {
        if (assets.length) {
          await query(
            `UPDATE "SIMAPO".unit_aset SET pegawai_id = NULL, updatedat = NOW() WHERE pegawai_id = $1 OR ($2 <> '' AND pegawai_id = $2)`,
            [id, nip]
          ).catch(() => {});
        }
        if (rooms.length) {
          await query(
            `UPDATE "SIMAPO".ruangan SET penanggung_id = NULL, penanggung_nama = '', penanggung_nip = '' WHERE penanggung_id = $1 OR ($2 <> '' AND (penanggung_id = $2 OR penanggung_nip = $2))`,
            [id, nip]
          ).catch(() => {});
        }
      }

      // Hapus data terkait di tabel lain (cascade manual karena tidak semua tabel punya FK ON DELETE CASCADE).
      const safeDel = async (sqlText, params) => {
        try { const x = await query(sqlText, params); return x?.rowCount || 0; } catch { return 0; }
      };
      const deleted_related = {
        auth_sessions: await safeDel('DELETE FROM auth_sessions WHERE user_id = $1', [id]),
        log_absen: await safeDel('DELETE FROM "Log_Absen" WHERE "ID"::text = $1 OR ($2 <> \'\' AND "NIP" = $2)', [id, nip]),
        ket_temp: await safeDel('DELETE FROM ket_temp WHERE "ID_Pegawai"::text = $1 OR ($2 <> \'\' AND "NIP" = $2)', [id, nip]),
        penugasan: await safeDel('DELETE FROM penugasan WHERE user_id::text = $1 OR ($2 <> \'\' AND nip = $2)', [id, nip]),
        dokumen_pegawai: nip ? await safeDel('DELETE FROM dokumen_pegawai WHERE nip = $1', [nip]) : 0,
        tanda_tangan: nip ? await safeDel('DELETE FROM tanda_tangan WHERE nip = $1', [nip]) : 0,
        notifications: await safeDel('DELETE FROM notifications WHERE user_id = $1 OR ($2 <> \'\' AND user_id = $2)', [id, nip]),
        simapo_peminjaman: await safeDel('DELETE FROM "SIMAPO".peminjaman WHERE userid = $1 OR ($2 <> \'\' AND userid = $2)', [id, nip]),
      };

      const r = await query('DELETE FROM user_list WHERE id=$1::bigint RETURNING id::text AS id, username AS nama, "NIP" AS nip', [id]);
      return ok(res, { data: r.rows[0], deleted_related }, 'Pegawai beserta data terkait berhasil dihapus.');
    } catch (e) { console.error('[user-delete]', e); return fail(res, 500, 'Gagal menghapus pegawai.'); }
  });

  router.post('/user-permissions', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const id = s(b.id);
      if (!/^\d+$/.test(id)) return fail(res, 400, 'id tidak valid.');
      const old = (await query('SELECT id::text AS id,instansi_id FROM user_list WHERE id=$1::bigint', [id])).rows[0];
      if (!old || !sameInstansi(req.user, old.instansi_id)) return fail(res, 403, 'Forbidden');

      const permissions = b.app_permissions && typeof b.app_permissions === 'object'
        ? JSON.stringify(b.app_permissions)
        : null;
      if (!permissions) return fail(res, 400, 'app_permissions wajib berupa objek JSON.');

      const statusAktif = b.status_aktif !== undefined ? Boolean(b.status_aktif) : null;

      let sql, params;
      if (statusAktif !== null) {
        sql = 'UPDATE user_list SET app_permissions = $1::jsonb, status_aktif = $2 WHERE id = $3::bigint RETURNING id::text AS id, username AS nama, "NIP" AS nip, status_aktif, app_permissions';
        params = [permissions, statusAktif, id];
      } else {
        sql = 'UPDATE user_list SET app_permissions = $1::jsonb WHERE id = $2::bigint RETURNING id::text AS id, username AS nama, "NIP" AS nip, status_aktif, app_permissions';
        params = [permissions, id];
      }
      const r = await query(sql, params);
      return ok(res, { data: r.rows[0] }, 'Wewenang SSO pegawai berhasil diperbarui.');
    } catch (e) {
      console.error('[user-permissions]', e);
      return fail(res, 500, 'Gagal memperbarui wewenang pegawai.');
    }
  });

  router.post('/user-reset-password', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const id = s(b.id);
      if (!/^\d+$/.test(id)) return fail(res, 400, 'id tidak valid.');
      const old = (await query('SELECT id::text AS id,instansi_id FROM user_list WHERE id=$1::bigint', [id])).rows[0];
      if (!old || !sameInstansi(req.user, old.instansi_id)) return fail(res, 403, 'Forbidden');

      // Default password hash: BapperidaSB2026
      const defaultHash = '$2a$10$qyVxAODHUx6WLLF0Tm/I7u/T1b.m0hZW2FD2ivm/6U7K.SRiIgjwq';
      const sql = 'UPDATE user_list SET password_hash = $1 WHERE id = $2::bigint RETURNING id::text AS id, "NIP" AS nip';
      const r = await query(sql, [defaultHash, id]);
      return ok(res, { data: r.rows[0] }, 'Password berhasil direset ke default (BapperidaSB2026).');
    } catch (e) {
      console.error('[user-reset-password]', e);
      return fail(res, 500, 'Gagal mereset password pegawai.');
    }
  });

  // ── Admin list: derived from user_list, sehingga admin_list legacy tidak lagi dibutuhkan ──
  router.get('/admin-list', async (req,res)=>{
    if (requireMedia(req, res)) return;
    try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const vals=[];let where=`UPPER(COALESCE(role,'')) <> 'USER' OR COALESCE(is_admin,false)=true OR UPPER(COALESCE("Jabatan",'')) LIKE '%KEPALA%' OR UPPER(COALESCE("Jabatan",'')) LIKE '%SEKRETARIS%' OR UPPER(COALESCE("Jabatan",'')) LIKE '%KABID%' OR UPPER(COALESCE("Jabatan",'')) LIKE '%IRBAN%' OR UPPER(COALESCE("Jabatan",'')) LIKE '%INSPEKTUR%'`;let sql=`SELECT id::text AS id,username AS nama,"NIP" AS nip,role,is_admin,instansi_id FROM user_list WHERE (${where})`;if(sc.id){vals.push(sc.id);sql+=` AND instansi_id=$${vals.length}`;}sql+=' ORDER BY "no" ASC NULLS LAST';const rows=(await query(sql,vals)).rows;const admin_ids=rows.map(r=>String(r.id));const admin_roles=Object.fromEntries(rows.map(r=>[String(r.id),String(r.role||'admin').toLowerCase()]));return ok(res,{data:rows,rows,admin_ids,admin_roles});}catch(e){console.error('[admin-list]',e);return fail(res,503,'Layanan admin tidak tersedia.');}
  });
  router.post('/admin-add', async(req,res)=>{
    if (requireMedia(req, res)) return;
    try{const id=s(req.body?.telegram_id||req.body?.id);const role=s(req.body?.role||'ADMIN').toUpperCase();if(!/^\d+$/.test(id)||!MEDIA.has(role))return fail(res,400,'ID atau role tidak valid.');const u=(await query('SELECT id::text AS id,instansi_id FROM user_list WHERE id=$1::bigint',[id])).rows[0];if(!u)return fail(res,404,'Pegawai tidak ditemukan.');if(!sameInstansi(req.user,u.instansi_id))return fail(res,403,'Forbidden');const r=await query('UPDATE user_list SET role=$1,is_admin=true WHERE id=$2::bigint RETURNING id::text AS id,username AS nama,"NIP" AS nip,role,instansi_id',[role,id]);return ok(res,{data:r.rows[0]},'Admin berhasil ditambahkan.');}
    catch(e){console.error('[admin-add]',e);return fail(res,500,'Gagal menambah admin.');}
  });
  router.delete('/admin-delete', async(req,res)=>{
    if (requireMedia(req, res)) return;
    try{const id=s(req.query.telegram_id||req.body?.telegram_id||req.body?.id);if(!/^\d+$/.test(id))return fail(res,400,'ID tidak valid.');const u=(await query('SELECT id::text AS id,instansi_id,role FROM user_list WHERE id=$1::bigint',[id])).rows[0];if(!u)return fail(res,404,'Admin tidak ditemukan.');if(!sameInstansi(req.user,u.instansi_id))return fail(res,403,'Forbidden');if(String(u.id)===String(req.user.id))return fail(res,400,'Tidak dapat menghapus admin sendiri.');const r=await query('UPDATE user_list SET role=\'USER\',is_admin=false WHERE id=$1::bigint RETURNING id::text AS id',[id]);return ok(res,{data:r.rows[0]},'Admin dihapus.');}
    catch(e){console.error('[admin-delete]',e);return fail(res,500,'Gagal menghapus admin.');}
  });

  // ── Jam absensi & periode ─────────────────────────────────────────────────
  router.get('/jam-absen', async(req,res)=>{try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const id=sc.id||'bapperida';const r=await query(`SELECT * FROM jam_absen WHERE key='jam_absen_global' AND (instansi_id=$1 OR instansi_id IS NULL OR instansi_id='') ORDER BY CASE WHEN instansi_id=$1 THEN 0 ELSE 1 END LIMIT 1`,[id]);const admins=(await query(`SELECT id::text AS id,role FROM user_list WHERE instansi_id=$1 AND (UPPER(COALESCE(role,'')) NOT IN ('USER','BENDAHARA BARANG') OR COALESCE(is_admin,false)=true) ORDER BY "no" ASC NULLS LAST`,[id])).rows;const row=r.rows[0]||{};return ok(res,{data:{masuk:row.masuk||'07:15',pulang:row.pulang||'14:30',updated_at:row.updated_at||null,admin_ids:admins.map(x=>x.id),admin_roles:Object.fromEntries(admins.map(x=>[x.id,String(x.role||'admin').toLowerCase()]))}});}catch(e){console.error('[jam-absen]',e);return fail(res,503,'Layanan jam absensi tidak tersedia.');}});
  router.post('/jam-absen', async(req,res)=>{try{const b=req.body||{},id=s(b.instansi_id||req.user.instansi_id||'bapperida');if(requireMedia(req,res))return;if(!sameInstansi(req.user,id))return fail(res,403,'Forbidden');const r=await query(`INSERT INTO jam_absen (key,instansi_id,masuk,pulang,diubah_oleh,updated_at) VALUES ('jam_absen_global',$1,$2,$3,$4,now()) ON CONFLICT (key,instansi_id) DO UPDATE SET masuk=EXCLUDED.masuk,pulang=EXCLUDED.pulang,diubah_oleh=EXCLUDED.diubah_oleh,updated_at=now() RETURNING *`,[id,s(b.masuk)||'07:15',s(b.pulang)||'14:30',req.user.id]);return ok(res,{data:r.rows[0]},'Jam absensi disimpan.');}catch(e){console.error('[jam-absen POST]',e);return fail(res,500,'Gagal menyimpan jam absensi.');}});

  router.get('/jam-periode-list', async(req,res)=>{try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const id=sc.id||'bapperida';const r=await query(`SELECT * FROM jam_periode WHERE instansi_id=$1 OR instansi_id IS NULL OR instansi_id='' ORDER BY dari DESC`,[id]);return ok(res,{data:r.rows,rows:r.rows});}catch{return fail(res,503,'Layanan periode tidak tersedia.');}});
  router.post('/jam-periode-add', async(req,res)=>{
    try{
      const b=req.body||{},id=s(b.instansi_id||req.user.instansi_id||'bapperida');
      if(requireMedia(req,res))return;
      if(!sameInstansi(req.user,id))return fail(res,403,'Forbidden');
      const nama=s(b.nama),dari=s(b.dari),sampai=s(b.sampai||b.dari),masuk=s(b.masuk),pulang=s(b.pulang);
      if(!nama||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dari)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(sampai)||sampai<dari||!/^([01]\d|2[0-3]):[0-5]\d$/.test(masuk)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(pulang))return fail(res,400,'Data periode tidak valid.');
      if(masuk>=pulang)return fail(res,400,'Jam masuk harus lebih kecil dari jam pulang.');
      const idPeriode=crypto.randomUUID();
      const r=await query(`INSERT INTO jam_periode (id,nama,dari,sampai,masuk,pulang,ditambahkan_oleh,instansi_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO UPDATE SET nama=EXCLUDED.nama,dari=EXCLUDED.dari,sampai=EXCLUDED.sampai,masuk=EXCLUDED.masuk,pulang=EXCLUDED.pulang RETURNING *`,[idPeriode,nama,dari,sampai,masuk,pulang,req.user.id,id]);
      return res.status(201).json({ok:true,data:r.rows[0],message:'Periode berhasil ditambahkan.'});
    }catch(e){console.error('[periode-add]',e);return fail(res,500,'Gagal menambah periode.');}
  });
  router.post('/jam-periode-delete', async(req,res)=>{if(requireMedia(req,res))return;try{const id=s(req.body?.id);const r=await query(`DELETE FROM jam_periode WHERE id=$1 AND (instansi_id=$2 OR instansi_id IS NULL OR instansi_id='') RETURNING *`,[id,req.user.instansi_id]);if(!r.rows.length)return fail(res,404,'Periode tidak ditemukan.');return ok(res,{data:r.rows[0]},'Periode dihapus.');}catch{return fail(res,500,'Gagal menghapus periode.');}});

  // ── Pengaturan Shift Kerja (Multi-Shift per OPD) ──────────────────────────
  let _shiftTableReady = false;
  async function ensureShiftTable() {
    if (_shiftTableReady) return;
    await query(`
      CREATE TABLE IF NOT EXISTS shift_kerja (
        id SERIAL PRIMARY KEY,
        instansi_id TEXT NOT NULL DEFAULT 'bapperida',
        nama TEXT NOT NULL,
        jam_masuk TEXT NOT NULL,
        jam_pulang TEXT NOT NULL,
        toleransi_menit INTEGER NOT NULL DEFAULT 15,
        lintas_hari BOOLEAN NOT NULL DEFAULT FALSE,
        aktif BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ DEFAULT now()
      )
    `);
    _shiftTableReady = true;
  }

  router.get('/shift-list', async (req, res) => {
    try {
      const sc = scope(req, req.query.instansi_id);
      if (!sc.ok) return fail(res, 403, 'Forbidden');
      await ensureShiftTable();
      const inst = sc.id || 'bapperida';
      const r = await query(
        `SELECT id, instansi_id, nama, jam_masuk, jam_pulang, toleransi_menit, lintas_hari, aktif, updated_at
         FROM shift_kerja WHERE instansi_id = $1 ORDER BY jam_masuk ASC, id ASC`,
        [inst]
      );
      return ok(res, { data: r.rows, rows: r.rows });
    } catch (e) {
      console.error('[shift-list]', e);
      return fail(res, 503, 'Layanan pengaturan shift tidak tersedia.');
    }
  });

  router.post('/shift-save', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const inst = s(b.instansi_id || req.user.instansi_id || 'bapperida');
      if (!sameInstansi(req.user, inst)) return fail(res, 403, 'Forbidden');
      const nama = s(b.nama);
      const jamMasuk = s(b.jam_masuk);
      const jamPulang = s(b.jam_pulang);
      const toleransi = Math.max(0, Math.min(180, Number(b.toleransi_menit ?? 15) || 0));
      const lintasHari = Boolean(b.lintas_hari);
      const aktif = b.aktif !== false;
      if (!nama || !/^\d{2}:\d{2}/.test(jamMasuk) || !/^\d{2}:\d{2}/.test(jamPulang)) {
        return fail(res, 400, 'Nama shift, jam masuk (HH:MM), dan jam pulang (HH:MM) wajib diisi.');
      }
      await ensureShiftTable();
      const shiftId = Number(b.id) || 0;
      let r;
      if (shiftId > 0) {
        r = await query(
          `UPDATE shift_kerja
           SET nama = $1, jam_masuk = $2, jam_pulang = $3, toleransi_menit = $4, lintas_hari = $5, aktif = $6, updated_at = now()
           WHERE id = $7 AND instansi_id = $8
           RETURNING *`,
          [nama, jamMasuk.slice(0, 5), jamPulang.slice(0, 5), toleransi, lintasHari, aktif, shiftId, inst]
        );
        if (!r.rows.length) return fail(res, 404, 'Shift tidak ditemukan.');
      } else {
        r = await query(
          `INSERT INTO shift_kerja (instansi_id, nama, jam_masuk, jam_pulang, toleransi_menit, lintas_hari, aktif)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [inst, nama, jamMasuk.slice(0, 5), jamPulang.slice(0, 5), toleransi, lintasHari, aktif]
        );
      }
      return ok(res, { data: r.rows[0] }, 'Shift kerja disimpan.');
    } catch (e) {
      console.error('[shift-save]', e);
      return fail(res, 500, 'Gagal menyimpan shift kerja.');
    }
  });

  router.post('/shift-delete', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {};
      const shiftId = Number(b.id) || 0;
      const inst = s(b.instansi_id || req.user.instansi_id || 'bapperida');
      if (!sameInstansi(req.user, inst)) return fail(res, 403, 'Forbidden');
      if (!shiftId) return fail(res, 400, 'ID shift wajib disertakan.');
      await ensureShiftTable();
      const r = await query(`DELETE FROM shift_kerja WHERE id = $1 AND instansi_id = $2 RETURNING *`, [shiftId, inst]);
      if (!r.rows.length) return fail(res, 404, 'Shift tidak ditemukan.');
      return ok(res, { data: r.rows[0] }, 'Shift kerja dihapus.');
    } catch (e) {
      console.error('[shift-delete]', e);
      return fail(res, 500, 'Gagal menghapus shift kerja.');
    }
  });

  // ── Lokasi ─────────────────────────────────────────────────────────────────
router.get('/lokasi-list', async(req,res)=>{try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const vals=[];let sql='SELECT *, "Nama_Lokasi" AS nama_lokasi FROM lokasiabsen WHERE instansi_id=$1 OR instansi_id=\'all\'';vals.push(sc.id||'bapperida');const r=await query(sql,vals);return ok(res,{data:r.rows,rows:r.rows});}catch{return fail(res,503,'Layanan lokasi tidak tersedia.');}});
router.post('/lokasi-add', async(req,res)=>{if(requireMedia(req,res))return;try{const b=req.body||{},id=s(b.instansi_id||req.user.instansi_id||'bapperida');if(!sameInstansi(req.user,id))return fail(res,403,'Forbidden');const sql=`INSERT INTO lokasiabsen (id,"Nama_Lokasi",latitude,longitude,hari,radius,ip_range,instansi_id) VALUES ((SELECT COALESCE(MAX(id),0)+1 FROM lokasiabsen),$1,$2,$3,$4,$5,$6,$7) RETURNING *`;const params=[s(b.nama_lokasi),b.latitude,b.longitude,s(b.hari),b.radius,s(b.ip_range),id];let r;for(let attempt=0;attempt<2;attempt++){try{r=await query(sql,params);break;}catch(err){if(err?.code==='23505'&&attempt===0)continue;throw err;}}return res.status(201).json({ok:true,data:r.rows[0],message:'Lokasi berhasil ditambahkan.'});}catch(e){console.error('[lokasi-add]',e);return fail(res,500,'Gagal menambah lokasi.');}});
router.delete('/lokasi-delete', async(req,res)=>{if(requireMedia(req,res))return;try{const id=s(req.query.id);const old=(await query('SELECT instansi_id FROM lokasiabsen WHERE id=$1',[id])).rows[0];if(!old)return fail(res,404,'Lokasi tidak ditemukan.');if(s(old.instansi_id)!=='all'&&!sameInstansi(req.user,old.instansi_id))return fail(res,403,'Forbidden');const r=await query('DELETE FROM lokasiabsen WHERE id=$1 RETURNING *',[id]);if(!r.rows.length)return fail(res,404,'Lokasi tidak ditemukan.');return ok(res,{data:r.rows[0]},'Lokasi dihapus.');}catch{return fail(res,500,'Gagal menghapus lokasi.');}});
router.post('/lokasi-update', async(req,res)=>{if(requireMedia(req,res))return;try{const b=req.body||{},id=s(b.id);const old=(await query('SELECT instansi_id FROM lokasiabsen WHERE id=$1',[id])).rows[0];if(!old)return fail(res,404,'Lokasi tidak ditemukan.');if(s(old.instansi_id)!=='all'&&!sameInstansi(req.user,old.instansi_id))return fail(res,403,'Forbidden');const inst=b.instansi_id!==undefined?s(b.instansi_id):s(old.instansi_id);const vals=[s(b.nama_lokasi),s(b.hari),b.radius,s(b.ip_range),inst,id];let set='"Nama_Lokasi"=$1,hari=$2,radius=$3,ip_range=$4,instansi_id=$5';if(b.latitude!==undefined||b.longitude!==undefined){if(b.latitude===undefined||b.longitude===undefined)return fail(res,400,'latitude dan longitude harus dikirim bersamaan.');const la=Number(b.latitude),lo=Number(b.longitude);if(!Number.isFinite(la)||!Number.isFinite(lo)||Math.abs(la)>90||Math.abs(lo)>180)return fail(res,400,'Koordinat latitude/longitude tidak valid.');vals.push(la,lo);set+=',latitude=$7,longitude=$8';}const r=await query(`UPDATE lokasiabsen SET ${set} WHERE id=$6 RETURNING *`,vals);return ok(res,{data:r.rows[0]},'Lokasi diperbarui.');}catch(e){console.error('[lokasi-update]',e);return fail(res,500,'Gagal memperbarui lokasi.');}});

  // ── Hari libur ─────────────────────────────────────────────────────────────
  router.get('/libur-list', async(_req,res)=>{try{const r=await query(`SELECT * FROM libur_nasional ORDER BY tanggal ASC`,[]);return ok(res,{data:r.rows,rows:r.rows});}catch{return fail(res,503,'Layanan hari libur tidak tersedia.');}});
  router.post('/libur-add', async(req,res)=>{if(requireMedia(req,res))return;try{const b=req.body||{};const tanggal=s(b.tanggal),nama=s(b.nama||'Hari Libur');if(!/^\d{4}-\d{2}-\d{2}$/.test(tanggal))return fail(res,400,'Format tanggal tidak valid.');const r=await query(`INSERT INTO libur_nasional (tanggal,nama,ditambahkan_oleh) VALUES ($1,$2,$3) ON CONFLICT (tanggal) DO UPDATE SET nama=EXCLUDED.nama RETURNING *`,[tanggal,nama,req.user.id]);return ok(res,{data:r.rows[0]},'Hari libur disimpan.');}catch(e){console.error('[libur-add]',e);return fail(res,500,'Gagal menambah hari libur.');}});
  router.post('/libur-delete', async(req,res)=>{if(requireMedia(req,res))return;try{const tanggal=s(req.body?.tanggal);const r=await query(`DELETE FROM libur_nasional WHERE tanggal=$1 RETURNING *`,[tanggal]);if(!r.rows.length)return fail(res,404,'Hari libur tidak ditemukan.');return ok(res,{data:r.rows[0]},'Hari libur dihapus.');}catch{return fail(res,500,'Gagal menghapus hari libur.');}});

  // ── Kontrol absensi ─────────────────────────────────────────────────────────
  router.get('/kontrol-absen', async(req,res)=>{try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const r=await query(`SELECT value FROM pengaturan WHERE key='kontrol_absen' AND instansi_id=$1 LIMIT 1`,[sc.id||'bapperida']);let config={enabled:false,toleransi:30,times:[{jam:'10:00',aktif:true}]};if(r.rows[0]?.value){try{config={...config,...JSON.parse(r.rows[0].value)};}catch{ /* invalid legacy JSON -> defaults */ }}if(!Array.isArray(config.times))config.times=[];return ok(res,{data:{config}});}catch{return fail(res,503,'Layanan kontrol absensi tidak tersedia.');}});
  router.post('/kontrol-absen', async(req,res)=>{if(requireMedia(req,res))return;try{const b=req.body||{},id=s(b.instansi_id||req.user.instansi_id||'bapperida');if(!sameInstansi(req.user,id))return fail(res,403,'Forbidden');const value=JSON.stringify({enabled:bool(b.enabled),toleransi:Number.parseInt(b.toleransi,10)||30,times:Array.isArray(b.times)?b.times.map(t=>({jam:s(t.jam).slice(0,5),aktif:t.aktif!==false})).filter(t=>/^\d{2}:\d{2}$/.test(t.jam)):[]});const r=await query(`INSERT INTO pengaturan (key,value,instansi_id) VALUES ('kontrol_absen',$1,$2) ON CONFLICT (key,instansi_id) DO UPDATE SET value=EXCLUDED.value RETURNING key,value,instansi_id`,[value,id]);return ok(res,{data:r.rows[0]},'Kontrol absensi disimpan.');}catch{return fail(res,500,'Gagal menyimpan kontrol absensi.');}});
  // Peringatan akumulasi waktu (Telegram PM + WA) — cron 07:00 di scheduler.js.
  // Config per instansi di tabel pengaturan; scheduler DEFAULT OFF tanpa baris ini.
  router.get('/peringatan-akumulasi', async(req,res)=>{try{const sc=scope(req,req.query.instansi_id);if(!sc.ok)return fail(res,403,'Forbidden');const r=await query(`SELECT value FROM pengaturan WHERE key='peringatan_akumulasi' AND instansi_id=$1 LIMIT 1`,[sc.id||'bapperida']);let config={enabled:false,ambang_menit:435};if(r.rows[0]?.value){try{config={...config,...JSON.parse(r.rows[0].value)};}catch{ /* invalid legacy JSON -> defaults */ }}config.enabled=config.enabled===true;config.ambang_menit=Number.parseInt(config.ambang_menit,10)||435;return ok(res,{data:{config}});}catch{return fail(res,503,'Layanan peringatan akumulasi tidak tersedia.');}});
  router.post('/peringatan-akumulasi', async(req,res)=>{if(requireMedia(req,res))return;try{const b=req.body||{},id=s(b.instansi_id||req.user.instansi_id||'bapperida');if(!sameInstansi(req.user,id))return fail(res,403,'Forbidden');const ambang=Math.min(Math.max(Number.parseInt(b.ambang_menit,10)||435,30),1440);const value=JSON.stringify({enabled:bool(b.enabled),ambang_menit:ambang});const r=await query(`INSERT INTO pengaturan (key,value,instansi_id) VALUES ('peringatan_akumulasi',$1,$2) ON CONFLICT (key,instansi_id) DO UPDATE SET value=EXCLUDED.value RETURNING key,value,instansi_id`,[value,id]);return ok(res,{data:r.rows[0]},'Peringatan akumulasi disimpan.');}catch{return fail(res,500,'Gagal menyimpan peringatan akumulasi.');}});

  // ── Password Toggle & Wajib Sandi per NIP ─────────────────────────────────
  router.get('/password-toggle', async (req, res) => {
    try {
      const sc = scope(req, req.query.instansi_id);
      if (!sc.ok) return fail(res, 403, 'Forbidden');
      const inst = sc.id || 'bapperida';
      const rows = (await query(
        `SELECT key, value FROM pengaturan WHERE key IN ('require_password', 'password_mandatory_nips') AND (instansi_id=$1 OR instansi_id='all') ORDER BY CASE WHEN instansi_id=$1 THEN 0 ELSE 1 END`,
        [inst]
      )).rows || [];
      const reqRow = rows.find((r) => !r.key || r.key === 'require_password');
      const enabled = reqRow ? ['1', 'true', 'on'].includes(String(reqRow.value).toLowerCase()) : false;
      const mandRow = rows.find((r) => r.key === 'password_mandatory_nips');
      let mandatory_nips = [];
      if (mandRow?.value) {
        try {
          const parsed = Array.isArray(mandRow.value) ? mandRow.value : JSON.parse(String(mandRow.value));
          if (Array.isArray(parsed)) mandatory_nips = parsed.map((x) => String(x).trim()).filter(Boolean);
        } catch {}
      }
      return ok(res, { enabled, value: enabled ? '1' : '0', mandatory_nips });
    } catch (e) {
      console.error('[password-toggle/get]', e);
      return fail(res, 503, 'Layanan tidak tersedia.');
    }
  });

  router.post('/password-toggle', async (req, res) => {
    if (requireMedia(req, res)) return;
    try {
      const b = req.body || {}, inst = s(b.instansi_id || req.user.instansi_id || 'bapperida');
      if (!sameInstansi(req.user, inst)) return fail(res, 403, 'Forbidden');
      let enabled;
      if (b.enabled !== undefined) {
        enabled = b.enabled === true || String(b.enabled).toLowerCase() === 'true' || b.enabled === '1' || b.enabled === 1;
        await query(`INSERT INTO pengaturan (key, value, instansi_id) VALUES ('require_password', $1, $2) ON CONFLICT (key, instansi_id) DO UPDATE SET value=EXCLUDED.value`, [enabled ? '1' : '0', inst]);
      }
      let mandatory_nips;
      if (Array.isArray(b.mandatory_nips)) {
        mandatory_nips = [...new Set(b.mandatory_nips.map((x) => String(x || '').trim()).filter(Boolean))];
        await query(`INSERT INTO pengaturan (key, value, instansi_id) VALUES ('password_mandatory_nips', $1, $2) ON CONFLICT (key, instansi_id) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(mandatory_nips), inst]);
      }
      return ok(res, {
        ...(enabled !== undefined ? { enabled, value: enabled ? '1' : '0' } : {}),
        ...(mandatory_nips !== undefined ? { mandatory_nips } : {}),
      });
    } catch (e) {
      console.error('[password-toggle/post]', e);
      return fail(res, 500, 'Gagal menyimpan pengaturan verifikasi sandi.');
    }
  });

  // ── Developer Diagnostics & Health ──────────────────────────────────────────
  router.get('/dev/health', async (req, res) => {
    if (requireMedia(req, res)) return;
    const t0 = Date.now();
    let dbOk = false;
    let latencyMs = 0;
    try {
      await query('SELECT 1', []);
      dbOk = true;
      latencyMs = Date.now() - t0;
    } catch (e) {
      latencyMs = Date.now() - t0;
      console.error('[dev/health db check]', e);
    }

    const openwa = openwaWatchdog
      ? await openwaWatchdog.checkNow({ allowAutoRestart: false })
      : {
          configured: Boolean(process.env.OPENWA_URL),
          ok: false,
          status: process.env.OPENWA_URL ? 'UNKNOWN' : 'NOT_CONFIGURED',
          sessionName: process.env.OPENWA_SESSION || 'default',
          latencyMs: 0,
          watchdogActive: false,
          autoRestartCount: 0,
          message: process.env.OPENWA_URL ? 'Watchdog belum aktif.' : 'OPENWA_URL belum diatur di server.',
        };

    const tgConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN);
    const gasConfigured = Boolean(process.env.GAS_WEBAPP_URL);
    const schedulerActive = typeof getSchedulerActive === 'function' ? Boolean(getSchedulerActive()) : false;

    const mem = process.memoryUsage ? process.memoryUsage() : {};
    return ok(res, {
      timestamp: new Date().toISOString(),
      uptime: Math.floor(process.uptime ? process.uptime() : 0),
      db: {
        ok: dbOk,
        latencyMs,
      },
      openwa,
      telegram: {
        configured: tgConfigured,
        ok: tgConfigured,
        message: tgConfigured ? 'TELEGRAM_BOT_TOKEN aktif di server' : 'TELEGRAM_BOT_TOKEN belum diatur di server',
      },
      media: {
        configured: gasConfigured,
        ok: gasConfigured,
        message: gasConfigured ? 'Google Drive Media (GAS) terkonfigurasi' : 'GAS_WEBAPP_URL belum diatur di server',
      },
      scheduler: {
        ok: true,
        active: schedulerActive,
        message: schedulerActive ? 'Cron Scheduler aktif (WITA)' : 'Cron Scheduler standby',
      },
      memory: {
        heapUsed: mem.heapUsed || 0,
        heapTotal: mem.heapTotal || 0,
        rss: mem.rss || 0,
      },
      nodeVersion: process.version,
    });
  });

  // Start / Restart sesi OpenWA secara manual dari panel Developer Admin
  router.post('/dev/openwa/restart', async (req, res) => {
    if (requireMedia(req, res)) return;
    if (!openwaWatchdog) {
      return fail(res, 503, 'Layanan OpenWA belum dikonfigurasi pada server.');
    }
    try {
      const result = await openwaWatchdog.restartNow();
      if (!result.ok) {
        return res.status(502).json({ ok: false, ...result });
      }
      return ok(res, result);
    } catch (e) {
      console.error('[dev/openwa/restart]', e);
      return fail(res, 500, 'Gagal mengirim perintah restart OpenWA.');
    }
  });

  // Ambil QR Code OpenWA saat sesi butuh scan ulang (SCAN_QR)
  router.get('/dev/openwa/qr', async (req, res) => {
    if (requireMedia(req, res)) return;
    if (!openwaWatchdog) {
      return fail(res, 503, 'Layanan OpenWA belum dikonfigurasi pada server.');
    }
    try {
      const result = await openwaWatchdog.getQr();
      if (!result.ok) {
        return res.status(409).json({ ok: false, ...result });
      }
      return ok(res, result);
    } catch (e) {
      console.error('[dev/openwa/qr]', e);
      return fail(res, 500, 'Gagal mengambil QR Code OpenWA.');
    }
  });

  // Kirim pesan tes WhatsApp via OpenWA dari panel Developer
  router.post('/dev/openwa/test', async (req, res) => {
    if (requireMedia(req, res)) return;
    if (typeof sendWhatsApp !== 'function') {
      return fail(res, 503, 'Pengirim OpenWA belum dikonfigurasi pada server.');
    }
    const rawTarget = s(req.body?.target || req.body?.chat_id || '');
    const target = rawTarget.includes('@') ? rawTarget : waChatId(rawTarget);
    if (!target) {
      return fail(res, 400, 'Nomor HP atau JID grup WhatsApp tujuan wajib diisi.');
    }
    const text = s(req.body?.text) || `[TES OPENWA] Koneksi WhatsApp Gateway BAPPERIDA aktif (${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })} WITA).`;
    try {
      await sendWhatsApp({ chatId: target, text });
      return ok(res, { target, message: `Pesan tes WhatsApp berhasil dikirim ke ${target}.` });
    } catch (e) {
      console.error('[dev/openwa/test]', e);
      return fail(res, 502, `Gagal mengirim pesan WA: ${e?.message || 'OpenWA error'}`);
    }
  });

  return router;
}
