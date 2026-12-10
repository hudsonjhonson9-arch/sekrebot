import express from 'express';
import { buatKodeAset } from './kode-aset.js';
import {
  resolvePeriode,
  groupPermen47Rows,
  generatePermen47Excel,
  generateKartuPemeliharaanExcel,
} from './simapo-excel.js';

// ── SQL ──
// Workflow n8n "SIMAPO Ext" menyisipkan nilai client ke teks SQL dengan
// .replace(/'/g,"''"). Itu bukan parameterisasi: meng-escape kutip tunggal tidak
// menutup jalur injeksi (backslash, comment, dan type confusion tetap lolos) dan
// angka mentah tanpa kutip membuat kolom numeric bisa disuntik lewat UNION.
// Di sini semua nilai masuk lewat $n.

const INSTANSI_DEFAULT = 'bapperida';
const BATAS_BKU = 500;

export const MASTER_SQL =
  `SELECT json_build_object(
     'kodefikasi', (SELECT COALESCE(json_agg(k.* ORDER BY k.path), '[]'::json) FROM "SIMAPO".kodefikasi_barang k),
     'rekening',   (SELECT COALESCE(json_agg(r.* ORDER BY r.kode),   '[]'::json) FROM "SIMAPO".rekening_belanja r),
     'barang',     (SELECT COALESCE(json_agg(b.* ORDER BY b.nama),   '[]'::json) FROM "SIMAPO".barang b WHERE b.instansi_id = $1),
     'periode',    (SELECT json_build_object('bulan', EXTRACT(MONTH FROM NOW())::int, 'tahun', EXTRACT(YEAR FROM NOW())::int))
   ) AS data`;

export const INSERT_NOTA_SQL =
  `INSERT INTO "SIMAPO".penerimaan_barang
     (instansi_id, no_nota, tgl_nota, penyedia, total_nilai, no_sp2d, kontrak, sub_kegiatan, status_spj, created_by, sub_kegiatan_uraian)
   VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
   RETURNING id`;

// Volume boleh desimal dari form; kolomnya numeric, jadi biarkan Postgres yang
// memotong. NUMERIC(10,2)-kan di sini akan menolak volume pecahan yang sah.
export const INSERT_DETAIL_SQL =
  `INSERT INTO "SIMAPO".detail_penerimaan (penerimaan_id, barang_id, volume, harga_satuan, total_harga, kode_rekening, uraian_belanja)
   VALUES %VALUES%
   RETURNING barang_id, volume`;

// Stok naik sesuai barang yang benar-benar tercatat di detail, bukan dari payload
// caller. Kalau keduanya berbeda, stok akan melenceng dari nota yang tersimpan.
export const UPDATE_STOK_SQL =
  `UPDATE "SIMAPO".barang b
   SET stok_saat_ini = COALESCE(b.stok_saat_ini, 0) + t.vol
   FROM (
     SELECT barang_id, SUM(volume) AS vol
     FROM "SIMAPO".detail_penerimaan
     WHERE penerimaan_id = $1::uuid
     GROUP BY barang_id
   ) t
   WHERE b.id = t.barang_id
   RETURNING b.id`;

export const PEMELIHARAAN_SQL =
  `SELECT p.id, p.barang_id, b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
          (SELECT ua.nomorinventaris FROM "SIMAPO".unit_aset ua WHERE ua.barangid = p.barang_id LIMIT 1) AS nomorinventaris,
          TO_CHAR(p.tgl_pemeliharaan, 'YYYY-MM-DD') AS tgl_pemeliharaan,
          p.jenis_pemeliharaan, p.biaya, p.nama_penyedia, p.bentuk_kontrak, p.keterangan
   FROM "SIMAPO".pemeliharaan p
   LEFT JOIN "SIMAPO".barang b ON b.id = p.barang_id
   WHERE p.instansi_id = $1 %FILTER%
   ORDER BY p.tgl_pemeliharaan DESC, p.created_at DESC
   LIMIT 500`;

export const KARTU_PEMELIHARAAN_BARANG_SQL =
  `SELECT b.id, b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
          (SELECT ua.nomorinventaris FROM "SIMAPO".unit_aset ua WHERE ua.barangid = b.id LIMIT 1) AS nomorinventaris
   FROM "SIMAPO".barang b
   WHERE b.instansi_id = $1 %FILTER% AND b.isactive = true
   ORDER BY b.nama ASC`;

export const LAPORAN_PERMEN47_PENERIMAAN_SQL =
  `SELECT dp.id::text AS detail_id, pb.id::text AS penerimaan_id,
          b.id AS barang_id, COALESCE(b.kodebarang, '') AS kodebarang, b.nama AS nama_barang,
          COALESCE(b.spesifikasi, '') AS spesifikasi, COALESCE(b.satuan, 'Unit') AS satuan,
          dp.volume AS jumlah, dp.harga_satuan, dp.total_harga AS total_nilai,
          COALESCE(pb.sub_kegiatan, '') AS sub_kegiatan,
          COALESCE(pb.sub_kegiatan_uraian, '') AS nama_sub_kegiatan,
          COALESCE(NULLIF(TRIM(dp.kode_rekening), ''), NULLIF(TRIM(b.koderekening), ''), '') AS kode_rekening,
          COALESCE(NULLIF(TRIM(dp.uraian_belanja), ''), rb.uraian, '') AS uraian_belanja,
          TO_CHAR(pb.tgl_nota, 'YYYY-MM-DD') AS tgl_nota,
          COALESCE(pb.penyedia, '') AS nama_penyedia,
          COALESCE(pb.kontrak, '') AS bentuk_kontrak,
          COALESCE(NULLIF(TRIM(pb.no_sp2d), ''), pb.no_nota, '') AS dokumen_sumber,
          COALESCE(kb.nama, '') AS nama_kategori
   FROM "SIMAPO".penerimaan_barang pb
   JOIN "SIMAPO".detail_penerimaan dp ON dp.penerimaan_id = pb.id
   JOIN "SIMAPO".barang b ON b.id = dp.barang_id
   LEFT JOIN "SIMAPO".kategori_barang kb ON kb.id = b.kategoriid
   LEFT JOIN "SIMAPO".rekening_belanja rb ON rb.kode = COALESCE(NULLIF(TRIM(dp.kode_rekening), ''), NULLIF(TRIM(b.koderekening), ''))
   WHERE pb.instansi_id = $1
     AND pb.tgl_nota BETWEEN $2::date AND $3::date
   ORDER BY COALESCE(NULLIF(TRIM(dp.kode_rekening), ''), NULLIF(TRIM(b.koderekening), ''), ''), b.kodebarang, b.nama, pb.tgl_nota ASC`;

export const LAPORAN_PERMEN47_FALLBACK_SQL =
  `SELECT b.id AS barang_id, COALESCE(b.kodebarang, '') AS kodebarang, b.nama AS nama_barang,
          COALESCE(b.spesifikasi, '') AS spesifikasi, COALESCE(b.satuan, 'Unit') AS satuan,
          GREATEST(COALESCE(b.stok_saat_ini, 1), 1) AS jumlah,
          COALESCE(b.hargasatuan, 0) AS harga_satuan,
          (GREATEST(COALESCE(b.stok_saat_ini, 1), 1) * COALESCE(b.hargasatuan, 0)) AS total_nilai,
          '' AS sub_kegiatan,
          '' AS nama_sub_kegiatan,
          COALESCE(b.koderekening, '') AS kode_rekening,
          COALESCE(rb.uraian, '') AS uraian_belanja,
          TO_CHAR(COALESCE(b.createdat, NOW()), 'YYYY-MM-DD') AS tgl_nota,
          '' AS nama_penyedia, '' AS bentuk_kontrak, '' AS dokumen_sumber,
          COALESCE(kb.nama, '') AS nama_kategori
   FROM "SIMAPO".barang b
   LEFT JOIN "SIMAPO".kategori_barang kb ON kb.id = b.kategoriid
   LEFT JOIN "SIMAPO".rekening_belanja rb ON rb.kode = b.koderekening
   WHERE b.instansi_id = $1
     AND b.isactive = true
     AND (
       b.jenisbarang ILIKE '%Pakai Habis%'
       OR b.jenisbarang ILIKE '%Habis Pakai%'
       OR b.kodebarang LIKE '1.1.7%'
       OR b.kodebarang LIKE 'HP-%'
     )
   ORDER BY COALESCE(b.koderekening, ''), b.kodebarang, b.nama ASC`;

export const INSERT_PEMELIHARAAN_SQL =
  `INSERT INTO "SIMAPO".pemeliharaan
     (instansi_id, barang_id, tgl_pemeliharaan, jenis_pemeliharaan, biaya, nama_penyedia, bentuk_kontrak, keterangan)
   VALUES ($1, $2, NULLIF($3, '')::date, $4, $5, $6, $7, $8)
   RETURNING id`;

export const BKU_LIST_SQL =
  `SELECT no_urut, tgl, uraian, kode_rekening, penerimaan, pengeluaran, saldo
   FROM "SIMAPO".bku
   WHERE instansi_id = $1
   ORDER BY tgl DESC, no_urut ASC
   LIMIT 200`;

export const INSERT_BKU_SQL =
  `INSERT INTO "SIMAPO".bku
     (instansi_id, bulan, tahun, no_urut, tgl, uraian, kode_rekening, penerimaan, pengeluaran, saldo)
   VALUES %VALUES%
   RETURNING id`;

// ── Kategori & master barang ──
// Bentuk responsnya sekarang pasti: query n8n mengembalikan {items:[...]} lalu
// Code node "Agg" membungkusnya jadi {data:[...]}. parseApiResponse() hanya
// mengenal data/items-as-array, jadi {ok, data} yang dipakai di sini aman dan
// tidak menyentuh frontend.

export const KATEGORI_LIST_SQL =
  `SELECT COALESCE(json_agg(t.*), '[]'::json) AS items FROM (
     SELECT k.id, k.nama, k.deskripsi, COUNT(b.id) AS jumlah_aset
     FROM "SIMAPO".kategori_barang k
     LEFT JOIN "SIMAPO".barang b
       ON b.kategoriid = k.id AND b.isactive = true AND b.instansi_id = $1
     WHERE k.instansi_id = $1
     GROUP BY k.id, k.nama, k.deskripsi
     ORDER BY k.nama ASC
   ) t`;

export const KATEGORI_SAVE_SQL =
  `INSERT INTO "SIMAPO".kategori_barang (id, nama, deskripsi, createdat, instansi_id)
   VALUES (gen_random_uuid()::text, $1, $2, NOW(), $3)
   RETURNING id, nama`;

// Kolom ini punya DEFAULT 'bapperida' sejak ALTER TABLE, jadi tidak ada baris NULL
// yang perlu diladeni. Nol baris berarti id salah atau milik instansi lain, dan
// handler membalas 404 - gagal tertutup, bukan bocor.
export const KATEGORI_DELETE_SQL =
  `DELETE FROM "SIMAPO".kategori_barang
   WHERE id = $1 AND instansi_id = $2
   RETURNING id, nama`;

// Aset tetap tidak punya kolom stok yang bisa dipercaya: yang dihitung unitnya.
export const KATALOG_SQL =
  `SELECT COALESCE(json_agg(t.*), '[]'::json) AS items FROM (
     SELECT b.id, b.kodebarang, b.nama, b.jenisbarang, b.satuan, b.spesifikasi, b.foto,
            CASE WHEN LOWER(REPLACE(b.jenisbarang, ' ', '_')) IN ('aset_tetap', 'asettetap')
                 THEN (SELECT COUNT(*)::int FROM "SIMAPO".unit_aset ua
                        WHERE ua.barangid = b.id AND ua.instansi_id = $1)
                 ELSE b.stok_saat_ini
            END AS stok_saat_ini,
            b.minimumstok, b.hargasatuan, b.kategoriid, b.isactive
     FROM "SIMAPO".barang b
     WHERE b.isactive = true AND b.instansi_id = $1
     ORDER BY b.nama ASC
   ) t`;

export const MASTER_LIST_SQL =
  `SELECT COALESCE(json_agg(t.*), '[]'::json) AS items FROM (
     SELECT b.id, b.kodebarang, b.nama, b.jenisbarang, b.satuan, b.spesifikasi, b.foto,
            b.stok_saat_ini, b.minimumstok, b.hargasatuan, b.kategoriid,
            k.nama AS nama_kategori, b.isactive,
            TO_CHAR(b.createdat, 'YYYY-MM-DD') AS createdat,
            (SELECT MIN(ua.tahunperolehan) FROM "SIMAPO".unit_aset ua WHERE ua.barangid = b.id) AS tahun_mulai,
            (SELECT MAX(ua.tahunperolehan) FROM "SIMAPO".unit_aset ua WHERE ua.barangid = b.id) AS tahun_selesai,
            COALESCE(u1.nomorinventaris, '') AS nomorinventaris,
            COALESCE(u1.no_polisi, '') AS no_polisi,
            COALESCE(u1.merk_type, '') AS merk_type,
            COALESCE(u1.model_jenis, '') AS model_jenis,
            COALESCE(u1.kondisi, '') AS kondisi,
            u1.tahunperolehan,
            COALESCE(u1.nama_ruangan, '') AS nama_ruangan,
            COALESCE(u1.nama_pemegang, '') AS nama_pemegang
     FROM "SIMAPO".barang b
     LEFT JOIN "SIMAPO".kategori_barang k ON k.id = b.kategoriid
     LEFT JOIN LATERAL (
       SELECT ua.nomorinventaris, ua.no_polisi, ua.merk_type, ua.model_jenis, ua.kondisi, ua.tahunperolehan,
              r.nama AS nama_ruangan, u.username AS nama_pemegang
       FROM "SIMAPO".unit_aset ua
       LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
       LEFT JOIN public.user_list u ON u.id::text = ua.pegawai_id OR (ua.pegawai_id IS NOT NULL AND ua.pegawai_id <> '' AND u."NIP" = ua.pegawai_id)
       WHERE ua.barangid = b.id
       ORDER BY ua.updatedat DESC NULLS LAST, ua.id ASC
       LIMIT 1
     ) u1 ON true
     WHERE b.isactive = true AND b.instansi_id = $1
     ORDER BY b.nama ASC
   ) t`;

// COALESCE($1, gen_random_uuid()::text): id kosong berarti barang baru. Indeks $1
// dipakai untuk insert maupun update supaya tidak ada dua bentuk SQL.
//
// WHERE di DO UPDATE itu pengaman, bukan hiasan: tanpa itu admin instansi lain
// bisa menabrak id milik instansi ini lewat body dan menimpa datanya. Kalau WHERE
// tidak terpenuhi, RETURNING kosong dan handler membalas 404.
export const MASTER_SAVE_SQL =
  `WITH new_barang AS (
     INSERT INTO "SIMAPO".barang
       (id, kodebarang, nama, jenisbarang, satuan, spesifikasi, foto,
        stok_saat_ini, minimumstok, hargasatuan, kategoriid, isactive,
        createdat, updatedat, instansi_id)
     VALUES (COALESCE($1, gen_random_uuid()::text), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, NOW(), NOW(), $12)
     ON CONFLICT (id) DO UPDATE SET
       nama = EXCLUDED.nama, kodebarang = EXCLUDED.kodebarang,
       jenisbarang = EXCLUDED.jenisbarang, satuan = EXCLUDED.satuan,
       spesifikasi = EXCLUDED.spesifikasi, foto = EXCLUDED.foto,
       stok_saat_ini = EXCLUDED.stok_saat_ini, minimumstok = EXCLUDED.minimumstok,
       hargasatuan = EXCLUDED.hargasatuan, kategoriid = EXCLUDED.kategoriid,
       updatedat = NOW(), instansi_id = EXCLUDED.instansi_id
     WHERE "SIMAPO".barang.instansi_id = EXCLUDED.instansi_id
      RETURNING id, nama, kodebarang, jenisbarang, stok_saat_ini, instansi_id
   ), ins_ua AS (
     INSERT INTO "SIMAPO".unit_aset (id, barangid, nomorinventaris, kondisi, statuspinjam, tahunperolehan, updatedat, instansi_id)
     SELECT gen_random_uuid()::text, nb.id,
            nb.kodebarang || '-' || LPAD(g::text, 3, '0'),
            'Baik', false, EXTRACT(YEAR FROM NOW())::int, NOW(), nb.instansi_id
     FROM new_barang nb
     CROSS JOIN LATERAL generate_series(1, GREATEST(COALESCE(nb.stok_saat_ini, 0), 1)) AS g
     WHERE LOWER(REPLACE(nb.jenisbarang, ' ', '_')) IN ('aset_tetap', 'asettetap')
       AND NOT EXISTS (SELECT 1 FROM "SIMAPO".unit_aset ua WHERE ua.barangid = nb.id)
   )
   SELECT id, nama FROM new_barang`;

export const MASTER_DELETE_SQL =
  `UPDATE "SIMAPO".barang SET isactive = false, updatedat = NOW()
   WHERE id = $1 AND instansi_id = $2
   RETURNING id, nama`;

// ── Mutasi stok ──
// Alias kolom dipertahankan persis seperti query n8n supaya frontend yang sudah
// memakai /simapo-mutasi-list tidak perlu diubah.
export const MUTASI_LIST_SQL = `
  SELECT COALESCE(json_agg(t.*), '[]'::json) AS items FROM (
    SELECT m.id, b.nama AS nama_barang, b.kodebarang, m.jumlah, m.keterangan, m.createdbyid,
           COALESCE(u."username", m.createdbyid) AS nama_petugas,
           TO_CHAR(m.tanggal,'YYYY-MM-DD HH24:MI') AS createdat,
           CASE WHEN m.barangmasukid IS NOT NULL THEN 'MASUK' ELSE 'KELUAR' END AS jenis
    FROM "SIMAPO".mutasi_barang m
    LEFT JOIN "SIMAPO".barang b ON b.id = COALESCE(m.barangmasukid, m.barangkeluarid)
    LEFT JOIN public.user_list u ON u."NIP" = m.createdbyid
    WHERE m.instansi_id = $1
    ORDER BY m.tanggal DESC
    LIMIT 50
  ) t`;

// createdbyid diisi NIP dari sesi, bukan dari body: kolom ini menentukan siapa yang
// tercatat di audit, dan audit yang bisa dipalsukan client tidak berguna.
// tanggal dibiarkan default CURRENT_TIMESTAMP.
export const MUTASI_INSERT_SQL = `
  INSERT INTO "SIMAPO".mutasi_barang
    (id, barangmasukid, barangkeluarid, createdbyid, jumlah, keterangan, instansi_id)
  VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)
  RETURNING id`;

// Instansi masuk ke WHERE, bukan cuma ke INSERT: tanpa itu pemanggil yang tidak
// punya akses ke instansi lain masih bisa mengubah stoknya.
export const MUTASI_STOK_SQL = `
  UPDATE "SIMAPO".barang
  SET stok_saat_ini = GREATEST(0, stok_saat_ini + $2), updatedat = NOW()
  WHERE id = $1 AND instansi_id = $3 AND isactive
  RETURNING id, stok_saat_ini`;

// ── Helper ──
const S = (v) => (v === undefined || v === null ? '' : String(v).trim());
const N = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
// Keterangan/absen kontrol: biaya negatif tidak pernah sah, dan n8n lama memaksa
// nol lewat Math.max(0, ...). Ikuti aturan yang sama supaya tidak ada data yang
// tiba-tiba muncul dengan biaya minus.
const BIAYA_MIN = (v) => Math.max(0, N(v));

const kosongkan = (v) => (v === '' ? null : v);

// Workflow lama hanya mengenal dua jenis barang dan memetakan apa pun di luar
// "Habis Pakai" ke "Aset Tetap". Ikuti aturan yang sama supaya jenis yang tersimpan
// tidak berubah bentuk saat path-nya pindah ke native.
export function normalJenis(v) {
  return S(v).toLowerCase().replace(/[_ ]+/g, ' ') === 'habis pakai' ? 'Habis Pakai' : 'Aset Tetap';
}

// ponytail: 4 digit terakhir timestamp, sama seperti n8n. Dua barang dibuat pada
// milidetik yang sama bisa mendapat kode sama, tapi kodebarang tidak punya
// constraint unique di DB - ini label, bukan kunci. Beralih ke nomor urut hanya
// kalau nanti kode dipakai sebagai identitas.
export function buatKodeBarang(jenis, kategoriid) {
  const prefix = jenis === 'Aset Tetap' ? 'AT' : 'HP';
  const kat = (S(kategoriid) || 'KTG').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  return `${prefix}-${kat}-${String(Date.now()).slice(-4)}`;
}

// instances_id milik pemanggil bukan milik body: admin non-SUPERADMIN hanya boleh
// menyentuh baris instansi sendiri. SUPERADMIN boleh, karena memang adminsinistrasi
// lintas instansi.
export function instansiOtomatis(req, diminta) {
  if (req.user?.role === 'SUPERADMIN' && diminta) return S(diminta);
  return S(req.user?.user?.instansi_id || req.user?.instansi_id) || S(diminta) || INSTANSI_DEFAULT;
}

// Kode lama menerima tiga bentuk kiriman: {rows:[...]}, satu objek, dan {uraian}
// tanpa rows (dipakai form BKU satu baris). Pertahankan ketiganya.
export function barisBKU(body) {
  const src = body?.rows ? body : (body?.body || body || {});
  let rows = Array.isArray(src.rows) ? src.rows : [];
  if (!rows.length && src.uraian) rows = [src];
  return rows;
}

export function createSimapoRouter({ query, withTransaction }) {
  const router = express.Router();

  // ── Master penerimaan (kodefikasi, rekening, barang, periode) ──
  router.get('/penerimaan', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(MASTER_SQL, [inst]);
      // Bentuk {data:...} dipakai frontend lewat parseApiResponse(). Versi n8n
      // membungkus jadi [{data:...}]; keduanya diterima, jadi yang bersih dipakai.
      return res.json({ ok: true, data: rows[0]?.data ?? {} });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat data master penerimaan.' });
    }
  });

  // ── Simpan penerimaan: nota + detail + update stok, satu transaksi ──
  router.post('/penerimaan', async (req, res) => {
    const body = req.body || {};
    const noNota = S(body.no_nota);
    const tglNota = S(body.tgl_nota);
    const penyedia = S(body.penyedia || body.nama_penyedia);
    const items = Array.isArray(body.items) ? body.items : [];

    if (!noNota || !tglNota || !penyedia || !items.length) {
      return res.status(400).json({ ok: false, message: 'no_nota, tgl_nota, penyedia, dan items wajib diisi.' });
    }
    if (items.length > BATAS_BKU) {
      return res.status(400).json({ ok: false, message: `Maksimal ${BATAS_BKU} item per permintaan.` });
    }

    // total_nilai hanya dipercaya kalau items benar-benar ada isinya; kalau tidak,
    // jumlahkan sendiri dari volume x harga supaya nota tidak bisa bernilai 0 atau
    // salah total hanya karena field yang dikirim tidak cocok.
    const total = N(body.total_nilai) || items.reduce((s, i) => s + N(i.volume) * N(i.harga_satuan), 0);
    const inst = instansiOtomatis(req, body.instansi_id);

    try {
      const notaId = await withTransaction(async (client) => {
        const nota = await client.query(INSERT_NOTA_SQL, [
          inst, noNota, tglNota, penyedia, total,
          S(body.no_sp2d), S(body.kontrak || body.bentuk_kontrak), S(body.sub_kegiatan),
          S(body.status_spj) || 'belum_dikumpulkan', S(body.created_by) || S(req.user?.nip) || 'system',
          S(body.sub_kegiatan_uraian),
        ]);

        const resolvedItems = [];
        for (const it of items) {
          let barangId = S(it.barang_id);
          if (!barangId && S(it.nama_barang)) {
            const nama = S(it.nama_barang);
            const found = await client.query(
              `SELECT id FROM "SIMAPO".barang WHERE LOWER(TRIM(nama)) = LOWER(TRIM($1)) AND instansi_id = $2 LIMIT 1`,
              [nama, inst]
            );
            if (found.rows.length) {
              barangId = found.rows[0].id;
            } else {
              const kode = S(it.kode_barang) || `BPH-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
              const insB = await client.query(
                `INSERT INTO "SIMAPO".barang
                   (id, kodebarang, koderekening, nama, satuan, jenisbarang, spesifikasi, stok_saat_ini, minimumstok, hargasatuan, isactive, createdat, updatedat, instansi_id)
                 VALUES (gen_random_uuid()::text, $1, $2, $3, $4, 'Habis Pakai', $5, 0, 0, $6, true, NOW(), NOW(), $7)
                 RETURNING id`,
                [kode, S(it.kode_rekening) || null, nama, S(it.satuan) || 'Unit', S(it.spesifikasi) || null, N(it.harga_satuan), inst]
              );
              barangId = insB.rows[0].id;
            }
          }
          resolvedItems.push({ ...it, barang_id: barangId });
        }

        const params = [nota.rows[0].id];
        const tuples = resolvedItems.map((it) => {
          const volume = N(it.volume) || 1;
          const harga = N(it.harga_satuan);
          const n = params.length + 1;
          params.push(S(it.barang_id), volume, harga, volume * harga, S(it.kode_rekening), S(it.uraian_belanja));
          return `($1, $${n}, $${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5})`;
        });
        await client.query(INSERT_DETAIL_SQL.replace('%VALUES%', tuples.join(', ')), params);
        await client.query(UPDATE_STOK_SQL, [nota.rows[0].id]);
        return nota.rows[0].id;
      });

      return res.json({ ok: true, message: 'Penerimaan berhasil disimpan.', id: notaId });
    } catch {
      // ROLLBACK sudah dilakukan withTransaction, jadi tidak ada nota yatim.
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan penerimaan.' });
    }
  });

  // ── Update & Hapus Item Penerimaan / Pengadaan Permen 47 ──
  router.post('/penerimaan-item-update', async (req, res) => {
    const b = req.body || {};
    const detailId = S(b.detail_id);
    const penerimaanId = S(b.penerimaan_id);
    const inst = instansiOtomatis(req, b.instansi_id);
    if (!detailId && !penerimaanId) {
      return res.status(400).json({ ok: false, message: 'detail_id wajib disertakan.' });
    }
    const vol = N(b.jumlah ?? b.volume);
    const harga = N(b.harga_satuan);
    const totalHarga = Math.max(0, vol * harga);
    try {
      await withTransaction(async (client) => {
        if (detailId) {
          const upd = await client.query(
            `UPDATE "SIMAPO".detail_penerimaan dp
             SET volume = $1, harga_satuan = $2, total_harga = $3
             FROM "SIMAPO".penerimaan_barang pb
             WHERE dp.id::text = $4 AND dp.penerimaan_id = pb.id AND pb.instansi_id = $5
             RETURNING dp.penerimaan_id::text AS pid`,
            [vol, harga, totalHarga, detailId, inst]
          );
          if (!upd.rows.length) throw new Error('NOT_FOUND');
          const pid = upd.rows[0].pid;
          await client.query(
            `UPDATE "SIMAPO".penerimaan_barang
             SET tgl_nota = COALESCE(NULLIF($1,'')::date, tgl_nota),
                 penyedia = COALESCE(NULLIF($2,''), penyedia),
                 kontrak = COALESCE(NULLIF($3,''), kontrak),
                 sub_kegiatan = COALESCE(NULLIF($4,''), sub_kegiatan),
                 no_sp2d = COALESCE(NULLIF($5,''), no_sp2d),
                 total_nilai = COALESCE((SELECT SUM(total_harga) FROM "SIMAPO".detail_penerimaan WHERE penerimaan_id::text = $6), 0)
             WHERE id::text = $6 AND instansi_id = $7`,
            [S(b.tgl_nota), S(b.nama_penyedia || b.penyedia), S(b.bentuk_kontrak || b.kontrak), S(b.sub_kegiatan), S(b.dokumen_sumber || b.no_sp2d), pid, inst]
          );
        }
      });
      return res.json({ ok: true, message: 'Data pengadaan berhasil diperbarui.' });
    } catch (e) {
      if (e.message === 'NOT_FOUND') return res.status(404).json({ ok: false, message: 'Item pengadaan tidak ditemukan.' });
      return res.status(500).json({ ok: false, message: 'Gagal memperbarui data pengadaan.' });
    }
  });

  router.post('/penerimaan-item-delete', async (req, res) => {
    const b = req.body || {};
    const detailId = S(b.detail_id);
    const inst = instansiOtomatis(req, b.instansi_id);
    if (!detailId) return res.status(400).json({ ok: false, message: 'detail_id wajib disertakan.' });
    try {
      await withTransaction(async (client) => {
        const del = await client.query(
          `DELETE FROM "SIMAPO".detail_penerimaan dp
           USING "SIMAPO".penerimaan_barang pb
           WHERE dp.id::text = $1 AND dp.penerimaan_id = pb.id AND pb.instansi_id = $2
           RETURNING dp.penerimaan_id::text AS pid`,
          [detailId, inst]
        );
        if (!del.rows.length) throw new Error('NOT_FOUND');
        const pid = del.rows[0].pid;
        const rem = await client.query(`SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total_harga),0) AS tot FROM "SIMAPO".detail_penerimaan WHERE penerimaan_id::text = $1`, [pid]);
        if ((rem.rows[0]?.cnt || 0) === 0) {
          await client.query(`DELETE FROM "SIMAPO".penerimaan_barang WHERE id::text = $1 AND instansi_id = $2`, [pid, inst]);
        } else {
          await client.query(`UPDATE "SIMAPO".penerimaan_barang SET total_nilai = $1 WHERE id::text = $2 AND instansi_id = $3`, [rem.rows[0].tot, pid, inst]);
        }
      });
      return res.json({ ok: true, message: 'Item pengadaan dihapus.' });
    } catch (e) {
      if (e.message === 'NOT_FOUND') return res.status(404).json({ ok: false, message: 'Item pengadaan tidak ditemukan.' });
      return res.status(500).json({ ok: false, message: 'Gagal menghapus item pengadaan.' });
    }
  });

  // ── Laporan Pengadaan Permen 47 (Data JSON) ──
  router.get('/laporan-permen47', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const periode = S(req.query?.periode || 'TAHUNAN');
      const tahun = req.query?.tahun || new Date().getFullYear();
      const p = resolvePeriode(periode, tahun);

      let { rows } = await query(LAPORAN_PERMEN47_PENERIMAAN_SQL, [inst, p.startDate, p.endDate]);
      if (!rows || !rows.length) {
        const fallback = await query(LAPORAN_PERMEN47_FALLBACK_SQL, [inst]);
        rows = fallback.rows || [];
      }

      const grouped = groupPermen47Rows(rows);
      return res.json({
        ok: true,
        data: {
          periode: p.periode,
          tahun: p.tahun,
          instansi_id: inst,
          rows: grouped.hierarchicalRows,
          total_nilai: grouped.totalNilai,
        },
      });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat Laporan Pengadaan Permen 47.' });
    }
  });

  // ── Laporan Pengadaan Permen 47 (Download Excel .xlsx) ──
  router.get('/laporan-permen47/xlsx', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const periode = S(req.query?.periode || 'TAHUNAN');
      const tahun = req.query?.tahun || new Date().getFullYear();
      const p = resolvePeriode(periode, tahun);

      let { rows } = await query(LAPORAN_PERMEN47_PENERIMAAN_SQL, [inst, p.startDate, p.endDate]);
      if (!rows || !rows.length) {
        const fallback = await query(LAPORAN_PERMEN47_FALLBACK_SQL, [inst]);
        rows = fallback.rows || [];
      }

      const grouped = groupPermen47Rows(rows);
      const buf = generatePermen47Excel({
        periode: p.periode,
        tahun: p.tahun,
        instansi_id: inst,
        rows: grouped.hierarchicalRows,
        total_nilai: grouped.totalNilai,
        instansi_nama: inst,
      });

      const filename = `Laporan_Pengadaan_Pakai_Habis_Permen47_${p.periode}_${p.tahun}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (typeof res.send === 'function') {
        return res.send(buf);
      }
      return res.end(buf);
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal membuat file Excel Laporan Permen 47.' });
    }
  });

  // ── Riwayat pemeliharaan ──
  router.get('/pemeliharaan', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const barang = S(req.query?.barang_id);
      const sql = PEMELIHARAAN_SQL.replace('%FILTER%', barang ? 'AND p.barang_id = $2' : '');
      const params = barang ? [inst, barang] : [inst];
      const { rows } = await query(sql, params);
      return res.json({ ok: true, data: rows });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat riwayat pemeliharaan.' });
    }
  });

  // ── Simpan pemeliharaan (single item atau batch items[] secara atomik dalam 1 INSERT) ──
  router.post('/pemeliharaan', async (req, res) => {
    const body = req.body || {};
    const barangId = S(body.barang_id);
    const items = Array.isArray(body.items) && body.items.length
      ? body.items
      : [{
          tgl_pemeliharaan: body.tgl_pemeliharaan,
          jenis_pemeliharaan: body.jenis_pemeliharaan,
          biaya: body.biaya,
          nama_penyedia: body.nama_penyedia,
          bentuk_kontrak: body.bentuk_kontrak,
          keterangan: body.keterangan,
        }];
    const validItems = items.filter((it) => it && S(it.jenis_pemeliharaan));
    if (!barangId || !validItems.length) {
      return res.status(400).json({ ok: false, message: 'barang_id dan jenis_pemeliharaan wajib diisi.' });
    }
    try {
      const inst = instansiOtomatis(req, body.instansi_id);
      const today = new Date().toISOString().slice(0, 10);
      if (validItems.length === 1) {
        const it = validItems[0];
        const { rows } = await query(INSERT_PEMELIHARAAN_SQL, [
          inst, barangId, S(it.tgl_pemeliharaan) || today,
          S(it.jenis_pemeliharaan), BIAYA_MIN(it.biaya),
          S(it.nama_penyedia), S(it.bentuk_kontrak), S(it.keterangan),
        ]);
        const id = rows[0]?.id ?? null;
        return res.json({ ok: true, message: 'Pemeliharaan berhasil disimpan.', id, ids: id != null ? [id] : [] });
      }
      // Multi-row single INSERT bersifat atomik di PostgreSQL (all-or-nothing, 1 roundtrip).
      const normTgl = (v) => {
        const str = S(v).slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : today;
      };
      const params = [];
      const tuples = validItems.map((it) => {
        const base = params.length;
        params.push(
          inst, barangId, normTgl(it.tgl_pemeliharaan),
          S(it.jenis_pemeliharaan), BIAYA_MIN(it.biaya),
          S(it.nama_penyedia), S(it.bentuk_kontrak), S(it.keterangan),
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}::date, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`;
      });
      const multiSql = `INSERT INTO "SIMAPO".pemeliharaan
        (instansi_id, barang_id, tgl_pemeliharaan, jenis_pemeliharaan, biaya, nama_penyedia, bentuk_kontrak, keterangan)
        VALUES ${tuples.join(', ')}
        RETURNING id`;
      const { rows } = await query(multiSql, params);
      const ids = (rows || []).map((r) => r.id).filter((v) => v != null);
      return res.json({
        ok: true,
        message: 'Pemeliharaan berhasil disimpan.',
        id: ids[0] ?? null,
        ids,
      });
    } catch (e) {
      console.error('[simapo/pemeliharaan]', e?.message || e);
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan pemeliharaan.' });
    }
  });

  // ── Batch simpan/ubah/hapus seluruh baris 1 kartu aset secara atomik ──
  router.post('/pemeliharaan-batch', async (req, res) => {
    const body = req.body || {};
    const barangId = S(body.barang_id);
    const items = Array.isArray(body.items) ? body.items.filter((it) => it && S(it.jenis_pemeliharaan)) : [];
    const deletedIds = Array.isArray(body.deleted_ids) ? body.deleted_ids.map((x) => S(x)).filter(Boolean) : [];
    if (!barangId) return res.status(400).json({ ok: false, message: 'barang_id wajib diisi.' });
    if (!items.length && !deletedIds.length) {
      return res.status(400).json({ ok: false, message: 'Minimal 1 baris pemeliharaan wajib diisi.' });
    }
    const inst = instansiOtomatis(req, body.instansi_id);
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const normTgl = (v) => {
      const str = S(v).slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : today;
    };
    try {
      const stats = await withTransaction(async (client) => {
        let updated = 0, inserted = 0, deleted = 0;
        for (const delId of deletedIds) {
          const dRes = await client.query(
            `DELETE FROM "SIMAPO".pemeliharaan WHERE id::text = $1 AND instansi_id = $2 RETURNING id`,
            [delId, inst]
          );
          deleted += dRes.rowCount || 0;
        }
        for (const it of items) {
          const rowId = S(it.id);
          const tgl = normTgl(it.tgl_pemeliharaan);
          if (rowId) {
            const uRes = await client.query(
              `UPDATE "SIMAPO".pemeliharaan
               SET barang_id = $3, tgl_pemeliharaan = $4::date, jenis_pemeliharaan = $5,
                   biaya = $6, nama_penyedia = $7, bentuk_kontrak = $8, keterangan = $9
               WHERE id::text = $1 AND instansi_id = $2
               RETURNING id`,
              [rowId, inst, barangId, tgl, S(it.jenis_pemeliharaan), BIAYA_MIN(it.biaya), S(it.nama_penyedia), S(it.bentuk_kontrak), S(it.keterangan)]
            );
            updated += uRes.rowCount || 0;
          } else {
            await client.query(
              INSERT_PEMELIHARAAN_SQL,
              [inst, barangId, tgl, S(it.jenis_pemeliharaan), BIAYA_MIN(it.biaya), S(it.nama_penyedia), S(it.bentuk_kontrak), S(it.keterangan)]
            );
            inserted += 1;
          }
        }
        return { updated, inserted, deleted };
      });
      return res.json({ ok: true, message: 'Kartu pemeliharaan berhasil diperbarui.', ...stats });
    } catch (e) {
      console.error('[simapo/pemeliharaan-batch]', e?.message || e);
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan perubahan kartu pemeliharaan.' });
    }
  });

  // ── Ubah pemeliharaan ──
  router.post('/pemeliharaan-update', async (req, res) => {
    const body = req.body || {};
    const id = S(body.id);
    const item = Array.isArray(body.items) && body.items.length ? body.items[0] : body;
    const barangId = S(body.barang_id || item?.barang_id);
    const jenis = S(item?.jenis_pemeliharaan);
    if (!id || !barangId || !jenis) {
      return res.status(400).json({ ok: false, message: 'id, barang_id, dan jenis_pemeliharaan wajib diisi.' });
    }
    try {
      const inst = instansiOtomatis(req, body.instansi_id);
      const { rowCount, rows } = await query(
        `UPDATE "SIMAPO".pemeliharaan
         SET barang_id = $3,
             tgl_pemeliharaan = COALESCE(NULLIF($4, '')::date, tgl_pemeliharaan),
             jenis_pemeliharaan = $5,
             biaya = $6,
             nama_penyedia = $7,
             bentuk_kontrak = $8,
             keterangan = $9
         WHERE id::text = $1 AND instansi_id = $2
         RETURNING id`,
        [
          id, inst, barangId, S(item?.tgl_pemeliharaan), jenis,
          BIAYA_MIN(item?.biaya), S(item?.nama_penyedia), S(item?.bentuk_kontrak), S(item?.keterangan),
        ]
      );
      if (!rowCount && !rows?.length) return res.status(404).json({ ok: false, message: 'Data pemeliharaan tidak ditemukan.' });
      return res.json({ ok: true, message: 'Data pemeliharaan berhasil diubah.' });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal mengubah data pemeliharaan.' });
    }
  });

  // ── Hapus pemeliharaan ──
  router.post('/pemeliharaan-delete', async (req, res) => {
    const body = req.body || {};
    const id = S(body.id);
    if (!id) return res.status(400).json({ ok: false, message: 'id pemeliharaan wajib diisi.' });
    try {
      const inst = instansiOtomatis(req, body.instansi_id);
      const { rowCount, rows } = await query(
        'DELETE FROM "SIMAPO".pemeliharaan WHERE id::text = $1 AND instansi_id = $2 RETURNING id',
        [id, inst]
      );
      if (!rowCount && !rows?.length) return res.status(404).json({ ok: false, message: 'Data pemeliharaan tidak ditemukan.' });
      return res.json({ ok: true, message: 'Riwayat pemeliharaan dihapus.' });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menghapus riwayat pemeliharaan.' });
    }
  });

  // ── Kartu Pemeliharaan (Download Excel .xlsx) ──
  router.get('/kartu-pemeliharaan/xlsx', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const barangId = S(req.query?.barang_id);
      const tahun = req.query?.tahun ? Number(req.query.tahun) : null;

      let maintFilter = '';
      const maintParams = [inst];
      if (barangId && barangId !== 'ALL') {
        maintParams.push(barangId);
        maintFilter += ` AND p.barang_id = $${maintParams.length}`;
      }
      if (tahun && Number.isInteger(tahun)) {
        maintParams.push(tahun);
        maintFilter += ` AND EXTRACT(YEAR FROM p.tgl_pemeliharaan) = $${maintParams.length}`;
      }

      const maintSql = PEMELIHARAAN_SQL.replace('%FILTER%', maintFilter);
      const { rows: maintRows } = await query(maintSql, maintParams);

      let barangFilter = '';
      const barangParams = [inst];
      if (barangId && barangId !== 'ALL') {
        barangParams.push(barangId);
        barangFilter += ` AND b.id = $${barangParams.length}`;
      }
      const barangSql = KARTU_PEMELIHARAAN_BARANG_SQL.replace('%FILTER%', barangFilter);
      const { rows: barangRows } = await query(barangSql, barangParams);

      const cardMap = new Map();
      (barangRows || []).forEach((b) => {
        cardMap.set(b.id, {
          nama_barang: b.nama_barang,
          kodebarang: b.kodebarang,
          spesifikasi: b.spesifikasi,
          nomorinventaris: b.nomorinventaris,
          items: [],
        });
      });

      (maintRows || []).forEach((m) => {
        const bid = m.barang_id || 'UNKNOWN';
        if (!cardMap.has(bid)) {
          cardMap.set(bid, {
            nama_barang: m.nama_barang,
            kodebarang: m.kodebarang,
            spesifikasi: m.spesifikasi,
            nomorinventaris: m.nomorinventaris,
            items: [],
          });
        }
        cardMap.get(bid).items.push(m);
      });

      let cards = [];
      if (barangId && barangId !== 'ALL') {
        const c = cardMap.get(barangId);
        cards = c ? [c] : [];
      } else {
        cards = Array.from(cardMap.values()).filter((c) => c.items.length > 0);
        if (!cards.length) {
          cards = Array.from(cardMap.values()).slice(0, 10);
        }
      }

      const buf = generateKartuPemeliharaanExcel({
        cards,
        instansi_nama: inst,
        tahun,
      });

      const filePrefix = barangId && barangId !== 'ALL' ? barangId : 'ALL';
      const fileTahun = tahun || 'SEMUA';
      const filename = `Kartu_Pemeliharaan_${filePrefix}_${fileTahun}.xlsx`;

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (typeof res.send === 'function') {
        return res.send(buf);
      }
      return res.end(buf);
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal membuat file Excel Kartu Pemeliharaan.' });
    }
  });

  // ── Daftar BKU ──
  router.get('/bku', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(BKU_LIST_SQL, [inst]);
      return res.json({ ok: true, data: rows });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat data BKU.' });
    }
  });

  // ── Simpan BKU (satu baris atau bulk) ──
  router.post('/bku', async (req, res) => {
    const body = req.body || {};
    const rows = barisBKU(body);
    if (!rows.length) {
      return res.status(400).json({ ok: false, message: 'Data BKU kosong.' });
    }
    if (rows.length > BATAS_BKU) {
      return res.status(400).json({ ok: false, message: `Maksimal ${BATAS_BKU} baris per permintaan.` });
    }

    const inst = instansiOtomatis(req, body.instansi_id);
    // Default bulan/tahun mengikuti jam lokal server, sama seperti n8n. Pakai UTC
    // karena zona produksi Asia/Jakarta tidak diasumsikan di sini: yang penting
    // angka yang sama untuk satu request, dan angka itulah yang disimpan.
    const now = new Date();
    const bulanDefault = body.bulan || now.getUTCMonth() + 1;
    const tahunDefault = body.tahun || now.getUTCFullYear();

    try {
      const params = [];
      const tuples = rows.map((r) => {
        const n = params.length;
        params.push(
          inst,
          N(r.bulan) || bulanDefault,
          N(r.tahun) || tahunDefault,
          kosongkan(r.no_urut),
          kosongkan(r.tgl),
          S(r.uraian),
          S(r.kode_rekening),
          N(r.penerimaan),
          N(r.pengeluaran),
          N(r.saldo)
        );
        return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6}, $${n + 7}, $${n + 8}, $${n + 9}, $${n + 10})`;
      });
      const { rows: out } = await query(INSERT_BKU_SQL.replace('%VALUES%', tuples.join(', ')), params);
      return res.json({ ok: true, message: 'BKU berhasil disimpan.', ids: out.map((r) => r.id) });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan BKU.' });
    }
  });

  // ── Kategori barang ──
  // Path native memakai nama path n8n (bukan REST bersih) supaya peta
  // NATIVE_TO_LEGACY di config.js mekanis dan tidak ambigu saat 30 endpoint
  // berikutnya ikut dipindah. "Delete" tetap POST karena simapoSubmit() di
  // frontend memang hardcoded POST; mengubahnya jadi DELETE menyentuh client
  // tanpa perlu.
  router.get('/kategori-list', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(KATEGORI_LIST_SQL, [inst]);
      return res.json({ ok: true, data: rows[0]?.items ?? [] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat daftar kategori.' });
    }
  });

  router.post('/kategori-save', async (req, res) => {
    const nama = S(req.body?.nama);
    if (!nama) return res.status(400).json({ ok: false, message: 'nama wajib diisi.' });
    try {
      const inst = instansiOtomatis(req, req.body?.instansi_id);
      const { rows } = await query(KATEGORI_SAVE_SQL, [nama, S(req.body?.deskripsi), inst]);
      return res.json({ ok: true, message: 'Kategori berhasil disimpan.', ...(rows[0] || {}) });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan kategori.' });
    }
  });

  router.post('/kategori-delete', async (req, res) => {
    const id = S(req.body?.id);
    if (!id) return res.status(400).json({ ok: false, message: 'id wajib diisi.' });
    try {
      const inst = instansiOtomatis(req, req.body?.instansi_id);
      const { rows } = await query(KATEGORI_DELETE_SQL, [id, inst]);
      if (!rows.length) return res.status(404).json({ ok: false, message: 'Kategori tidak ditemukan.' });
      return res.json({ ok: true, message: 'Kategori berhasil dihapus.', ...rows[0] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menghapus kategori.' });
    }
  });

  // ── Katalog (daftar read-only, tanpa join kategori) ──
  router.get('/katalog', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(KATALOG_SQL, [inst]);
      return res.json({ ok: true, data: rows[0]?.items ?? [] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat katalog.' });
    }
  });

  // ── Master barang (CRUD admin) ──
  router.get('/admin-master-list', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(MASTER_LIST_SQL, [inst]);
      return res.json({ ok: true, data: rows[0]?.items ?? [] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat master barang.' });
    }
  });

  router.post('/admin-master-save', async (req, res) => {
    const body = req.body || {};
    if (!S(body.nama)) return res.status(400).json({ ok: false, message: 'Nama barang wajib diisi.' });
    const jenis = normalJenis(body.jenisbarang);
    const kategoriid = S(body.kategoriid) || null;
    try {
      const { rows } = await query(MASTER_SAVE_SQL, [
        S(body.id) || null,
        S(body.kodebarang) || buatKodeBarang(jenis, kategoriid),
        S(body.nama),
        jenis,
        S(body.satuan) || 'Unit',
        S(body.spesifikasi),
        S(body.foto),
        Math.max(0, N(body.stok_saat_ini)),
        Math.max(0, N(body.minimumstok)),
        Math.max(0, N(body.hargasatuan)),
        kategoriid,
        instansiOtomatis(req, body.instansi_id),
      ]);
      // RETURNING kosong berarti DO UPDATE kena WHERE dan baris milik instansi
      // lain:/id tidak ada. Jangan laporkan berhasil kalau tidak ada yang berubah.
      if (!rows.length) {
        return res.status(404).json({ ok: false, message: 'Barang tidak ditemukan atau bukan milik instansi ini.' });
      }
      // Best-effort: beri kode aset unik pada unit baru yang belum punya.
      try {
        const ka = buatKodeAset({
          nama: S(body.nama), kodeBarang: S(body.kodebarang) || undefined,
          tahun: new Date().getFullYear(), harga: N(body.hargasatuan),
        });
        await query(`UPDATE "SIMAPO".unit_aset SET kode_aset=$1 WHERE barangid=$2 AND (kode_aset IS NULL OR kode_aset='')`, [ka, rows[0].id]);
      } catch { /* kode_aset diisi ulang oleh scripts/gen-kode-aset.mjs bila gagal */ }
      return res.json({ ok: true, message: 'Barang berhasil disimpan.', ...rows[0] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan barang.' });
    }
  });

  router.post('/admin-master-delete', async (req, res) => {
    const id = S(req.body?.id);
    if (!id) return res.status(400).json({ ok: false, message: 'id wajib diisi.' });
    try {
      const inst = instansiOtomatis(req, req.body?.instansi_id);
      const { rows } = await query(MASTER_DELETE_SQL, [id, inst]);
      if (!rows.length) return res.status(404).json({ ok: false, message: 'Barang tidak ditemukan.' });
      return res.json({ ok: true, message: 'Barang berhasil dihapus.', ...rows[0] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menghapus barang.' });
    }
  });

  // ── Mutasi stok ──
  router.get('/mutasi-list', async (req, res) => {
    try {
      const inst = instansiOtomatis(req, req.query?.instansi_id);
      const { rows } = await query(MUTASI_LIST_SQL, [inst]);
      return res.json({ ok: true, data: rows[0]?.items ?? [] });
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal memuat riwayat mutasi.' });
    }
  });

  router.post('/mutasi-save', async (req, res) => {
    const body = req.body || {};
    // Frontend mengirim barang_id + jenis. Bentuk lama n8n (barangmasukid /
    // barangkeluarid) tetap diterima supaya tidak ada pemanggil yang ikut patah.
    const barangId = S(body.barang_id) || S(body.barangid)
      || S(body.barangmasukid) || S(body.barangkeluarid);
    const jumlah = Number(body.jumlah);

    if (!barangId) return res.status(400).json({ ok: false, message: 'barang_id wajib diisi.' });
    if (!Number.isInteger(jumlah) || jumlah < 1) {
      return res.status(400).json({ ok: false, message: 'jumlah harus bilangan bulat >= 1.' });
    }

    const inst = instansiOtomatis(req, body.instansi_id);
    const masuk = String(body.jenis || 'MASUK').toUpperCase() === 'MASUK';
    // RUSAK, TRANSFER, dan KELUAR semuanya mengurangi stok: sama dengan
    // perhitungan frontend di submitMutasiBarang.
    const delta = masuk ? jumlah : -jumlah;
    const dibuatOleh = S(req.user?.nip) || null;

    try {
      const hasil = await withTransaction(async (client) => {
        await client.query(MUTASI_INSERT_SQL, [
          masuk ? barangId : null,
          masuk ? null : barangId,
          dibuatOleh,
          jumlah,
          S(body.keterangan),
          inst,
        ]);
        const stok = await client.query(MUTASI_STOK_SQL, [barangId, delta, inst]);
        // RETURNING kosong = barang tidak ada, tidak aktif, atau milik instansi
        // lain. Lempar supaya rollback membatalkan mutasi yang baru ditulis;
        // kalau tidak, riwayat mutasi akan mencatat barang yang tak pernah
        // berubah stoknya.
        if (!stok.rows.length) {
          const e = new Error('barang tidak ditemukan');
          e.kode = 'BARANG_TIDAK_ADA';
          throw e;
        }
        return stok.rows[0];
      });

      return res.json({
        ok: true,
        message: masuk ? 'Barang masuk tersimpan.' : 'Barang keluar tersimpan.',
        ...hasil,
      });
    } catch (e) {
      if (e?.kode === 'BARANG_TIDAK_ADA') {
        return res.status(404).json({ ok: false, message: 'Barang tidak ditemukan atau bukan milik instansi ini.' });
      }
      return res.status(500).json({ ok: false, message: 'Gagal menyimpan mutasi.' });
    }
  });

  return router;
}