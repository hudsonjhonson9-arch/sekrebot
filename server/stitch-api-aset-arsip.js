/**
 * Mounts Stitch aset & arsip routes (`/aset/*` and `/arsip/mobile-data`) on the given router.
 */
export function mountStitchAsetArsipRoutes(router, ctx) {
  const { query } = ctx;

  // 10. ASET & SIMAPO: List barang with rich details
  router.get('/aset/barang', async (req, res) => {
    try {
      const { rows } = await query(`
        SELECT b.id, b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan, b.stok_saat_ini,
               COALESCE((SELECT ua.nomorinventaris FROM "SIMAPO".unit_aset ua WHERE ua.barangid = b.id LIMIT 1), b.kodebarang) AS nomorinventaris,
               COALESCE((SELECT r.nama FROM "SIMAPO".ruangan r JOIN "SIMAPO".unit_aset ua ON ua.ruangan_id = r.id WHERE ua.barangid = b.id LIMIT 1), 'Ruang BAPPERIDA') AS nama_ruangan,
               COALESCE((SELECT ua.kondisi FROM "SIMAPO".unit_aset ua WHERE ua.barangid = b.id LIMIT 1), 'Baik') AS kondisi
        FROM "SIMAPO".barang b
        WHERE b.instansi_id = 'bapperida' OR b.instansi_id IS NULL
        ORDER BY b.nama ASC
        LIMIT 100
      `);
      return res.json({ ok: true, data: rows });
    } catch (err) {
      console.error('[stitch-api] aset/barang error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal memuat barang aset: ' + err.message });
    }
  });

  // 11. ASET & SIMAPO: Riwayat Pemeliharaan & Form Save
  router.get('/aset/pemeliharaan', async (req, res) => {
    try {
      const { rows } = await query(`
        SELECT p.id, p.barang_id, b.nama AS nama_barang, b.kodebarang, b.spesifikasi,
               p.tgl_pemeliharaan, p.jenis_pemeliharaan, p.biaya, p.nama_penyedia, p.bentuk_kontrak, p.keterangan
        FROM "SIMAPO".pemeliharaan p
        LEFT JOIN "SIMAPO".barang b ON b.id = p.barang_id
        WHERE p.instansi_id = 'bapperida' OR p.instansi_id IS NULL
        ORDER BY p.tgl_pemeliharaan DESC
        LIMIT 50
      `);
      return res.json({ ok: true, data: rows });
    } catch (err) {
      console.error('[stitch-api] aset/pemeliharaan error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal memuat pemeliharaan: ' + err.message });
    }
  });

  router.post('/aset/pemeliharaan', async (req, res) => {
    try {
      const b = req.body || {};
      const barangId = String(b.barang_id || '').trim();
      const jenis = String(b.jenis_pemeliharaan || 'Perbaikan Rutin').trim();
      const tgl = b.tgl_pemeliharaan || new Date().toISOString().slice(0, 10);
      const biaya = parseInt(b.biaya || '0', 10);
      const penyedia = String(b.nama_penyedia || 'CV. Sumba Mandiri').trim();
      const kontrak = String(b.bentuk_kontrak || 'SPK').trim();
      const ket = String(b.keterangan || '').trim();

      if (!barangId) return res.status(400).json({ ok: false, message: 'Barang Aset wajib dipilih.' });

      const { rows } = await query(`
        INSERT INTO "SIMAPO".pemeliharaan
          (instansi_id, barang_id, tgl_pemeliharaan, jenis_pemeliharaan, biaya, nama_penyedia, bentuk_kontrak, keterangan)
        VALUES ('bapperida', $1, NULLIF($2, '')::date, $3, $4, $5, $6, $7)
        RETURNING id
      `, [barangId, tgl, jenis, biaya, penyedia, kontrak, ket]);

      return res.json({ ok: true, message: 'Kartu pemeliharaan berhasil dicatat di PostgreSQL.', id: rows[0]?.id });
    } catch (err) {
      console.error('[stitch-api] aset/pemeliharaan save error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal mencatat pemeliharaan: ' + err.message });
    }
  });

  // 12. MOBILE REAL ASET DATA (SIMAPO & KIR)
  router.get('/aset/mobile-data', async (req, res) => {
    try {
      const nip = String(req.query.nip || '').trim();
      const userId = String(req.query.userId || '').trim();

      const [kondisiRes, pRes, _opRes, katRes, pjmRes] = await Promise.all([
        query(`
          SELECT kondisi, count(*)::int AS count 
          FROM "SIMAPO".unit_aset 
          GROUP BY kondisi
        `),
        (nip || userId)
          ? query(`
              SELECT ua.id, ua.nomorinventaris, ua.kondisi, COALESCE(ua.merk_type, '') AS merk_type,
                     COALESCE(ua.model_jenis, '') AS model_jenis, COALESCE(ua.no_register, '') AS no_register,
                     COALESCE(ua.ukuran, '') AS ukuran, COALESCE(ua.bahan, '') AS bahan,
                     COALESCE(ua.warna, '') AS warna, COALESCE(ua.tahun_pembuatan, '') AS tahun_pembuatan,
                     COALESCE(ua.roda, '') AS roda, COALESCE(ua.no_polisi, '') AS no_polisi,
                     COALESCE(ua.no_rangka, '') AS no_rangka, COALESCE(ua.no_mesin, '') AS no_mesin,
                     COALESCE(ua.keterangan, '') AS keterangan,
                     ua.tahunperolehan, ua.nilaiperolehan, ua.kib, ua.kode_aset, ua.qrcode,
                     ua.pegawai_id, ua.ruangan_id,
                     b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
                     r.nama AS nama_ruangan, COALESCE(r.penanggung_nama, '') AS penanggung_ruangan,
                     COALESCE(u.username, '') AS nama_pemegang, COALESCE(u."NIP", '') AS nip_pemegang,
                     'Dipegang Pribadi' AS status_pemegang
              FROM "SIMAPO".unit_aset ua
              JOIN "SIMAPO".barang b ON b.id = ua.barangid
              LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
              LEFT JOIN public.user_list u ON u.id::text = ua.pegawai_id OR (ua.pegawai_id IS NOT NULL AND ua.pegawai_id <> '' AND u."NIP" = ua.pegawai_id)
              WHERE ua.pegawai_id = $1 OR ua.pegawai_id = $2
              ORDER BY ua.tahunperolehan DESC, b.nama ASC
            `, [nip, userId])
          : Promise.resolve({ rows: [] }),
        query(`
          SELECT ua.id, ua.nomorinventaris, ua.kondisi, COALESCE(ua.merk_type, '') AS merk_type,
                 COALESCE(ua.model_jenis, '') AS model_jenis, COALESCE(ua.no_register, '') AS no_register,
                 COALESCE(ua.ukuran, '') AS ukuran, COALESCE(ua.bahan, '') AS bahan,
                 COALESCE(ua.warna, '') AS warna, COALESCE(ua.tahun_pembuatan, '') AS tahun_pembuatan,
                 COALESCE(ua.roda, '') AS roda, COALESCE(ua.no_polisi, '') AS no_polisi,
                 COALESCE(ua.no_rangka, '') AS no_rangka, COALESCE(ua.no_mesin, '') AS no_mesin,
                 COALESCE(ua.keterangan, '') AS keterangan,
                 ua.tahunperolehan, ua.nilaiperolehan, ua.kib, ua.kode_aset, ua.qrcode,
                 ua.pegawai_id, ua.ruangan_id,
                 b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
                 COALESCE(r.nama, 'Operasional BAPPERIDA') AS nama_ruangan,
                 COALESCE(r.penanggung_nama, '') AS penanggung_ruangan,
                 COALESCE(u.username, '') AS nama_pemegang, COALESCE(u."NIP", '') AS nip_pemegang,
                 'Operasional Bersama / Kendaraan Dinas' AS status_pemegang
          FROM "SIMAPO".unit_aset ua
          JOIN "SIMAPO".barang b ON b.id = ua.barangid
          LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
          LEFT JOIN public.user_list u ON u.id::text = ua.pegawai_id OR (ua.pegawai_id IS NOT NULL AND ua.pegawai_id <> '' AND u."NIP" = ua.pegawai_id)
          WHERE (ua.no_polisi IS NOT NULL AND ua.no_polisi != '')
             OR b.nama ILIKE '%motor%' OR b.nama ILIKE '%mobil%'
          ORDER BY ua.tahunperolehan DESC
          LIMIT 25
        `),
        query(`
          SELECT ua.id, ua.nomorinventaris, ua.kondisi, COALESCE(ua.merk_type, '') AS merk_type,
                 COALESCE(ua.model_jenis, '') AS model_jenis, COALESCE(ua.no_register, '') AS no_register,
                 COALESCE(ua.ukuran, '') AS ukuran, COALESCE(ua.bahan, '') AS bahan,
                 COALESCE(ua.warna, '') AS warna, COALESCE(ua.tahun_pembuatan, '') AS tahun_pembuatan,
                 COALESCE(ua.roda, '') AS roda, COALESCE(ua.no_polisi, '') AS no_polisi,
                 COALESCE(ua.no_rangka, '') AS no_rangka, COALESCE(ua.no_mesin, '') AS no_mesin,
                 COALESCE(ua.keterangan, '') AS keterangan,
                 ua.tahunperolehan, ua.nilaiperolehan, ua.kib, ua.kode_aset, ua.qrcode,
                 ua.pegawai_id, ua.ruangan_id,
                 b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
                 r.nama AS nama_ruangan, COALESCE(r.penanggung_nama, '') AS penanggung_ruangan,
                 COALESCE(u.username, '') AS nama_pemegang, COALESCE(u."NIP", '') AS nip_pemegang
          FROM "SIMAPO".unit_aset ua
          JOIN "SIMAPO".barang b ON b.id = ua.barangid
          LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
          LEFT JOIN public.user_list u ON u.id::text = ua.pegawai_id OR (ua.pegawai_id IS NOT NULL AND ua.pegawai_id <> '' AND u."NIP" = ua.pegawai_id)
          ORDER BY b.nama ASC, ua.nomorinventaris ASC
          LIMIT 1000
        `),
        (nip || userId)
          ? query(`
              SELECT p.id AS pinjam_id, p.nomorpeminjaman, p.tujuanpeminjaman,
                     TO_CHAR(p.tanggalmulai, 'YYYY-MM-DD') AS tanggalmulai,
                     TO_CHAR(p.tanggalselesai, 'YYYY-MM-DD') AS tanggalselesai,
                     p.status AS status_pinjam, p.kondisiawal,
                     ua.id, ua.nomorinventaris, ua.kondisi, ua.merk_type, ua.no_polisi, ua.kib, ua.kode_aset,
                     b.nama AS nama_barang, b.kodebarang, b.spesifikasi,
                     r.nama AS nama_ruangan,
                     'Dipinjam' AS status_pemegang
              FROM "SIMAPO".peminjaman p
              JOIN "SIMAPO".unit_aset ua ON ua.id = p.unitasetid
              JOIN "SIMAPO".barang b ON b.id = ua.barangid
              LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
              WHERE p.userid = $1 OR p.userid = $2
              ORDER BY p.createdat DESC
            `, [nip, userId]).catch(() => ({ rows: [] }))
          : Promise.resolve({ rows: [] }),
      ]);

      let totalUnit = 0;
      let kondisiBaik = 0;
      let kondisiKurang = 0;
      let kondisiRusak = 0;
      for (const row of kondisiRes.rows) {
        const cnt = Number(row.count) || 0;
        totalUnit += cnt;
        const k = (row.kondisi || '').toLowerCase();
        if (k.includes('baik') && !k.includes('kurang')) kondisiBaik += cnt;
        else if (k.includes('kurang')) kondisiKurang += cnt;
        else if (k.includes('rusak')) kondisiRusak += cnt;
      }
      const persenBaik = totalUnit > 0 ? ((kondisiBaik / totalUnit) * 100).toFixed(1) + '%' : '100%';

      // Personal assets strictly assigned to this employee (no shared operational vehicles mixed in)
      const personalAssets = [...pRes.rows];

      return res.json({
        ok: true,
        stats: {
          totalUnit,
          kondisiBaik,
          kondisiKurang,
          kondisiRusak,
          persenBaik,
          userHeldCount: personalAssets.length,
          borrowedCount: (pjmRes.rows || []).length
        },
        personalAssets,
        borrowedAssets: pjmRes.rows || [],
        katalogAssets: katRes.rows
      });
    } catch (err) {
      console.error('[stitch-api] aset/mobile-data error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal memuat data aset mobile: ' + err.message });
    }
  });

  // 12B. SCAN & CARI ASET BERDASARKAN QR / BARCODE / KODE / NOPOL
  router.get('/aset/scan', async (req, res) => {
    try {
      let q = String(req.query.q || '').trim();
      if (!q) {
        return res.status(400).json({ ok: false, message: 'Parameter q wajib diisi.' });
      }

      // Normalisasi jika q berbentuk URL atau prefix SIMAPO-
      if (q.includes('qr=')) {
        const m = q.match(/[?&]qr=([^&]+)/);
        if (m) q = decodeURIComponent(m[1]);
      }
      if (q.startsWith('SIMAPO-')) {
        q = q.slice(7);
      }

      const cleanQ = q.replace(/\s+/g, ' ');
      const noSpaceQ = q.replace(/\s+/g, '');

      const sql = `
        SELECT ua.id, ua.nomorinventaris, ua.kondisi, ua.merk_type, ua.tahunperolehan, 
               ua.nilaiperolehan, ua.no_polisi, ua.kib, ua.kode_aset, ua.qrcode,
               b.nama AS nama_barang, b.kodebarang, b.spesifikasi, b.satuan,
               COALESCE(r.nama, 'Operasional BAPPERIDA') AS nama_ruangan,
               COALESCE(u.username, 'Inventaris Umum BAPPERIDA') AS nama_pegawai,
               CASE 
                 WHEN ua.pegawai_id IS NOT NULL AND ua.pegawai_id != '' THEN 'Dipegang ASN'
                 ELSE 'Operasional Bersama'
               END AS status_pemegang
        FROM "SIMAPO".unit_aset ua
        JOIN "SIMAPO".barang b ON b.id = ua.barangid
        LEFT JOIN "SIMAPO".ruangan r ON r.id = ua.ruangan_id
        LEFT JOIN user_list u ON u."NIP" = ua.pegawai_id
        WHERE ua.id::text = $1
           OR ua.kode_aset ILIKE $2
           OR ua.nomorinventaris ILIKE $2
           OR ua.no_polisi ILIKE $2
           OR REPLACE(COALESCE(ua.no_polisi, ''), ' ', '') ILIKE $3
           OR ua.qrcode ILIKE $2
           OR b.nama ILIKE $2
        ORDER BY 
          CASE WHEN ua.id::text = $1 THEN 1 ELSE 2 END,
          ua.tahunperolehan DESC
        LIMIT 1
      `;

      const result = await query(sql, [q, `%${cleanQ}%`, `%${noSpaceQ}%`]);
      if (result.rows.length > 0) {
        return res.json({ ok: true, asset: result.rows[0] });
      } else {
        return res.status(404).json({ ok: false, message: `Aset dengan kode "${q}" tidak ditemukan di SIMAPO.` });
      }
    } catch (err) {
      console.error('[stitch-api] aset/scan error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal mencari aset: ' + err.message });
    }
  });

  // 13. TIKET KERUSAKAN / LAPOR KENDALA ASET
  router.post('/aset/tiket', async (req, res) => {
    try {
      const b = req.body || {};
      const judul = String(b.judul || 'Laporan Kerusakan Aset').trim();
      const deskripsi = String(b.deskripsi || '').trim();
      const prioritas = String(b.prioritas || 'Sedang').trim();
      const userid = String(b.userid || b.nip || '').trim();
      const lokasi = String(b.lokasi || 'Kantor BAPPERIDA').trim();

      if (!deskripsi) {
        return res.status(400).json({ ok: false, message: 'Deskripsi kendala wajib diisi.' });
      }

      const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
      const instansiId = String(req.user?.instansi_id || b.instansi_id || 'bapperida').trim() || 'bapperida';
      const seqRes = await query(
        `SELECT COALESCE(MAX(NULLIF(regexp_replace(split_part(nomortiket, '/', 3), '\\D', '', 'g'), '')::int), 0) AS max_seq
         FROM "SIMAPO".tiket_kerusakan WHERE nomortiket LIKE $1`,
        [`TKT/${year}/%`]
      );
      const nextSeq = Number(seqRes?.rows?.[0]?.max_seq || 0) + 1;
      const seqStr = String(nextSeq).padStart(4, '0');
      const id = `TKT-${year}-${seqStr}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
      const nomortiket = `TKT/${year}/${seqStr}`;

      await query(`
        INSERT INTO "SIMAPO".tiket_kerusakan
          (id, nomortiket, userid, judul, deskripsi, prioritas, lokasi, status, instansi_id, createdat, updatedat)
        VALUES
          ($1, $2, $3, $4, $5, $6, $7, 'Menunggu Penanganan', $8, NOW(), NOW())
      `, [id, nomortiket, userid, judul, deskripsi, prioritas, lokasi, instansiId]);

      return res.json({
        ok: true,
        message: `Tiket perbaikan berhasil dibuat dengan nomor ${nomortiket}.`,
        nomortiket
      });
    } catch (err) {
      console.error('[stitch-api] aset/tiket error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal membuat tiket kerusakan: ' + err.message });
    }
  });

  // 14. PEMINJAMAN ASET
  router.post('/aset/pinjam', async (req, res) => {
    try {
      const b = req.body || {};
      const unitasetid = String(b.unitasetid || '').trim();
      const keperluan = String(b.keperluan || '').trim();
      const tglMulai = b.tgl_mulai || new Date().toISOString().slice(0, 10);
      const tglSelesai = b.tgl_selesai || new Date().toISOString().slice(0, 10);
      const userid = String(b.userid || b.nip || '').trim();

      if (!unitasetid) return res.status(400).json({ ok: false, message: 'Unit aset wajib dipilih.' });
      if (!keperluan) return res.status(400).json({ ok: false, message: 'Keperluan peminjaman wajib diisi.' });

      const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
      const instansiId = String(req.user?.instansi_id || b.instansi_id || 'bapperida').trim() || 'bapperida';
      const seqRes = await query(
        `SELECT COALESCE(MAX(NULLIF(regexp_replace(split_part(nomorpeminjaman, '/', 3), '\\D', '', 'g'), '')::int), 0) AS max_seq
         FROM "SIMAPO".peminjaman WHERE nomorpeminjaman LIKE $1`,
        [`PJM/${year}/%`]
      );
      const nextSeq = Number(seqRes?.rows?.[0]?.max_seq || 0) + 1;
      const seqStr = String(nextSeq).padStart(4, '0');
      const id = `PJM-${year}-${seqStr}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
      const nomorpeminjaman = `PJM/${year}/${seqStr}`;

      await query(`
        INSERT INTO "SIMAPO".peminjaman
          (id, nomorpeminjaman, userid, unitasetid, tujuanpeminjaman, tanggalmulai, tanggalselesai, status, kondisiawal, instansi_id, createdat, updatedat)
        VALUES
          ($1, $2, $3, $4, $5, $6::timestamp, $7::timestamp, 'Menunggu Persetujuan', 'Baik', $8, NOW(), NOW())
      `, [id, nomorpeminjaman, userid, unitasetid, keperluan, tglMulai + ' 08:00:00', tglSelesai + ' 17:00:00', instansiId]);

      return res.json({
        ok: true,
        message: `Permohonan pinjam berhasil diajukan dengan nomor ${nomorpeminjaman}.`,
        nomorpeminjaman
      });
    } catch (err) {
      console.error('[stitch-api] aset/pinjam error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal mengajukan peminjaman: ' + err.message });
    }
  });

  // 15. MOBILE REAL ARSIP DATA (bapperida_dokumen)
  router.get('/arsip/mobile-data', async (req, res) => {
    try {
      const kategori = String(req.query.kategori || '').trim();
      const search = String(req.query.q || '').trim();

      let sql = `
        SELECT
          d.id,
          d.judul AS title,
          d.kategori AS type,
          d.tipe AS sector,
          COALESCE(d.file_type, 'PDF') AS "fileType",
          TO_CHAR(d.tanggal, 'YYYY') AS year,
          d.status,
          COALESCE(d.uploader_id, '') AS "uploaderId",
          COALESCE(u.username, d.uploader_id, 'Admin BAPPERIDA') AS uploader,
          COALESCE(d."desc", '') AS "desc",
          COALESCE(d.nomor_dokumen, '') AS "nomorDokumen",
          TO_CHAR(d.tanggal, 'DD Mon YYYY') AS "tanggalDokumen",
          COALESCE(d.ukuran, '1.2 MB') AS size,
          d.url,
          d.files,
          COALESCE(d.bidang, '') AS bidang,
          COALESCE(d.tags, '') AS tags,
          d.publik
        FROM bapperida_dokumen d
        LEFT JOIN user_list u ON u."NIP" = d.uploader_id
        WHERE 1=1
      `;
      const params = [];
      let idx = 1;

      if (kategori && kategori !== 'Semua') {
        sql += ` AND d.kategori = $${idx++}`;
        params.push(kategori);
      }

      if (search) {
        sql += ` AND (d.judul ILIKE $${idx} OR d.nomor_dokumen ILIKE $${idx})`;
        params.push(`%${search}%`);
        idx++;
      }

      sql += ` ORDER BY d.id DESC LIMIT 200`;

      const [{ rows }, countRes, katRes] = await Promise.all([
        query(sql, params),
        query('SELECT count(*)::int AS total FROM bapperida_dokumen'),
        query(`
          SELECT kategori, count(*)::int AS count
          FROM bapperida_dokumen
          WHERE kategori IS NOT NULL AND kategori != ''
          GROUP BY kategori
          ORDER BY count DESC
          LIMIT 8
        `),
      ]);
      const totalDocs = countRes.rows[0]?.total || 0;
      const parsedDocs = rows.map((row) => {
        let files = [];
        if (row.files) {
          try {
            const f = typeof row.files === 'string' ? JSON.parse(row.files) : row.files;
            if (Array.isArray(f)) files = f;
          } catch (_) {
            files = [];
          }
        }
        return { ...row, files };
      });

      return res.json({
        ok: true,
        stats: {
          totalDocs,
          storageDisplay: '14.8 GB / Cloud Storage BAPPERIDA',
          storagePercent: 29.6,
          kategoriBreakdown: katRes.rows
        },
        documents: parsedDocs
      });
    } catch (err) {
      console.error('[stitch-api] arsip/mobile-data error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal memuat data arsip: ' + err.message });
    }
  });

  // 15. KERTAS KERJA PKS (peta-ekonomi parity: Program -> Kegiatan -> Sub Kegiatan -> Output -> Periode)
  let _subPicColsReady = false;
  async function ensureSubPicCols() {
    if (_subPicColsReady) return;
    try {
      await query('ALTER TABLE public.pks_subkegiatan ADD COLUMN IF NOT EXISTS pic_id TEXT');
      await query('ALTER TABLE public.pks_subkegiatan ADD COLUMN IF NOT EXISTS pic_bidang TEXT');
      _subPicColsReady = true;
    } catch (err) {
      console.warn('[stitch-api] ensureSubPicCols skipped:', err.message);
    }
  }

  function parseKodeRekening(raw) {
    if (raw === undefined) return undefined;
    if (raw === null || raw === '') return [];
    const arr = Array.isArray(raw) ? raw : String(raw).split(/[\n,;]+/);
    return Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean)));
  }

  const VALID_SUB_STATUS = new Set(['draft', 'menunggu', 'disetujui', 'ditolak']);

  router.get('/pks/tahun', async (_req, res) => {
    try {
      const { rows } = await query(`
        SELECT t.tahun FROM public.pks_tahun t
        WHERE EXISTS (SELECT 1 FROM public.pks_program p WHERE p.tahun = t.tahun)
        ORDER BY t.tahun DESC
      `);
      const now = new Date().getFullYear();
      const nums = rows.map(r => Number(r.tahun)).filter(Boolean);
      for (const y of [now + 1, now, now - 1]) {
        if (!nums.includes(y)) nums.push(y);
      }
      const unik = [...new Set(nums)];
      const filled = new Set(rows.map(r => Number(r.tahun)));
      return res.json({
        ok: true,
        tahun: [...unik.filter(y => filled.has(y)), ...unik.filter(y => !filled.has(y))],
      });
    } catch (err) {
      console.error('[stitch-api] pks/tahun error:', err);
      const now = new Date().getFullYear();
      return res.json({ ok: true, tahun: [now, now - 1] });
    }
  });

  router.get('/pks/tree', async (req, res) => {
    const tahun = parseInt(req.query.tahun, 10) || new Date().getFullYear();
    try {
      await ensureSubPicCols();
      const [progRes, kegRes, subRes, kkRes] = await Promise.all([
        query('SELECT id, kode, nama, urutan, tahun FROM public.pks_program WHERE tahun = $1 ORDER BY urutan, kode', [tahun]),
        query('SELECT id, program_id, kode, nama, urutan FROM public.pks_kegiatan WHERE tahun = $1 ORDER BY urutan, kode', [tahun]),
        query(`SELECT s.id, s.kegiatan_id, s.kode, s.nama, s.urutan, s.indikator, s.target, s.pagu, s.kode_rekening,
                      s.realisasi, s.status_validasi, s.catatan_validasi, s.pic_id,
                      COALESCE(ul.username, s.pic_id) AS pic_nama,
                      COALESCE(NULLIF(s.pic_bidang, ''), ul.bidang) AS pic_bidang
               FROM public.pks_subkegiatan s
               LEFT JOIN public.user_list ul ON ul."NIP" = s.pic_id
               WHERE s.tahun = $1 ORDER BY s.urutan, s.kode`, [tahun]),
        query(`SELECT k.id, k.subkegiatan_id, k.nama, k.indikator, k.frekuensi,
                      k.target_per_tahun, k.bulan_wajib, k.deadline_rule, k.pic_id, k.keterangan,
                      COALESCE(ul.username, k.pic_id) AS pic_nama, ul.bidang AS pic_unit,
                      p.id AS periode_id, p.periode, p.periode_label,
                      TO_CHAR(p.deadline, 'YYYY-MM-DD') AS deadline, p.is_wajib,
                      p.doc_id, p.catatan, p.uploaded_by, p.uploaded_at,
                      d.judul AS doc_judul, d.status AS doc_status, d.url AS doc_link, d.files AS doc_files
               FROM public.kertas_kerja k
               JOIN public.pks_subkegiatan s ON s.id = k.subkegiatan_id
               LEFT JOIN public.user_list ul ON ul."NIP" = k.pic_id
               LEFT JOIN public.kertas_kerja_periode p ON p.kertas_kerja_id = k.id AND p.tahun = $1
               LEFT JOIN public.bapperida_dokumen d ON d.id = p.doc_id
               WHERE s.tahun = $1 AND k.is_active
               ORDER BY k.id, p.periode`, [tahun]),
      ]);

      const outputs = new Map();
      for (const r of kkRes.rows) {
        if (!outputs.has(r.id)) {
          outputs.set(r.id, {
            id: r.id, subkegiatan_id: r.subkegiatan_id, nama: r.nama, indikator: r.indikator,
            frekuensi: r.frekuensi, target_per_tahun: r.target_per_tahun,
            bulan_wajib: r.bulan_wajib || '*', deadline_rule: r.deadline_rule || 'year_end',
            pic_id: r.pic_id, pic_nama: r.pic_nama, pic_unit: r.pic_unit,
            keterangan: r.keterangan, periods: [],
          });
        }
        if (r.periode_id != null) {
          let fileUrl = r.doc_link || '';
          if (!fileUrl && r.doc_files) {
            try {
              const parsed = typeof r.doc_files === 'string' ? JSON.parse(r.doc_files) : r.doc_files;
              if (Array.isArray(parsed) && parsed[0]?.url) fileUrl = parsed[0].url;
            } catch (_) {}
          }
          outputs.get(r.id).periods.push({
            id: r.periode_id, periode: r.periode, periode_label: r.periode_label,
            deadline: r.deadline, is_wajib: r.is_wajib, doc_id: r.doc_id,
            doc_judul: r.doc_judul, doc_status: r.doc_status, doc_url: fileUrl,
            catatan: r.catatan, uploaded_by: r.uploaded_by, uploaded_at: r.uploaded_at,
          });
        }
      }

      const outputsBySub = new Map();
      for (const o of outputs.values()) {
        if (!outputsBySub.has(o.subkegiatan_id)) outputsBySub.set(o.subkegiatan_id, []);
        outputsBySub.get(o.subkegiatan_id).push(o);
      }

      const subByKeg = new Map();
      for (const s of subRes.rows) {
        subByKeg.set(s.id, { ...s, outputs: outputsBySub.get(s.id) || [] });
      }

      const tree = progRes.rows.map(p => ({
        ...p,
        kegiatan: kegRes.rows
          .filter(k => k.program_id === p.id)
          .map(k => ({
            ...k,
            subkegiatan: subRes.rows.filter(s => s.kegiatan_id === k.id).map(s => subByKeg.get(s.id)),
          })),
      }));

      return res.json({ ok: true, tahun, tree });
    } catch (err) {
      console.error('[stitch-api] pks/tree error:', err);
      return res.status(500).json({ ok: false, message: 'Gagal memuat Kertas Kerja PKS: ' + err.message });
    }
  });

  // 16. KERTAS KERJA PKS CRUD (Program / Kegiatan / Sub Kegiatan / Output / Periode / Tautan)
  const PKS_LEVELS = {
    program: { table: 'public.pks_program', parentCol: null, label: 'Program' },
    kegiatan: { table: 'public.pks_kegiatan', parentCol: 'program_id', label: 'Kegiatan' },
    subkegiatan: { table: 'public.pks_subkegiatan', parentCol: 'kegiatan_id', label: 'Sub Kegiatan' },
  };

  const NAMA_BULAN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const NAMA_TW = ['', 'I', 'II', 'III', 'IV'];
  const isoDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const addDays = (y, m, d, n) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + n);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  };

  function hitungDeadline(rule, tahun, periode) {
    const nama = String(rule || 'year_end');
    const [jenis, arg] = nama.split(':');
    const n = parseInt(arg, 10);
    if (jenis === 'next_month') {
      let y = tahun;
      let m = periode + 1;
      if (m > 12) { m = 1; y += 1; }
      const dd = arg === 'last'
        ? lastDay(y, m)
        : Math.min(Number.isFinite(n) ? n : 10, lastDay(y, m));
      return isoDate(y, m, dd);
    }
    if (jenis === 'quarter_end' || jenis === 'semiannual_end') {
      const mEnd = jenis === 'quarter_end' ? periode * 3 : periode * 6;
      const dEnd = lastDay(tahun, mEnd);
      const r = addDays(tahun, mEnd, dEnd, Number.isFinite(n) ? n : 10);
      return isoDate(r.y, r.m, r.d);
    }
    if (jenis === 'next_january') return isoDate(tahun + 1, 1, 31);
    return isoDate(tahun, 12, 31);
  }

  function hitungBulanWajib(spec, totalPeriode) {
    const s = String(spec ?? '*').trim();
    if (s === '' || s === '*') {
      return new Set(Array.from({ length: totalPeriode }, (_, i) => i + 1));
    }
    return new Set(
      s.split(',').map((x) => parseInt(x.trim(), 10))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalPeriode)
    );
  }

  function buildPeriodePlan(frekuensi, tahun, targetPerTahun, deadlineRule = null, bulanWajib = '*') {
    const f = String(frekuensi || 'Tahunan').toLowerCase();
    const n = Math.max(1, Math.min(24, parseInt(targetPerTahun, 10) || 1));
    const defaultRule = f === 'bulanan'
      ? 'next_month:10'
      : (f === 'triwulan' || f === 'triwulanan')
        ? 'quarter_end:10'
        : f === 'semesteran'
          ? 'semiannual_end:10'
          : 'year_end';
    const rule = deadlineRule || defaultRule;

    let rows;
    if (f === 'bulanan' && n <= 12) {
      rows = Array.from({ length: n }, (_, i) => ({ periode: i + 1, label: `${NAMA_BULAN[i + 1]} ${tahun}` }));
    } else if ((f === 'triwulan' || f === 'triwulanan') && n <= 4) {
      rows = Array.from({ length: n }, (_, i) => ({ periode: i + 1, label: `Triwulan ${NAMA_TW[i + 1]} ${tahun}` }));
    } else if (f === 'semesteran' && n <= 2) {
      rows = Array.from({ length: n }, (_, i) => ({ periode: i + 1, label: `Semester ${i === 0 ? 'I' : 'II'} ${tahun}` }));
    } else if (f === 'tahunan' && n === 1) {
      rows = [{ periode: 1, label: `Tahun ${tahun}` }];
    } else {
      rows = Array.from({ length: n }, (_, i) => ({ periode: i + 1, label: `Periode ${i + 1} ${tahun}` }));
    }
    const wajibSet = hitungBulanWajib(bulanWajib, rows.length);
    return rows.map((r) => ({
      ...r,
      deadline: hitungDeadline(rule, tahun, r.periode),
      is_wajib: wajibSet.has(r.periode),
    }));
  }

  router.post('/pks/:level', async (req, res) => {
    const cfg = PKS_LEVELS[req.params.level];
    if (!cfg) return res.status(404).json({ ok: false, message: 'Level PKS tidak dikenal.' });
    const b = req.body || {};
    const kode = String(b.kode || '').trim();
    const nama = String(b.nama || '').trim();
    const tahun = parseInt(b.tahun, 10) || new Date().getFullYear();
    const parentId = b.parent_id ? parseInt(b.parent_id, 10) : null;
    if (!kode || !nama) return res.status(400).json({ ok: false, message: 'Kode dan nama wajib diisi.' });
    if (cfg.parentCol && !parentId) return res.status(400).json({ ok: false, message: `Induk ${cfg.label} wajib dipilih.` });

    try {
      if (req.params.level === 'subkegiatan') await ensureSubPicCols();
      await query('INSERT INTO public.pks_tahun (tahun) VALUES ($1) ON CONFLICT (tahun) DO NOTHING', [tahun]);
      const urRes = cfg.parentCol
        ? await query(`SELECT COALESCE(MAX(urutan), 0) + 1 AS next FROM ${cfg.table} WHERE tahun = $1 AND ${cfg.parentCol} = $2`, [tahun, parentId])
        : await query(`SELECT COALESCE(MAX(urutan), 0) + 1 AS next FROM ${cfg.table} WHERE tahun = $1`, [tahun]);
      const urutan = Number(urRes.rows[0]?.next) || 1;
      const cols = ['kode', 'nama', 'urutan', 'tahun'];
      const vals = [kode, nama, urutan, tahun];
      if (cfg.parentCol) { cols.push(cfg.parentCol); vals.push(parentId); }
      if (req.params.level === 'subkegiatan') {
        const rek = parseKodeRekening(b.kode_rekening);
        const stVal = VALID_SUB_STATUS.has(String(b.status_validasi || '').toLowerCase())
          ? String(b.status_validasi).toLowerCase()
          : 'draft';
        cols.push('indikator', 'target', 'pagu', 'realisasi', 'kode_rekening', 'status_validasi', 'catatan_validasi', 'pic_id', 'pic_bidang');
        vals.push(
          b.indikator || null,
          b.target || null,
          b.pagu !== '' && b.pagu != null ? Number(b.pagu) : null,
          b.realisasi !== '' && b.realisasi != null ? Number(b.realisasi) : null,
          rek && rek.length ? rek : null,
          stVal,
          b.catatan_validasi || null,
          String(b.pic_id || '').trim() || null,
          String(b.pic_bidang || '').trim() || null,
        );
      }
      const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await query(`INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${ph}) RETURNING *`, vals);
      return res.json({ ok: true, message: `${cfg.label} berhasil ditambahkan.`, row: rows[0] });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ ok: false, message: `Kode ${kode} sudah dipakai di tahun ${tahun}.` });
      return res.status(500).json({ ok: false, message: `Gagal menambah ${cfg.label}: ${err.message}` });
    }
  });

  router.put('/pks/:level/:id', async (req, res) => {
    const cfg = PKS_LEVELS[req.params.level];
    if (!cfg) return res.status(404).json({ ok: false, message: 'Level PKS tidak dikenal.' });
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const sets = [];
    const params = [];
    const add = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
    if (b.kode !== undefined) {
      if (!String(b.kode).trim()) return res.status(400).json({ ok: false, message: 'Kode wajib diisi.' });
      add('kode', String(b.kode).trim());
    }
    if (b.nama !== undefined) {
      if (!String(b.nama).trim()) return res.status(400).json({ ok: false, message: 'Nama wajib diisi.' });
      add('nama', String(b.nama).trim());
    }
    if (req.params.level === 'subkegiatan') {
      await ensureSubPicCols();
      if (b.indikator !== undefined) add('indikator', b.indikator || null);
      if (b.target !== undefined) add('target', b.target || null);
      if (b.pagu !== undefined) add('pagu', b.pagu === '' || b.pagu === null ? null : Number(b.pagu));
      if (b.realisasi !== undefined) add('realisasi', b.realisasi === '' || b.realisasi === null ? null : Number(b.realisasi));
      if (b.kode_rekening !== undefined) {
        const rek = parseKodeRekening(b.kode_rekening);
        add('kode_rekening', rek && rek.length ? rek : null);
      }
      if (b.status_validasi !== undefined) {
        const stVal = String(b.status_validasi || 'draft').toLowerCase();
        if (!VALID_SUB_STATUS.has(stVal)) return res.status(400).json({ ok: false, message: 'Status validasi tidak valid.' });
        add('status_validasi', stVal);
      }
      if (b.catatan_validasi !== undefined) add('catatan_validasi', String(b.catatan_validasi || '').trim() || null);
      if (b.pic_id !== undefined) add('pic_id', String(b.pic_id || '').trim() || null);
      if (b.pic_bidang !== undefined) add('pic_bidang', String(b.pic_bidang || '').trim() || null);
    }
    if (!sets.length) return res.status(400).json({ ok: false, message: 'Tidak ada data yang diubah.' });
    params.push(id);
    try {
      const { rows } = await query(`UPDATE ${cfg.table} SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length} RETURNING *`, params);
      if (!rows.length) return res.status(404).json({ ok: false, message: `${cfg.label} tidak ditemukan.` });
      let propagated = 0;
      if (req.params.level === 'subkegiatan' && b.apply_pic_to_outputs && String(b.pic_id || '').trim()) {
        const upOut = await query(
          `UPDATE public.kertas_kerja SET pic_id = $1, updated_at = NOW()
           WHERE subkegiatan_id = $2 AND (pic_id IS NULL OR TRIM(pic_id) = '') RETURNING id`,
          [String(b.pic_id).trim(), id],
        );
        propagated = upOut.rows.length;
      }
      const msg = propagated > 0
        ? `${cfg.label} diperbarui & PIC diterapkan ke ${propagated} output.`
        : `${cfg.label} berhasil diperbarui.`;
      return res.json({ ok: true, message: msg, row: rows[0], propagated });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ ok: false, message: `Kode ${b.kode} sudah dipakai di tahun yang sama.` });
      return res.status(500).json({ ok: false, message: `Gagal memperbarui ${cfg.label}: ${err.message}` });
    }
  });

  router.delete('/pks/:level/:id', async (req, res) => {
    const cfg = PKS_LEVELS[req.params.level];
    if (!cfg) return res.status(404).json({ ok: false, message: 'Level PKS tidak dikenal.' });
    try {
      const { rows } = await query(`DELETE FROM ${cfg.table} WHERE id = $1 RETURNING id`, [parseInt(req.params.id, 10)]);
      if (!rows.length) return res.status(404).json({ ok: false, message: `${cfg.label} tidak ditemukan.` });
      return res.json({ ok: true, message: `${cfg.label} berhasil dihapus.` });
    } catch (err) {
      if (err.code === '23503') return res.status(409).json({ ok: false, message: 'Tidak bisa dihapus karena masih ada data di bawahnya. Hapus yang paling bawah lebih dulu.' });
      return res.status(500).json({ ok: false, message: `Gagal menghapus ${cfg.label}: ${err.message}` });
    }
  });

  router.post('/kertas-kerja', async (req, res) => {
    const b = req.body || {};
    const subId = parseInt(b.subkegiatan_id, 10);
    const nama = String(b.nama || '').trim();
    const frekuensi = String(b.frekuensi || 'Tahunan').trim();
    const tahun = parseInt(b.tahun, 10) || new Date().getFullYear();
    const targetPerTahun = Math.max(1, Math.min(24, parseInt(b.target_per_tahun, 10) || (frekuensi === 'Bulanan' ? 12 : (frekuensi === 'Triwulan' || frekuensi === 'Triwulanan') ? 4 : frekuensi === 'Semesteran' ? 2 : 1)));
    const bulanWajib = String(b.bulan_wajib || '*').trim() || '*';
    const deadlineRule = String(b.deadline_rule || '').trim() || (frekuensi === 'Bulanan' ? 'next_month:10' : (frekuensi === 'Triwulan' || frekuensi === 'Triwulanan') ? 'quarter_end:10' : frekuensi === 'Semesteran' ? 'semiannual_end:10' : 'year_end');
    if (!subId || !nama) return res.status(400).json({ ok: false, message: 'Sub kegiatan dan nama output wajib diisi.' });
    try {
      const { rows } = await query(`
        INSERT INTO public.kertas_kerja (subkegiatan_id, nama, indikator, frekuensi, target_per_tahun, bulan_wajib, deadline_rule, pic_id, keterangan, is_active)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)
        RETURNING *
      `, [subId, nama, b.indikator || null, frekuensi, targetPerTahun, bulanWajib, deadlineRule, String(b.pic_id || '').trim() || null, b.keterangan || null]);
      const row = rows[0];
      const plan = buildPeriodePlan(frekuensi, tahun, targetPerTahun, deadlineRule, bulanWajib);
      for (const p of plan) {
        await query(`
          INSERT INTO public.kertas_kerja_periode (kertas_kerja_id, tahun, periode, periode_label, deadline, is_wajib)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (kertas_kerja_id, tahun, periode) DO NOTHING
        `, [row.id, tahun, p.periode, p.label, p.deadline, p.is_wajib]);
      }
      return res.json({ ok: true, message: `Output "${nama}" dan ${plan.length} periode berhasil ditambahkan.`, row });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ ok: false, message: `Output "${nama}" sudah ada di sub kegiatan ini.` });
      return res.status(500).json({ ok: false, message: 'Gagal menambahkan output: ' + err.message });
    }
  });

  router.put('/kertas-kerja/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const nama = String(b.nama || '').trim();
    if (!nama) return res.status(400).json({ ok: false, message: 'Nama output wajib diisi.' });
    const frekuensi = String(b.frekuensi || 'Tahunan').trim();
    const targetPerTahun = Math.max(1, Math.min(24, parseInt(b.target_per_tahun, 10) || 1));
    const bulanWajib = String(b.bulan_wajib || '*').trim() || '*';
    const deadlineRule = String(b.deadline_rule || '').trim() || 'year_end';
    try {
      const { rows } = await query(`
        UPDATE public.kertas_kerja
        SET nama = $1, indikator = $2, frekuensi = $3, target_per_tahun = $4,
            bulan_wajib = $5, deadline_rule = $6, pic_id = $7, keterangan = $8, updated_at = NOW()
        WHERE id = $9 RETURNING *
      `, [nama, b.indikator || null, frekuensi, targetPerTahun, bulanWajib, deadlineRule, String(b.pic_id || '').trim() || null, b.keterangan || null, id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: 'Output tidak ditemukan.' });
      return res.json({ ok: true, message: 'Output berhasil diperbarui.', row: rows[0] });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ ok: false, message: `Output "${nama}" sudah ada di sub kegiatan ini.` });
      return res.status(500).json({ ok: false, message: 'Gagal memperbarui output: ' + err.message });
    }
  });

  router.post('/kertas-kerja/:id/sinkron-wajib', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const tahun = parseInt(req.body?.tahun, 10) || new Date().getFullYear();
    try {
      const kkRes = await query('SELECT * FROM public.kertas_kerja WHERE id = $1', [id]);
      const kk = kkRes.rows[0];
      if (!kk) return res.status(404).json({ ok: false, message: 'Output tidak ditemukan.' });
      const perRes = await query(
        'SELECT id, periode, is_wajib FROM public.kertas_kerja_periode WHERE kertas_kerja_id = $1 AND tahun = $2 AND doc_id IS NULL',
        [id, tahun],
      );
      const total = Math.max(perRes.rows.length, parseInt(kk.target_per_tahun, 10) || 1);
      const wajibSet = hitungBulanWajib(kk.bulan_wajib, total);
      let diubah = 0;
      for (const p of perRes.rows) {
        const nextWajib = wajibSet.has(Number(p.periode));
        if (Boolean(p.is_wajib) !== nextWajib) {
          await query('UPDATE public.kertas_kerja_periode SET is_wajib = $1 WHERE id = $2', [nextWajib, p.id]);
          diubah++;
        }
      }
      return res.json({ ok: true, message: `${diubah} periode disinkronkan untuk tahun ${tahun}.`, diubah });
    } catch (err) {
      return res.status(500).json({ ok: false, message: 'Gagal menyinkronkan periode wajib: ' + err.message });
    }
  });

  router.delete('/kertas-kerja/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
      await query('DELETE FROM public.kertas_kerja_periode WHERE kertas_kerja_id = $1 AND doc_id IS NULL', [id]);
      const { rows } = await query('DELETE FROM public.kertas_kerja WHERE id = $1 RETURNING id', [id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: 'Output tidak ditemukan.' });
      return res.json({ ok: true, message: 'Output berhasil dihapus.' });
    } catch (err) {
      if (err.code === '23503') return res.status(409).json({ ok: false, message: 'Tidak bisa dihapus: masih ada periode yang terhubung ke dokumen bukti dukung.' });
      return res.status(500).json({ ok: false, message: 'Gagal menghapus output: ' + err.message });
    }
  });

  router.post('/kertas-kerja/:id/generate', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const tahun = parseInt(req.body?.tahun, 10) || new Date().getFullYear();
    try {
      const kkRes = await query('SELECT * FROM public.kertas_kerja WHERE id = $1', [id]);
      const kk = kkRes.rows[0];
      if (!kk) return res.status(404).json({ ok: false, message: 'Output tidak ditemukan.' });
      const plan = buildPeriodePlan(kk.frekuensi, tahun, kk.target_per_tahun, kk.deadline_rule, kk.bulan_wajib);
      let dibuat = 0;
      for (const p of plan) {
        const ins = await query(`
          INSERT INTO public.kertas_kerja_periode (kertas_kerja_id, tahun, periode, periode_label, deadline, is_wajib)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (kertas_kerja_id, tahun, periode) DO NOTHING
          RETURNING id
        `, [id, tahun, p.periode, p.label, p.deadline, p.is_wajib]);
        if (ins.rows.length) dibuat++;
      }
      return res.json({ ok: true, message: `${dibuat} periode baru dibuat untuk tahun ${tahun}.`, dibuat });
    } catch (err) {
      return res.status(500).json({ ok: false, message: 'Gagal generate periode: ' + err.message });
    }
  });

  router.patch('/kertas-kerja/periode/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const sets = [];
    const params = [];
    const add = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
    if (b.deadline !== undefined) add('deadline', b.deadline || null);
    if (b.is_wajib !== undefined) add('is_wajib', Boolean(b.is_wajib));
    if (b.catatan !== undefined) add('catatan', b.catatan || null);
    if (Object.prototype.hasOwnProperty.call(b, 'doc_id')) {
      const docId = b.doc_id === null || b.doc_id === '' ? null : parseInt(b.doc_id, 10);
      add('doc_id', docId);
      if (docId === null) { add('uploaded_by', null); add('uploaded_at', null); }
    }
    if (!sets.length) return res.status(400).json({ ok: false, message: 'Tidak ada perubahan.' });
    params.push(id);
    try {
      const { rows } = await query(`
        UPDATE public.kertas_kerja_periode SET ${sets.join(', ')}
        WHERE id = $${params.length}
        RETURNING id, kertas_kerja_id, tahun, periode, periode_label, TO_CHAR(deadline, 'YYYY-MM-DD') AS deadline, is_wajib, doc_id, catatan
      `, params);
      if (!rows.length) return res.status(404).json({ ok: false, message: 'Periode tidak ditemukan.' });
      return res.json({ ok: true, message: 'Periode berhasil diperbarui.', row: rows[0] });
    } catch (err) {
      return res.status(500).json({ ok: false, message: 'Gagal memperbarui periode: ' + err.message });
    }
  });

  router.post('/kertas-kerja/periode/:id/tautan', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const docId = parseInt(req.body?.doc_id, 10);
    const uploadedBy = String(req.body?.uploaded_by || '').trim() || null;
    if (!id || !docId) return res.status(400).json({ ok: false, message: 'ID periode dan dokumen wajib valid.' });
    try {
      const cur = (await query('SELECT id, doc_id FROM public.kertas_kerja_periode WHERE id = $1', [id])).rows[0];
      if (!cur) return res.status(404).json({ ok: false, message: 'Periode tidak ditemukan.' });
      if (cur.doc_id != null && Number(cur.doc_id) !== docId) {
        return res.status(409).json({ ok: false, message: 'Periode sudah terhubung ke dokumen lain. Lepas tautan dulu sebelum mengganti.' });
      }
      const used = (await query('SELECT id FROM public.kertas_kerja_periode WHERE doc_id = $1 AND id <> $2', [docId, id])).rows[0];
      if (used) return res.status(409).json({ ok: false, message: 'Dokumen ini sudah dipakai sebagai bukti dukung periode lain.' });
      const doc = (await query('SELECT id, judul FROM public.bapperida_dokumen WHERE id = $1', [docId])).rows[0];
      if (!doc) return res.status(404).json({ ok: false, message: 'Dokumen tidak ditemukan di arsip.' });
      const { rows } = await query(`
        UPDATE public.kertas_kerja_periode
        SET doc_id = $1, uploaded_by = $2, uploaded_at = NOW()
        WHERE id = $3
        RETURNING id, doc_id
      `, [docId, uploadedBy, id]);
      return res.json({ ok: true, message: `Dokumen "${doc.judul}" berhasil dihubungkan.`, row: rows[0], doc });
    } catch (err) {
      return res.status(500).json({ ok: false, message: 'Gagal menghubungkan dokumen: ' + err.message });
    }
  });

  router.get('/kertas-kerja/dokumen-kandidat', async (req, res) => {
    const q = String(req.query.q || '').trim();
    try {
      const params = [];
      let where = `WHERE d.id NOT IN (SELECT doc_id FROM public.kertas_kerja_periode WHERE doc_id IS NOT NULL)`;
      if (q) {
        params.push(`%${q}%`);
        where += ` AND (d.judul ILIKE $1 OR COALESCE(d.kategori, '') ILIKE $1 OR COALESCE(d.bidang, '') ILIKE $1)`;
      }
      const { rows } = await query(`
        SELECT d.id, d.judul, d.kategori, d.bidang, d.tahun, TO_CHAR(d.tanggal, 'YYYY-MM-DD') AS tanggal, d.url
        FROM public.bapperida_dokumen d
        ${where}
        ORDER BY d.id DESC
        LIMIT 80
      `, params);
      return res.json({ ok: true, data: rows });
    } catch (err) {
      return res.status(500).json({ ok: false, message: 'Gagal mencari dokumen kandidat: ' + err.message });
    }
  });
}
