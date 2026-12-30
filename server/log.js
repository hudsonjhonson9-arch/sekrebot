import express from 'express';
import { MEDIA_ROLES, sameInstansi, hasAnyPerm } from './auth.js';

// ── SQL ──
// Canonical n8n ("Supabase Log-Insert" / "Log-Update") menyisipkan nilai client
// ke dalam teks SQL dengan .replace(/'/g,"''"). Itu bukan parameterisasi:
// meng-escape kutip tunggal tidak menutup jalur injeksi, dan "Nama"/"NIP"/
// "instansi_id" diambil dari body sehingga admin bisa menulis nama dan NIP palsu
// untuk pegawai mana pun. Di sini semua nilai masuk lewat $n, dan kolom yang
// harus mencerminkan user_list ditentukan dari database.

// Field bernama telegram_id itu misleading: isinya user_list.id, bukan Telegram
// ID (user_list tidak punya kolom telegram; satu-satunya kolom telegram_id di
// DB ada di admin_list yang tidak dipakai). Log_Absen.ID = user_list.id.
export const SUBJECT_SQL =
  'SELECT id::text AS id, username, "NIP", instansi_id FROM "user_list" WHERE id = $1::bigint';

export const INSERT_SQL =
  'INSERT INTO "Log_Absen" ("ID", "Nama", "NIP", "Tanggal", "Jam", "Jenis Absen", "Ket", "instansi_id", "request_id") '
  + 'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT ("request_id") DO NOTHING RETURNING *';

// "ID", "Nama", dan "NIP" sengaja tidak ikut di-set: ketiganya milik pegawai yang
// dicatat, dan sudah tercermin dari user_list. Mengedit log tidak boleh memindahkan
// catatan ke orang lain atau menulis NIP yang tidak cocok dengan aslinya.
const UPDATE_SET = '"Tanggal" = $1, "Jam" = $2, "Jenis Absen" = $3, "Ket" = $4';

export const UPDATE_SQL =
  `UPDATE "Log_Absen" SET ${UPDATE_SET} WHERE "ID_Log" = $5 RETURNING *`;

// Admin non-SUPERADMIN hanya boleh mengedit baris instansi sendiri. Filter-nya
// di SQL, bukan di aplikasi: baris instansi lain tidak mungkin bocor karena
// tidak pernah dibaca sama sekali.
export const UPDATE_SQL_INSTANSI =
  `UPDATE "Log_Absen" SET ${UPDATE_SET} WHERE "ID_Log" = $5 AND "instansi_id" = $6 RETURNING *`;

const PESAN_TIDAK_LENGKAP = 'Data tidak lengkap (ID, Tanggal, Jam, Jenis wajib).';

// Kelompok jenis keterangan & alpa — per pegawai+tanggal hanya boleh ada
// satu baris keterangan (keputusan: gantikan, jangan tumpuk).
export const KET_GROUP = ['IZIN', 'SAKIT', 'TUGAS', 'DL', 'TUBEL', 'CUTI', 'TB', 'TANPA BERITA', 'ALPA'];
const ALPA_GROUP = ['TB', 'TANPA BERITA', 'ALPA'];
// Jenis berbasis waktu: keberadaannya membuktikan pegawai hadir, sehingga
// baris TANPA BERITA/TB/ALPA di tanggal sama harus dibuang.
const TIME_GROUP = ['MASUK', 'PULANG', 'DI LUAR JAM MASUK', 'DI LUAR JAM PULANG', 'PULANG LUAR'];

const S = (v) => (v === undefined || v === null ? '' : String(v).trim());

export function pickLog(body) {
  return {
    subjectId: S(body.telegram_id),
    logId: S(body.ID_Log),
    tanggal: S(body.tanggal),
    jam: S(body.jam),
    jenis: S(body.jenis_absen),
    ket: S(body.keterangan),
    // request_id kosong -> null, bukan ''. Kolomnya punya unique index, jadi dua
    // request tanpa request_id akan saling memblokir kalau dikirim sebagai ''.
    requestId: S(body.request_id) || null,
  };
}

// Seretakan kebijakan "kalau sudah ada log, berarti edit": untuk kombinasi
// pegawai + tanggal + jenis yang sama, jangan menumpuk baris baru — pakai/
// perbarui baris lama. Non-SUPERADMIN hanya boleh menyentuh baris instansinya.
const UPDATE_BY_KEYS = `
  UPDATE "Log_Absen" SET "Tanggal"=$1, "Jam"=$2, "Jenis Absen"=$3, "Ket"=$4
  WHERE "ID_Log" = $5`;
const UPDATE_BY_KEYS_INSTANSI = `
  UPDATE "Log_Absen" SET "Tanggal"=$1, "Jam"=$2, "Jenis Absen"=$3, "Ket"=$4
  WHERE "ID_Log" = $5 AND "instansi_id" = $6`;

export function createLogRouter({ query }) {
  const router = express.Router();

  function canWriteManualLog(user) {
    if (!user) return false;
    if (hasAnyPerm(user, ['admin.tambah_log', 'presensi.manual_entry'])) return true;
    const perms = user.permissions;
    if (Array.isArray(perms) && perms.length > 0) return false;
    return user.is_admin === true;
  }

  const MASUK_GROUP = ['MASUK', 'DI LUAR JAM MASUK'];
  const PULANG_GROUP = ['PULANG', 'DI LUAR JAM PULANG'];

  function parseMin(str) {
    const m = String(str || '').match(/(\d{1,2}):(\d{2})/);
    return m ? (Number(m[1]) * 60 + Number(m[2])) : null;
  }

  async function classifyTimeJenis({ jenis, jam, instansiId }) {
    const j = String(jenis || '').trim().toUpperCase();
    const isMasuk = MASUK_GROUP.includes(j);
    const isPulang = PULANG_GROUP.includes(j);
    if (!isMasuk && !isPulang) return j;
    const jamMin = parseMin(jam);
    if (jamMin === null) return j;

    let masukLimit = 7 * 60 + 15;   // default 07:15
    let pulangLimit = 14 * 60 + 30; // default 14:30
    try {
      const inst = String(instansiId || 'bapperida');
      const r = await query(
        `SELECT masuk, pulang FROM jam_absen WHERE instansi_id = $1 OR instansi_id = 'all' ORDER BY CASE WHEN instansi_id = $1 THEN 0 ELSE 1 END LIMIT 1`,
        [inst]
      );
      const row = r?.rows?.[0];
      const mLim = parseMin(row?.masuk);
      const pLim = parseMin(row?.pulang);
      if (mLim !== null) masukLimit = mLim;
      if (pLim !== null) pulangLimit = pLim;
    } catch (_) {}

    if (isMasuk) return jamMin > masukLimit ? 'DI LUAR JAM MASUK' : 'MASUK';
    return jamMin < pulangLimit ? 'DI LUAR JAM PULANG' : 'PULANG';
  }

  async function resolveExistingLogId({ req, subjectId, tanggal, jenis }) {
    const j = String(jenis || '').trim().toUpperCase();
    const group = MASUK_GROUP.includes(j) ? MASUK_GROUP : (PULANG_GROUP.includes(j) ? PULANG_GROUP : [j]);
    const params = [subjectId, String(tanggal).slice(0, 10), group];
    const conds = [`"ID"::text=$1`, `"Tanggal"=$2`, `UPPER("Jenis Absen") = ANY($3::text[])`];
    if (req.user?.role !== 'SUPERADMIN') {
      params.push(req.user?.instansi_id);
      conds.push(`instansi_id=$${params.length}`);
    }
    const { rows } = await query(
      `SELECT "ID_Log" FROM "Log_Absen" WHERE ${conds.join(' AND ')} ORDER BY "ID_Log" DESC LIMIT 1`,
      params
    );
    return rows[0] ? String(rows[0].ID_Log) : '';
  }

  router.get('/', async (req, res) => {
    try {
      const q = req.query || {};
      let params = []; const where = [];
      const media = MEDIA_ROLES.has(String(req.user?.role || '').toUpperCase())
        || hasAnyPerm(req.user, ['presensi.view_all', 'admin.monitoring', 'admin.rekap', 'admin.tambah_log', 'presensi.manual_entry']);
      if (media) {
        const subject = String(q.user_id || q.id || '').trim();
        if (subject) { params.push(subject); where.push(`"ID"::text=$${params.length}`); }
        if (q.nip) { params.push(String(q.nip)); where.push(`"NIP"=$${params.length}`); }
      } else {
        // Pegawai biasa hanya boleh melihat catatan miliknya sendiri, apa pun
        // user_id/nip yang dikirim — riwayat orang lain adalah wewenang media.
        params.push(req.user.id); where.push(`"ID"::text=$${params.length}`);
      }
      if (q.tanggal) { params.push(String(q.tanggal).slice(0,10)); where.push(`"Tanggal"=$${params.length}`); }
      if (q.dari && q.sampai) { params.push(String(q.dari).slice(0,10), String(q.sampai).slice(0,10)); where.push(`"Tanggal">=$${params.length-1} AND "Tanggal"<=$${params.length}`); }
      if (req.user.role !== 'SUPERADMIN') { params.push(req.user.instansi_id); where.push(`instansi_id=$${params.length}`); }
      const sql = `SELECT * FROM "Log_Absen"${where.length ? ' WHERE '+where.join(' AND ') : ''} ORDER BY "Tanggal" DESC, "Jam" DESC`;
      const { rows } = await query(sql, params);
      return res.json({ ok:true, data:rows, rows });
    } catch { return res.status(500).json({ ok:false, message:'Gagal mengambil log.' }); }
  });

  router.post('/add', async (req, res) => {
    try {
      if (!canWriteManualLog(req.user)) {
        return res.status(403).json({ ok: false, message: 'Akses ditolak: role Anda tidak memiliki izin Tambah & Edit Log Kehadiran.' });
      }
      const v = pickLog(req.body || {});
      if (!v.subjectId || !v.tanggal || !v.jam || !v.jenis) {
        return res.status(400).json({ ok: false, message: PESAN_TIDAK_LENGKAP });
      }

      const { rows } = await query(SUBJECT_SQL, [v.subjectId]);
      if (rows.length !== 1) {
        return res.status(404).json({ ok: false, message: 'Pegawai tidak ditemukan.' });
      }
      const p = rows[0];

      if (!sameInstansi(req.user, p.instansi_id)) {
        return res.status(403).json({ ok: false, message: 'Forbidden' });
      }

      const bebas = req.user?.role === 'SUPERADMIN';
      const tgl = String(v.tanggal).slice(0, 10);
      v.jenis = await classifyTimeJenis({ jenis: v.jenis, jam: v.jam, instansiId: p.instansi_id });

      // ── 1 keterangan per pegawai+tanggal ──
      // Jenis keterangan menimpa baris keterangan lain di tanggal yang sama
      // (mis. TANPA BERITA → SAKIT), bukan INSERT baris kedua.
      if (KET_GROUP.includes(v.jenis)) {
        const params = [v.subjectId, tgl, KET_GROUP];
        if (!bebas) params.push(req.user?.instansi_id);
        const { rows: ketRows } = await query(
          `SELECT "ID_Log" FROM "Log_Absen" WHERE "ID"::text=$1 AND "Tanggal"=$2 AND "Jenis Absen" = ANY($3::text[])`
          + (bebas ? '' : ' AND instansi_id=$4')
          + ' ORDER BY "ID_Log" DESC LIMIT 1',
          params
        );
        if (ketRows[0]) {
          const sql = bebas ? UPDATE_BY_KEYS : UPDATE_BY_KEYS_INSTANSI;
          const upd = bebas
            ? [v.tanggal, v.jam, v.jenis, v.ket, String(ketRows[0].ID_Log)]
            : [v.tanggal, v.jam, v.jenis, v.ket, String(ketRows[0].ID_Log), req.user?.instansi_id];
          await query(sql, upd);
          return res.json({ ok: true, message: 'Log absen diperbarui.', updated: true });
        }
      } else if (TIME_GROUP.includes(v.jenis)) {
        // Ada scan nyata → baris TANPA BERITA/TB/ALPA di tanggal itu salah
        // dan harus dihapus, jangan hidup berdampingan dengan log masuk.
        const params = [v.subjectId, tgl, ALPA_GROUP];
        if (!bebas) params.push(req.user?.instansi_id);
        const { rows: alpaRows } = await query(
          `SELECT "ID_Log" FROM "Log_Absen" WHERE "ID"::text=$1 AND "Tanggal"=$2 AND "Jenis Absen" = ANY($3::text[])`
          + (bebas ? '' : ' AND instansi_id=$4'),
          params
        );
        for (const r of alpaRows) {
          await query(
            bebas ? 'DELETE FROM "Log_Absen" WHERE "ID_Log"=$1' : 'DELETE FROM "Log_Absen" WHERE "ID_Log"=$1 AND instansi_id=$2',
            bebas ? [String(r.ID_Log)] : [String(r.ID_Log), req.user?.instansi_id],
          );
        }
      }

      // Upsert: kalau pegawai+tanggal+jenis ini SUDAH punya log, artinya ini
      // koreksi/ulang — perbarui baris itu, jangan buat duplikat baru.
      const existingId = await resolveExistingLogId({
        req, subjectId: v.subjectId, tanggal: v.tanggal, jenis: v.jenis,
      });
      if (existingId) {
        const sql = bebas ? UPDATE_BY_KEYS : UPDATE_BY_KEYS_INSTANSI;
        const params = bebas
          ? [v.tanggal, v.jam, v.jenis, v.ket, existingId]
          : [v.tanggal, v.jam, v.jenis, v.ket, existingId, req.user?.instansi_id];
        await query(sql, params);
        return res.json({ ok: true, message: 'Log absen diperbarui.', updated: true });
      }

      // 0 baris = request_id-nya sudah ada (ON CONFLICT DO NOTHING). Itu hasil
      // yang benar untuk kirim ulang, jadi tetap sukses; Error hanya untuk 404
      // di atas dan 500 di bawah.
      await query(INSERT_SQL, [p.id, p.username, p.NIP, v.tanggal, v.jam, v.jenis, v.ket, p.instansi_id, v.requestId]);
      return res.json({ ok: true, message: 'Log berhasil disimpan.' });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan log.' });
    }
  });

  router.post('/edit', async (req, res) => {
    try {
      if (!canWriteManualLog(req.user)) {
        return res.status(403).json({ ok: false, message: 'Akses ditolak: role Anda tidak memiliki izin Tambah & Edit Log Kehadiran.' });
      }
      const v = pickLog(req.body || {});
      if (!v.tanggal || !v.jam || !v.jenis) {
        return res.status(400).json({ ok: false, message: PESAN_TIDAK_LENGKAP });
      }

      v.jenis = await classifyTimeJenis({ jenis: v.jenis, jam: v.jam, instansiId: req.user?.instansi_id });

      // Kalau client belum/kagak bisa menebak ID_Log (cache rekap hangus),
      // temukan sendiri lewat (pegawai + tanggal + jenis): sudah ada log = edit.
      let logBpk = v.logId;
      if (!logBpk) {
        if (!v.subjectId) {
          return res.status(400).json({ ok: false, message: PESAN_TIDAK_LENGKAP });
        }
        logBpk = await resolveExistingLogId({
          req, subjectId: v.subjectId, tanggal: v.tanggal, jenis: v.jenis,
        });
        if (!logBpk) {
          return res.status(404).json({ ok: false, message: 'Log tidak ditemukan.' });
        }
      }

      const bebas = req.user?.role === 'SUPERADMIN';
      const sql = bebas ? UPDATE_SQL : UPDATE_SQL_INSTANSI;
      const params = bebas
        ? [v.tanggal, v.jam, v.jenis, v.ket, logBpk]
        : [v.tanggal, v.jam, v.jenis, v.ket, logBpk, req.user?.instansi_id];

      const { rows } = await query(sql, params);
      // 0 baris = ID_Log salah atau barisnya milik instansi lain. Harus 404:
      // kalau dibalas sukses, admin mengira edit-nya masuk padahal tidak, dan
      // tidak ada cara know bedanya.
      if (rows.length === 0) {
        return res.status(404).json({ ok: false, message: 'Log tidak ditemukan.' });
      }
      return res.json({ ok: true, message: 'Log berhasil disimpan.' });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan log.' });
    }
  });

  return router;
}