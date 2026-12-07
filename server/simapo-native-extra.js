import express from 'express';
import { SIMAPO_ROLES } from './auth.js';
import { buatKodeAset } from './kode-aset.js';

const S = v => v == null ? '' : String(v).trim();
const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const instOf = (req, requested) => req.user?.role === 'SUPERADMIN' && requested ? S(requested) : S(req.user?.instansi_id);
const id = v => S(v);
const json = (res, data) => res.json({ ok: true, data });

export function createSimapoNativeExtraRouter({ query, withTransaction }) {
  const r = express.Router();

  // Peminjaman
  r.post('/pinjam', async (req,res) => {
    const b=req.body||{}, inst=instOf(req,b.instansi_id), nip=S(req.user?.nip);
    if(!nip || !id(b.unitasetid) || !S(b.tujuanpeminjaman)) return res.status(400).json({ok:false,message:'unitasetid, tujuanpeminjaman wajib diisi.'});
    try {
      const {rows}=await query(`INSERT INTO "SIMAPO".peminjaman
        (id,nomorpeminjaman,userid,unitasetid,tujuanpeminjaman,tanggalmulai,tanggalselesai,status,createdat,updatedat,instansi_id)
        VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,'MENUNGGU',NOW(),NOW(),$7) RETURNING id,status`,
        [S(b.nomorpeminjaman)||`PJM-${Date.now()}`,nip,id(b.unitasetid),S(b.tujuanpeminjaman),S(b.tanggalmulai)||null,S(b.tanggalselesai)||null,inst]);
      return res.json({ok:true,...rows[0]});
    } catch{ return res.status(500).json({ok:false,message:'Gagal menyimpan peminjaman.'}); }
  });
  r.get('/pinjam-list', async(req,res)=>{
    // Pegawai biasa hanya boleh melihat riwayatnya sendiri; nip via query hanya
    // berlaku untuk role admin (SIMAPO_ROLES: media / BENDAHARA BARANG).
    const nip = SIMAPO_ROLES.has(req.user?.role) ? (S(req.query.nip) || S(req.user?.nip)) : S(req.user?.nip); if(!nip)return res.status(400).json({ok:false,message:'nip tidak tersedia.'});
    try { const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM (
      SELECT p.id,b.nama nama_barang,COALESCE(b.kodebarang,ua.nomorinventaris) kodebarang,p.tujuanpeminjaman,
      TO_CHAR(p.tanggalmulai,'YYYY-MM-DD') tanggalmulai,TO_CHAR(p.tanggalselesai,'YYYY-MM-DD') tanggalselesai,p.status,TO_CHAR(p.createdat,'YYYY-MM-DD') createdat
      FROM "SIMAPO".peminjaman p LEFT JOIN "SIMAPO".unit_aset ua ON ua.id=p.unitasetid LEFT JOIN "SIMAPO".barang b ON b.id=ua.barangid
      WHERE p.userid=$1 AND p.instansi_id=$2 ORDER BY p.createdat DESC LIMIT 30) t`,[nip,instOf(req)]); return json(res,rows[0]?.items||[]); }
    catch{return res.status(500).json({ok:false,message:'Gagal memuat riwayat peminjaman.'});}
  });
  r.get('/admin-pinjam-list', async(req,res)=>{
    try { const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM (
      SELECT p.id,p.userid,COALESCE(u."username",p.userid) nama_peminjam,b.nama nama_barang,COALESCE(b.kodebarang,ua.nomorinventaris) kodebarang,p.tujuanpeminjaman,
      TO_CHAR(p.tanggalmulai,'YYYY-MM-DD') tanggalmulai,TO_CHAR(p.tanggalselesai,'YYYY-MM-DD') tanggalselesai,p.status,TO_CHAR(p.createdat,'YYYY-MM-DD') createdat
      FROM "SIMAPO".peminjaman p LEFT JOIN "SIMAPO".unit_aset ua ON ua.id=p.unitasetid LEFT JOIN "SIMAPO".barang b ON b.id=ua.barangid LEFT JOIN public.user_list u ON u."NIP"=p.userid
      WHERE p.instansi_id=$1 ORDER BY CASE p.status WHEN 'MENUNGGU' THEN 0 WHEN 'DIPINJAM' THEN 1 ELSE 2 END,p.createdat DESC LIMIT 100) t`,[instOf(req)]); return json(res,rows[0]?.items||[]); }
    catch{return res.status(500).json({ok:false,message:'Gagal memuat pengajuan peminjaman.'});}
  });
  r.post('/admin-pinjam-action', async(req,res)=>{
    const b=req.body||{}, pid=id(b.id), status=S(b.status), inst=instOf(req,b.instansi_id);
    if(!pid||!status)return res.status(400).json({ok:false,message:'id dan status wajib diisi.'});
    try { const rows=await withTransaction(async c=>{
      const locked=await c.query(`SELECT id,unitasetid,status FROM "SIMAPO".peminjaman WHERE id=$1 AND instansi_id=$2 FOR UPDATE`,[pid,inst]);
      if(!locked.rows.length) throw Object.assign(new Error('not found'),{statusCode:404});
      const o=locked.rows[0];
      const bid=await c.query(`SELECT COALESCE(b.id,b2.id) barang_id FROM "SIMAPO".peminjaman p LEFT JOIN "SIMAPO".barang b ON b.id=p.unitasetid LEFT JOIN "SIMAPO".unit_aset ua ON ua.id=p.unitasetid LEFT JOIN "SIMAPO".barang b2 ON b2.id=ua.barangid WHERE p.id=$1`,[pid]);
      o.barang_id=bid.rows[0]?.barang_id||null;
      const up=await c.query(`UPDATE "SIMAPO".peminjaman SET status=$1,updatedat=NOW() WHERE id=$2 RETURNING id,status,unitasetid`,[status,pid]);
      if(o.barang_id){let delta=0;if(o.status==='MENUNGGU'&&['DIPINJAM','SELESAI'].includes(status))delta=-1;if(['DIPINJAM','MENUNGGU'].includes(o.status)&&['DIKEMBALIKAN','KEMBALI'].includes(status))delta=1;if(delta)await c.query(`UPDATE "SIMAPO".barang SET stok_saat_ini=GREATEST(0,COALESCE(stok_saat_ini,0)+$1),updatedat=NOW() WHERE id=$2 AND instansi_id=$3`,[delta,o.barang_id,inst]);}
      await c.query(`UPDATE "SIMAPO".unit_aset SET statuspinjam=CASE WHEN $1 IN ('DIPINJAM','SELESAI') THEN true WHEN $1 IN ('DIKEMBALIKAN','KEMBALI') THEN false ELSE statuspinjam END,updatedat=NOW() WHERE id=$2`,[status,o.unitasetid]);
      return up.rows;
    }); return res.json({ok:true,...rows[0]}); }
    catch (e) {console.error('[SIMAPO] admin-pinjam-action error:',e);return res.status(e.statusCode||500).json({ok:false,message:e.statusCode===404?'Peminjaman tidak ditemukan.':'Gagal memperbarui peminjaman.'});}
  });

  // Tiket kerusakan
  r.post('/tiket', async(req,res)=>{const b=req.body||{},inst=instOf(req,b.instansi_id);if(!S(b.judul)||!S(b.deskripsi))return res.status(400).json({ok:false,message:'Judul dan deskripsi wajib diisi.'});try{const {rows}=await query(`INSERT INTO "SIMAPO".tiket_kerusakan(id,nomortiket,userid,judul,deskripsi,lokasi,status,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,'MENUNGGU_PENGECEKAN',NOW(),NOW(),$6) RETURNING id,status`,[`TKT-${Date.now()}`,S(req.user?.nip),S(b.judul),S(b.deskripsi),S(b.lokasi),inst]);return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal membuat tiket.'});}});
  r.get('/admin-tiket-list',async(req,res)=>{try{const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM(SELECT t.id,t.nomortiket,t.judul,t.deskripsi,t.lokasi,t.status,t.userid,COALESCE(u."username",t.userid) nama_pelapor,TO_CHAR(t.createdat,'YYYY-MM-DD') createdat FROM "SIMAPO".tiket_kerusakan t LEFT JOIN public.user_list u ON u."NIP"=t.userid WHERE t.instansi_id=$1 ORDER BY CASE t.status WHEN 'MENUNGGU_PENGECEKAN' THEN 0 ELSE 1 END,t.createdat DESC LIMIT 100)t`,[instOf(req)]);return json(res,rows[0]?.items||[]);}catch{return res.status(500).json({ok:false,message:'Gagal memuat tiket.'});}});
  r.post('/admin-tiket-action',async(req,res)=>{const b=req.body||{};try{const {rows}=await query(`UPDATE "SIMAPO".tiket_kerusakan SET status=$1,updatedat=NOW() WHERE id=$2 AND instansi_id=$3 RETURNING id,status`,[S(b.status),id(b.id),instOf(req,b.instansi_id)]);if(!rows.length)return res.status(404).json({ok:false,message:'Tiket tidak ditemukan.'});return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal memperbarui tiket.'});}});

  // QR/unit aset
  r.get('/unit-by-qr',async(req,res)=>{const q=S(req.query.q);if(!q)return res.status(400).json({ok:false,message:'q wajib diisi.'});try{const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM(SELECT ua.id,b.nama nama_barang,b.kodebarang,ua.nomorinventaris,ua.kondisi,ua.statuspinjam,b.foto foto_barang,(SELECT json_build_object('id',p.id,'nama',COALESCE(u."username",p.userid),'userid',p.userid) FROM "SIMAPO".peminjaman p LEFT JOIN public.user_list u ON u."NIP"=p.userid WHERE p.unitasetid=ua.id AND p.status='DIPINJAM' ORDER BY p.createdat DESC LIMIT 1)peminjaman_aktif FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid WHERE b.instansi_id=$1 AND(ua.qrcode=$2 OR ua.qrcode LIKE '%'||$2 OR ua.id=REPLACE($2,'SIMAPO-','') OR ua.barangid=REPLACE($2,'SIMAPO-','') OR ua.nomorinventaris=REPLACE($2,'SIMAPO-','')) ORDER BY ua.nomorinventaris)t`,[instOf(req),q]);return json(res,rows[0]?.items||[]);}catch{return res.status(500).json({ok:false,message:'Gagal mencari QR aset.'});}});
  r.get('/unit-list',async(req,res)=>{try{const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM(SELECT ua.id,ua.nomorinventaris,ua.qrcode,ua.kondisi,ua.statuspinjam,ua.tahunperolehan,ua.pegawai_id,ua.kode_aset,COALESCE(u2."username",'') nama_pemegang,ua.ruangan_id,COALESCE(r.nama,'') nama_ruangan,(SELECT COALESCE(u."username",p.userid) FROM "SIMAPO".peminjaman p LEFT JOIN public.user_list u ON u."NIP"=p.userid WHERE p.unitasetid=ua.id AND p.status='DIPINJAM' ORDER BY p.createdat DESC LIMIT 1) nama_peminjam_saat_ini FROM "SIMAPO".unit_aset ua LEFT JOIN public.user_list u2 ON u2.id::text=ua.pegawai_id LEFT JOIN "SIMAPO".ruangan r ON r.id=ua.ruangan_id WHERE ua.barangid=$1 AND EXISTS(SELECT 1 FROM "SIMAPO".barang bx WHERE bx.id=ua.barangid AND bx.instansi_id=$2) ORDER BY ua.nomorinventaris)t`,[id(req.query.barangid),instOf(req)]);return json(res,rows[0]?.items||[]);}catch{return res.status(500).json({ok:false,message:'Gagal memuat unit aset.'});}});
  // ponytail: flat unit list — tiap unit_aset jadi baris sendiri, tanpa grup per barang.
  r.get('/unit-list-all',async(req,res)=>{try{const {rows}=await query(`SELECT COALESCE(json_agg(t.*),'[]'::json) items FROM(SELECT ua.id,ua.nomorinventaris,ua.qrcode,ua.kondisi,ua.statuspinjam,ua.tahunperolehan,ua.barangid,ua.kode_aset,b.nama nama_barang,b.kodebarang,b.satuan,COALESCE(ua.nilaiperolehan,b.hargasatuan) hargasatuan,b.jenisbarang,COALESCE(k.nama,'') kategori,ua.pegawai_id,COALESCE(u2."username",'') nama_pemegang,(SELECT COALESCE(u."username",p.userid) FROM "SIMAPO".peminjaman p LEFT JOIN public.user_list u ON u."NIP"=p.userid WHERE p.unitasetid=ua.id AND p.status='DIPINJAM' ORDER BY p.createdat DESC LIMIT 1) nama_peminjam_saat_ini FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid LEFT JOIN "SIMAPO".kategori_barang k ON k.id=b.kategoriid LEFT JOIN public.user_list u2 ON u2.id::text=ua.pegawai_id WHERE b.instansi_id=$1 AND b.isactive=true ORDER BY b.nama,ua.nomorinventaris)t`,[instOf(req)]);return json(res,rows[0]?.items||[]);}catch{return res.status(500).json({ok:false,message:'Gagal memuat unit aset.'});}});
  r.post('/qr-update',async(req,res)=>{try{const {rows}=await query(`UPDATE "SIMAPO".unit_aset SET qrcode=$1,updatedat=NOW() WHERE id=$2 AND EXISTS(SELECT 1 FROM "SIMAPO".barang bx WHERE bx.id="SIMAPO".unit_aset.barangid AND bx.instansi_id=$3) RETURNING id,qrcode`,[S(req.body?.qrcode),id(req.body?.unitasetid||req.body?.id),instOf(req,req.body?.instansi_id)]);if(!rows.length)return res.status(404).json({ok:false,message:'Unit aset tidak ditemukan.'});return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan QR.'});}});
  r.post('/qr-pinjam', async (req,res)=>{
    const b=req.body||{}, inst=instOf(req,b.instansi_id), nip=S(req.user?.nip);
    if(!nip||!id(b.unitasetid)||!S(b.tanggalmulai)||!S(b.tanggalselesai)) return res.status(400).json({ok:false,message:'Data peminjaman tidak lengkap.'});
    try { const {rows}=await query(`INSERT INTO "SIMAPO".peminjaman(id,nomorpeminjaman,userid,unitasetid,tujuanpeminjaman,tanggalmulai,tanggalselesai,status,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,'DIPINJAM',NOW(),NOW(),$7) RETURNING id,status`,[S(b.nomorpeminjaman)||`PJM-${Date.now()}`,nip,id(b.unitasetid),S(b.tujuanpeminjaman)||'Peminjaman',S(b.tanggalmulai),S(b.tanggalselesai),inst]); await query(`UPDATE "SIMAPO".unit_aset SET statuspinjam=true,updatedat=NOW() WHERE id=$1`,[id(b.unitasetid)]); return res.json({ok:true,...rows[0]}); } catch{return res.status(500).json({ok:false,message:'Gagal mengajukan peminjaman QR.'});}
  });

  // Opname: menerima {items:[{unitasetid/kode,id,kondisi,...}]}; update unit secara atomik.
  r.post('/opname-save',async(req,res)=>{const items=Array.isArray(req.body?.items)?req.body.items:[];if(!items.length)return res.status(400).json({ok:false,message:'items kosong.'});try{const out=await withTransaction(async c=>{let n=0;for(const x of items){const uid=id(x.unitasetid||x.id);if(!uid)continue;const vals=[x.kondisi,x.statuspinjam,x.pegawai_id,x.ruangan_id,x.no_polisi,x.no_rangka,x.no_mesin,x.roda,x.merk_type,x.model_jenis,x.warna,x.tahun_pembuatan,uid,instOf(req,req.body?.instansi_id)];const q=`UPDATE "SIMAPO".unit_aset SET kondisi=COALESCE(NULLIF($1,''),kondisi),statuspinjam=COALESCE($2::boolean,statuspinjam),pegawai_id=COALESCE(NULLIF($3,''),pegawai_id),ruangan_id=COALESCE(NULLIF($4,'')::uuid,ruangan_id),no_polisi=COALESCE(NULLIF($5,''),no_polisi),no_rangka=COALESCE(NULLIF($6,''),no_rangka),no_mesin=COALESCE(NULLIF($7,''),no_mesin),roda=COALESCE(NULLIF($8,''),roda),merk_type=COALESCE(NULLIF($9,''),merk_type),model_jenis=COALESCE(NULLIF($10,''),model_jenis),warna=COALESCE(NULLIF($11,''),warna),tahun_pembuatan=COALESCE(NULLIF($12,''),tahun_pembuatan),updatedat=NOW() WHERE id=$13 AND EXISTS(SELECT 1 FROM "SIMAPO".barang bx WHERE bx.id="SIMAPO".unit_aset.barangid AND bx.instansi_id=$14)`;const z=await c.query(q,vals);n+=z.rowCount;}return n;});return res.json({ok:true,updated:out});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan stock opname.'});}});

  // Standar harga (supports ?q=...&limit=... fast search across Master Barang + public.standar_harga SSH/SBU)
  r.get('/standar-harga-list',async(req,res)=>{
    const q=S(req.query.q);
    if(q){
      const lim=Math.min(50,Math.max(5,parseInt(req.query.limit,10)||25));
      const inst=instOf(req,req.query.instansi_id);
      const like=`%${q}%`;
      try{
        const [bRes,sRes]=await Promise.all([
          query(`SELECT id::text AS barang_id, nama, COALESCE(spesifikasi,'') AS spesifikasi, COALESCE(kodebarang,'') AS kode_barang, COALESCE(satuan,'Unit') AS satuan, COALESCE(hargasatuan,0) AS harga, COALESCE(koderekening,'') AS kode_rekening, COALESCE(stok_saat_ini,0) AS stok, 'MASTER' AS source, COALESCE(jenisbarang,'Habis Pakai') AS sheet_name FROM "SIMAPO".barang WHERE instansi_id=$1 AND isactive=true AND (nama ILIKE $2 OR COALESCE(spesifikasi,'') ILIKE $2 OR COALESCE(kodebarang,'') ILIKE $2) ORDER BY CASE WHEN LOWER(nama) LIKE LOWER($3) THEN 0 ELSE 1 END, nama LIMIT $4`,[inst,like,`${q}%`,Math.min(10,lim)]),
          query(`SELECT id::text AS id, '' AS barang_id, uraian_barang AS nama, COALESCE(spesifikasi,'') AS spesifikasi, COALESCE(kode_barang,'') AS kode_barang, COALESCE(satuan,'Unit') AS satuan, COALESCE(harga_satuan,0) AS harga, COALESCE(kode_rekening,'') AS kode_rekening, NULL::int AS stok, COALESCE(jenis,'SSH') AS source, COALESCE(jenis,'SSH') AS sheet_name, tahun FROM public.standar_harga WHERE uraian_barang ILIKE $1 OR COALESCE(spesifikasi,'') ILIKE $1 OR COALESCE(kode_barang,'') ILIKE $1 OR COALESCE(kode_rekening,'') ILIKE $1 ORDER BY CASE WHEN LOWER(uraian_barang) LIKE LOWER($2) THEN 0 ELSE 1 END, tahun DESC, uraian_barang LIMIT $3`,[like,`${q}%`,lim]),
        ]);
        const merged=[...(bRes.rows||[]),...(sRes.rows||[])].slice(0,lim);
        return json(res,merged);
      }catch{return res.status(500).json({ok:false,message:'Gagal mencari standar harga.'});}
    }
    try{const {rows}=await query(`SELECT COALESCE(json_agg(row_to_json(t)),'[]'::json) data FROM(SELECT id,nama_barang nama,satuan,harga_satuan harga,sheet_name FROM "SIMAPO".standar_harga ORDER BY nama_barang)t`);return json(res,rows[0]?.data||[]);}catch{return res.status(500).json({ok:false,message:'Gagal memuat standar harga.'});}
  });
  r.post('/standar-harga-save',async(req,res)=>{const rows=Array.isArray(req.body?.rows)?req.body.rows:[];if(!rows.length)return res.status(400).json({ok:false,message:'rows kosong.'});try{let count=0;for(const x of rows){const z=await query(`INSERT INTO "SIMAPO".standar_harga(nama_barang,satuan,harga_satuan,sheet_name) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[S(x.nama),S(x.satuan),N(x.harga),S(x.sheet)]);count+=z.rowCount;}return res.json({ok:true,inserted:count});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan standar harga.'});}});

  // Program/Kegiatan/Subkegiatan (supports ?tahun=YYYY querying public.pks_* for active fiscal year)
  const levels={
    program:{list:`SELECT id,kode,nama FROM "SIMAPO".program ORDER BY kode`,save:`INSERT INTO "SIMAPO".program(kode,nama) VALUES($1,$2) ON CONFLICT(kode) DO UPDATE SET nama=EXCLUDED.nama,updated_at=NOW() RETURNING id`,del:`DELETE FROM "SIMAPO".program WHERE id=$1::uuid RETURNING id`},
    kegiatan:{list:`SELECT k.id,k.kode,k.nama,k.program_id,p.kode program_kode FROM "SIMAPO".kegiatan k JOIN "SIMAPO".program p ON p.id=k.program_id WHERE($1::uuid IS NULL OR k.program_id=$1::uuid) ORDER BY k.kode`,save:`INSERT INTO "SIMAPO".kegiatan(program_id,kode,nama) VALUES($1::uuid,$2,$3) ON CONFLICT(kode) DO UPDATE SET nama=EXCLUDED.nama,program_id=EXCLUDED.program_id,updated_at=NOW() RETURNING id`,del:`DELETE FROM "SIMAPO".kegiatan WHERE id=$1::uuid RETURNING id`},
    subkegiatan:{list:`SELECT s.id,s.kode,s.nama,s.kegiatan_id,k.kode kegiatan_kode,k.nama kegiatan_nama,p.id program_id,p.kode program_kode,p.nama program_nama FROM "SIMAPO".subkegiatan s JOIN "SIMAPO".kegiatan k ON k.id=s.kegiatan_id JOIN "SIMAPO".program p ON p.id=k.program_id WHERE($1::uuid IS NULL OR s.kegiatan_id=$1::uuid) ORDER BY s.kode`,save:`INSERT INTO "SIMAPO".subkegiatan(kegiatan_id,kode,nama) VALUES($1::uuid,$2,$3) ON CONFLICT(kode) DO UPDATE SET nama=EXCLUDED.nama,kegiatan_id=EXCLUDED.kegiatan_id,updated_at=NOW() RETURNING id`,del:`DELETE FROM "SIMAPO".subkegiatan WHERE id=$1::uuid RETURNING id`}
  };
  r.get('/pks-list',async(req,res)=>{
    const typ=S(req.query.type||'program');
    const c=levels[typ];
    if(!c)return res.status(400).json({ok:false,message:'type PKS tidak valid.'});
    const tahun=parseInt(req.query.tahun,10);
    if(tahun>=2020&&tahun<=2100){
      try{
        if(typ==='program'){
          const {rows}=await query(`SELECT id::text AS id, kode, nama, tahun FROM public.pks_program WHERE tahun=$1 AND is_active IS NOT FALSE ORDER BY urutan NULLS LAST, kode`,[tahun]);
          return json(res,rows);
        }
        if(typ==='kegiatan'){
          const pid=parseInt(req.query.program_id,10)||null;
          const {rows}=await query(`SELECT k.id::text AS id, k.kode, k.nama, k.program_id::text AS program_id, p.kode AS program_kode, p.nama AS program_nama, k.tahun FROM public.pks_kegiatan k JOIN public.pks_program p ON p.id=k.program_id WHERE k.tahun=$1 AND k.is_active IS NOT FALSE AND ($2::int IS NULL OR k.program_id=$2::int) ORDER BY k.urutan NULLS LAST, k.kode`,[tahun,pid]);
          return json(res,rows);
        }
        const kid=parseInt(req.query.kegiatan_id,10)||null;
        const {rows}=await query(`SELECT s.id::text AS id, s.kode, s.nama, s.kegiatan_id::text AS kegiatan_id, k.kode AS kegiatan_kode, k.nama AS kegiatan_nama, p.id::text AS program_id, p.kode AS program_kode, p.nama AS program_nama, s.tahun, COALESCE(s.pagu,0) AS pagu, COALESCE(s.kode_rekening,ARRAY[]::text[]) AS kode_rekening FROM public.pks_subkegiatan s JOIN public.pks_kegiatan k ON k.id=s.kegiatan_id JOIN public.pks_program p ON p.id=k.program_id WHERE s.tahun=$1 AND s.is_active IS NOT FALSE AND ($2::int IS NULL OR s.kegiatan_id=$2::int) ORDER BY s.urutan NULLS LAST, s.kode`,[tahun,kid]);
        return json(res,rows);
      }catch{return res.status(500).json({ok:false,message:'Gagal memuat PKS tahun berjalan.'});}
    }
    try{const dep=typ==='kegiatan'?S(req.query.program_id)||null:typ==='subkegiatan'?S(req.query.kegiatan_id)||null:null;const {rows}=await query(c.list,[dep]);return json(res,rows);}catch{return res.status(500).json({ok:false,message:'Gagal memuat PKS.'});}
  });
  r.post('/pks-save',async(req,res)=>{const b=req.body||{},typ=S(b.type||b.level||'program'),c=levels[typ];if(!c)return res.status(400).json({ok:false,message:'type PKS tidak valid.'});try{let p=typ==='program'?[S(b.kode),S(b.nama)]:typ==='kegiatan'?[S(b.program_id),S(b.kode),S(b.nama)]:[S(b.kegiatan_id),S(b.kode),S(b.nama)];const {rows}=await query(c.save,p);return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan PKS.'});}});
  r.all('/pks-delete',async(req,res)=>{const typ=S(req.body?.type||req.body?.level||'program'),c=levels[typ];if(!c)return res.status(400).json({ok:false,message:'type PKS tidak valid.'});try{const {rows}=await query(c.del,[id(req.body?.id)]);if(!rows.length)return res.status(404).json({ok:false,message:'Data tidak ditemukan.'});return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menghapus PKS.'});}});

  // BAST
  r.post('/bast-init',async(_req,res)=>{try{const sql=`CREATE TABLE IF NOT EXISTS "SIMAPO".ruangan(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),kode TEXT NOT NULL DEFAULT '',nama TEXT NOT NULL,keterangan TEXT,instansi_id TEXT NOT NULL DEFAULT 'bapperida',createdat TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(kode,instansi_id)); ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS pegawai_id TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS ruangan_id UUID; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS no_polisi TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS no_rangka TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS no_mesin TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS roda TEXT DEFAULT '2'; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS merk_type TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS model_jenis TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS warna TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS tahun_pembuatan TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS updatedat TIMESTAMPTZ NOT NULL DEFAULT NOW(); ALTER TABLE "SIMAPO".ruangan ADD COLUMN IF NOT EXISTS penanggung_id TEXT; ALTER TABLE "SIMAPO".ruangan ADD COLUMN IF NOT EXISTS penanggung_nama TEXT; ALTER TABLE "SIMAPO".ruangan ADD COLUMN IF NOT EXISTS penanggung_nip TEXT; ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS kode_aset TEXT;`;await query(sql);return res.json({ok:true,data:{initialized:true}});}catch{return res.status(500).json({ok:false,message:'Gagal inisialisasi BAST.'});}});
  r.get('/bast-list',async(req,res)=>{try{const inst=instOf(req,req.query.instansi_id);const empQ=`SELECT COALESCE(json_agg(t ORDER BY t.nama),'[]'::json) data FROM(SELECT u.id::text id,COALESCE(u."NIP",'') nip,u.username nama,COALESCE(u."Jabatan"::text,'') jabatan,COALESCE(u.instansi_id::text,'') instansi_id FROM public.user_list u WHERE u."NIP" IS NOT NULL AND($1='SUPERADMIN' OR u.instansi_id=$2))t`;const [p,u,rn]=await Promise.all([query(empQ,[req.user?.role,inst]),query(`SELECT COALESCE(json_agg(t ORDER BY t.nomorinventaris),'[]'::json) data FROM(SELECT ua.id,ua.nomorinventaris,ua.kondisi,ua.statuspinjam,ua.qrcode,ua.pegawai_id,ua.ruangan_id,COALESCE(ua.no_polisi,'') no_polisi,COALESCE(ua.no_rangka,'') no_rangka,COALESCE(ua.no_mesin,'') no_mesin,COALESCE(ua.roda,'') roda,COALESCE(ua.merk_type,'') merk_type,COALESCE(ua.model_jenis,'') model_jenis,COALESCE(ua.warna,'') warna,COALESCE(ua.tahun_pembuatan,'') tahun_pembuatan,ua.tahunperolehan,COALESCE(ua.no_register,'') no_register,COALESCE(ua.kode_aset,'') kode_aset,COALESCE(ua.bahan,'') bahan,COALESCE(ua.ukuran,'') ukuran,COALESCE(ua.keterangan,'') keterangan,b.nama nama_barang,b.kodebarang,COALESCE(ua.nilaiperolehan,b.hargasatuan) nilaiperolehan FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid WHERE b.instansi_id=$1)t`,[inst]),query(`SELECT COALESCE(json_agg(r.* ORDER BY r.nama),'[]'::json) data FROM "SIMAPO".ruangan r WHERE r.instansi_id=$1`,[inst])]);const aset=u.rows[0]?.data||[];const empList=p.rows[0]?.data||[];return res.json({ok:true,data:{pegawai:empList,aset,unit_aset:aset,ruangan:rn.rows[0]?.data||[],penandatangan:empList}});}catch{return res.status(500).json({ok:false,message:'Gagal memuat data BAST.'});}});
  r.post('/bast-assign',async(req,res)=>{const b=req.body||{};try{const {rows}=await query(`UPDATE "SIMAPO".unit_aset SET pegawai_id=COALESCE(NULLIF($1,''),NULL),ruangan_id=COALESCE(NULLIF($2,'')::uuid,NULL),no_polisi=COALESCE(NULLIF($3,''),no_polisi),no_rangka=COALESCE(NULLIF($4,''),no_rangka),no_mesin=COALESCE(NULLIF($5,''),no_mesin),roda=COALESCE(NULLIF($6,''),roda),merk_type=COALESCE(NULLIF($7,''),merk_type),model_jenis=COALESCE(NULLIF($8,''),model_jenis),warna=COALESCE(NULLIF($9,''),warna), tahun_pembuatan=COALESCE(NULLIF($10,''),tahun_pembuatan),tahunperolehan=COALESCE(NULLIF($13,'')::int,tahunperolehan),nomorinventaris=COALESCE(NULLIF($14,''),nomorinventaris),kondisi=COALESCE(NULLIF($15,''),kondisi),nilaiperolehan=COALESCE(NULLIF($16,'')::numeric,nilaiperolehan),no_register=COALESCE(NULLIF($17,''),no_register),bahan=COALESCE(NULLIF($18,''),bahan),ukuran=COALESCE(NULLIF($19,''),ukuran),keterangan=COALESCE(NULLIF($20,''),keterangan),updatedat=NOW() WHERE id=$11 AND EXISTS(SELECT 1 FROM "SIMAPO".barang b WHERE b.id="SIMAPO".unit_aset.barangid AND b.instansi_id=$12) RETURNING id`,[S(b.pegawai_id),S(b.ruangan_id),S(b.no_polisi),S(b.no_rangka),S(b.no_mesin),S(b.roda),S(b.merk_type),S(b.model_jenis),S(b.warna),S(b.tahun_pembuatan),id(b.aset_id||b.unitasetid||b.id),instOf(req,b.instansi_id),S(b.tahunperolehan),S(b.nomorinventaris),S(b.kondisi),S(b.nilaiperolehan),S(b.no_register),S(b.bahan),S(b.ukuran),S(b.keterangan)]);if(!rows.length)return res.status(404).json({ok:false,message:'Aset tidak ditemukan.'});return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menetapkan aset.'});}});
  r.post('/bast-ruangan',async(req,res)=>{const b=req.body||{};try{
    // mode ubah: kirim id → perbarui penanggung jawab (PJ) ruangan untuk KIR
    if(b.id){const {rows}=await query(`UPDATE "SIMAPO".ruangan SET penanggung_id=$2,penanggung_nama=$3,penanggung_nip=$4,kode=COALESCE(NULLIF($5,''),kode),nama=COALESCE(NULLIF($6,''),nama),keterangan=COALESCE(NULLIF($7,''),keterangan) WHERE id=$1 AND instansi_id=$8 RETURNING id,kode,nama`,[id(b.id),S(b.penanggung_id)||null,S(b.penanggung_nama),S(b.penanggung_nip),S(b.kode),S(b.nama),S(b.keterangan),instOf(req,b.instansi_id)]);if(!rows.length)return res.status(404).json({ok:false,message:'Ruangan tidak ditemukan.'});return res.json({ok:true,...rows[0]});}
    const {rows}=await query(`INSERT INTO "SIMAPO".ruangan(kode,nama,keterangan,instansi_id,penanggung_id,penanggung_nama,penanggung_nip) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(kode,instansi_id) DO UPDATE SET nama=EXCLUDED.nama,keterangan=EXCLUDED.keterangan,penanggung_id=COALESCE(EXCLUDED.penanggung_id,"SIMAPO".ruangan.penanggung_id),penanggung_nama=COALESCE(EXCLUDED.penanggung_nama,"SIMAPO".ruangan.penanggung_nama),penanggung_nip=COALESCE(EXCLUDED.penanggung_nip,"SIMAPO".ruangan.penanggung_nip) RETURNING id,kode,nama`,[S(b.kode),S(b.nama),S(b.keterangan),instOf(req,b.instansi_id),S(b.penanggung_id)||null,S(b.penanggung_nama),S(b.penanggung_nip)]);
    return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan ruangan.'});}});
  r.post('/bast-save',async(req,res)=>{const b=req.body||{},inst=instOf(req,b.instansi_id),assets=Array.isArray(b.daftar_aset)?b.daftar_aset:[];try{const {rows}=await query(`INSERT INTO "SIMAPO".bast(id,nomor,instansi_id,pegawai_id,pegawai_nama,pegawai_nip,pegawai_jabatan,pegawai_alamat,penandatangan_id,penandatangan_nama,penandatangan_nip,penandatangan_jabatan,penandatangan_alamat,tanggal,hari_tanggal,tempat,daftar_aset,total_aset,total_nilai,createdby) VALUES(COALESCE(NULLIF($1,'')::uuid,gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::timestamptz,$15,$16,$17::jsonb,$18,$19,$20) RETURNING id,nomor`,[S(b.id),S(b.nomor),inst,S(b.pegawai_id),S(b.pegawai_nama),S(b.pegawai_nip),S(b.pegawai_jabatan),S(b.pegawai_alamat),S(b.penandatangan_id),S(b.penandatangan_nama),S(b.penandatangan_nip),S(b.penandatangan_jabatan),S(b.penandatangan_alamat),b.tanggal||null,S(b.hari_tanggal),S(b.tempat),JSON.stringify(assets),assets.length,N(b.total_nilai),S(req.user?.nip)]);return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan BAST.'});}});
  r.get('/bast-history',async(req,res)=>{try{const {rows}=await query(`SELECT COALESCE(json_agg(t ORDER BY t.createdat DESC),'[]'::json) items FROM(SELECT id,nomor,pegawai_id,pegawai_nama,pegawai_nip,pegawai_jabatan,penandatangan_nama,tanggal,hari_tanggal,tempat,daftar_aset,total_aset,total_nilai,createdat,createdby FROM "SIMAPO".bast WHERE instansi_id=$1)t`,[instOf(req,req.query.instansi_id)]);return json(res,rows[0]?.items||[]);}catch{return res.status(500).json({ok:false,message:'Gagal memuat riwayat BAST.'});}});
  // Satu aset tetap = satu barang = satu unit (tanpa konsep unit pertama/kedua):
  // selalu buat barang BARU + unit baru; tidak merge dengan barang existing.
  r.post('/bast-import-unit',async(req,res)=>{const b=req.body||{},inst=instOf(req,b.instansi_id);try{const ka=buatKodeAset({nama:S(b.nama),kodeBarang:S(b.kodebarang),tahun:b.tahunperolehan,harga:b.nilaiperolehan});const q=`WITH ins AS(INSERT INTO "SIMAPO".barang(id,kodebarang,nama,jenisbarang,satuan,stok_saat_ini,minimumstok,hargasatuan,spesifikasi,kategoriid,isactive,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,'Aset Tetap',COALESCE(NULLIF($4,''),'Unit'),1,0,$5,NULLIF($12,''),NULL,true,NOW(),NOW(),$3) RETURNING id),ua AS(INSERT INTO "SIMAPO".unit_aset(id,barangid,nomorinventaris,kondisi,statuspinjam,tahunperolehan,nilaiperolehan,kode_aset,pegawai_id,ruangan_id,no_register,merk_type,model_jenis,ukuran,bahan,warna,tahun_pembuatan,roda,no_polisi,no_rangka,no_mesin,keterangan,updatedat) SELECT gen_random_uuid(),id,$6,COALESCE(NULLIF($9,''),'Baik'),false,$7,$5,$8,NULLIF($10,''),NULLIF($11,'')::uuid,NULLIF($13,''),NULLIF($12,''),NULLIF($14,''),NULLIF($15,''),NULLIF($16,''),NULLIF($17,''),NULLIF($18,''),NULLIF($19,''),NULLIF($20,''),NULLIF($21,''),NULLIF($22,''),NULLIF($23,''),NOW() FROM ins RETURNING id,nomorinventaris) SELECT * FROM ua`;const {rows}=await query(q,[S(b.kodebarang),S(b.nama),inst,S(b.satuan),N(b.nilaiperolehan),S(b.nomorinventaris),b.tahunperolehan?N(b.tahunperolehan):null,ka,S(b.kondisi)||'Baik',S(b.pegawai_id),S(b.ruangan_id),S(b.merk_type),S(b.no_register),S(b.model_jenis),S(b.ukuran),S(b.bahan),S(b.warna),S(b.tahun_pembuatan)||S(b.tahunperolehan),S(b.roda),S(b.no_polisi),S(b.no_rangka),S(b.no_mesin),S(b.keterangan)]);return res.json({ok:true,data:rows[0]||null});}catch{return res.status(500).json({ok:false,message:'Gagal import unit aset.'});}});
  r.post('/unit-delete',async(req,res)=>{const uid=id(req.body?.aset_id||req.body?.unitasetid||req.body?.id);if(!uid)return res.status(400).json({ok:false,message:'aset_id wajib diisi.'});try{const {rows}=await query(`DELETE FROM "SIMAPO".unit_aset WHERE id=$1 AND EXISTS(SELECT 1 FROM "SIMAPO".barang b WHERE b.id="SIMAPO".unit_aset.barangid AND b.instansi_id=$2) RETURNING id`,[uid,instOf(req,req.body?.instansi_id)]);if(!rows.length)return res.status(404).json({ok:false,message:'Unit aset tidak ditemukan.'});return res.json({ok:true,...rows[0]});}catch{return res.status(500).json({ok:false,message:'Gagal menghapus unit aset.'});}});

  // Bulk asset import (massal/KIB). All fields are parameterized; rows are scoped to the authenticated instansi.
  const bulkAsset = async (req,res) => {
    const rows=Array.isArray(req.body?.rows)?req.body.rows:[]; if(!rows.length)return res.status(400).json({ok:false,message:'rows kosong.'});
    const inst=instOf(req,req.body?.instansi_id);
    try { const result=await withTransaction(async c=>{let total=0,barang_baru=0,unit_baru=0,dilewati=0,ids=[];
      for(const x of rows){const kode=S(x.kodebarang),nama=S(x.nama);if(!kode||!nama)continue;
        const jenis=(S(x.jenisbarang)||'Aset Tetap').toLowerCase();
        const inv=S(x.nomorinventaris||x.nominventaris);
        if(jenis.includes('aset')&&inv){
          // 1 aset = 1 barang+unit: cegah dobel lewat nomor inventaris, jangan merge per kode+nama
          const dup=await c.query(`SELECT ua.id FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid WHERE ua.nomorinventaris=$1 AND b.instansi_id=$2 LIMIT 1`,[inv,inst]);
          if(dup.rows.length){dilewati++;continue;}
          const ka=buatKodeAset({nama,kodeBarang:kode,tahun:x.tahunperolehan,harga:x.nilaiperolehan});
          const z=await c.query(`INSERT INTO "SIMAPO".barang(id,kodebarang,nama,jenisbarang,satuan,spesifikasi,foto,stok_saat_ini,minimumstok,hargasatuan,kategoriid,isactive,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,1,0,$7,$8,true,NOW(),NOW(),$9) RETURNING id`,[kode,nama,S(x.jenisbarang)||'Aset Tetap',S(x.satuan)||'Unit',S(x.spesifikasi),S(x.foto),Math.max(0,N(x.hargasatuan||x.nilaiperolehan)),S(x.kategoriid)||null,inst]);
          const bid=z.rows[0].id; ids.push(bid); total++; barang_baru++;
          await c.query(`INSERT INTO "SIMAPO".unit_aset(id,barangid,nomorinventaris,kondisi,statuspinjam,tahunperolehan,nilaiperolehan,pegawai_id,ruangan_id,kode_aset,updatedat) VALUES(gen_random_uuid(),$1,$2,$3,false,$4,$5,$6,$7,$8,NOW())`,[bid,inv,S(x.kondisi)||'Baik',x.tahunperolehan?N(x.tahunperolehan):null,x.nilaiperolehan!=null?N(x.nilaiperolehan):null,S(x.pegawai_id)||null,S(x.ruangan_id)||null,ka]);
          unit_baru++;
        }else{
          // Baris non-aset / tanpa nomor inventaris: pertahankan merge lama (grup per kode+nama)
          const existing=await c.query(`SELECT id FROM "SIMAPO".barang WHERE kodebarang=$1 AND nama=$2 AND instansi_id=$3 LIMIT 1`,[kode,nama,inst]);
          let bid=existing.rows[0]?.id;
          if(!bid){const z=await c.query(`INSERT INTO "SIMAPO".barang(id,kodebarang,nama,jenisbarang,satuan,spesifikasi,foto,stok_saat_ini,minimumstok,hargasatuan,kategoriid,isactive,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,0,$8,$9,true,NOW(),NOW(),$10) RETURNING id`,[kode,nama,S(x.jenisbarang)||'Aset Tetap',S(x.satuan)||'Unit',S(x.spesifikasi),S(x.foto),Math.max(0,N(x.stok_saat_ini||x.jumlah||1)),Math.max(0,N(x.hargasatuan||x.nilaiperolehan)),S(x.kategoriid)||null,inst]);bid=z.rows[0].id;barang_baru++;}
          ids.push(bid); total++;
        }
      } return {total,barang_baru,unit_baru,dilewati,barang_ids:[...new Set(ids)]};}); return res.json({ok:true,data:result});
    }catch{return res.status(500).json({ok:false,message:'Gagal mengimpor aset.'});}
  };
  r.post('/aset-massal',bulkAsset); r.post('/aset-kib',bulkAsset);

  // Asset summary/settings/TTD
  r.get('/aset-summary',async(req,res)=>{try{const {rows}=await query(`SELECT(SELECT COUNT(*) FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid AND b.isactive=true WHERE b.instansi_id=$1) total_unit,(SELECT COALESCE(SUM(COALESCE(NULLIF(ua.nilaiperolehan,0),b.hargasatuan)),0) FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid AND b.isactive=true WHERE b.instansi_id=$1) total_nilai,(SELECT COUNT(DISTINCT ua.pegawai_id) FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid AND b.isactive=true WHERE b.instansi_id=$1 AND ua.pegawai_id IS NOT NULL) pemegang,(SELECT COUNT(DISTINCT ua.ruangan_id) FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid AND b.isactive=true WHERE b.instansi_id=$1 AND ua.ruangan_id IS NOT NULL) ruangan,(SELECT COALESCE(json_agg(t ORDER BY t.jumlah DESC),'[]'::json) FROM(SELECT COALESCE(k.nama,'Tanpa Kategori') kategori,COUNT(*) jumlah FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid AND b.isactive=true LEFT JOIN "SIMAPO".kategori_barang k ON k.id=b.kategoriid WHERE b.instansi_id=$1 GROUP BY k.nama)t) per_kategori`,[instOf(req,req.query.instansi_id)]);return json(res,rows[0]||{});}catch{return res.status(500).json({ok:false,message:'Gagal memuat ringkasan aset.'});}});
  r.get('/pengaturan-get',async(req,res)=>{try{const {rows}=await query(`SELECT COALESCE(json_object_agg(key,value),'{}'::json) data FROM public.pengaturan WHERE instansi_id=$1 AND key=ANY($2)`,[instOf(req,req.query.instansi_id),['sekda_nama','sekda_nip','sekda_jabatan','sekda_alamat','p1_id','p1_jabatan','p1_alamat']]);return json(res,rows[0]?.data||{});}catch{return res.status(500).json({ok:false,message:'Gagal memuat pengaturan.'});}});
  r.post('/pengaturan-set',async(req,res)=>{const keys=['sekda_nama','sekda_nip','sekda_jabatan','sekda_alamat','p1_id','p1_jabatan','p1_alamat'];try{for(const k of keys)if(req.body?.[k]!==undefined)await query(`INSERT INTO public.pengaturan(key,value,instansi_id) VALUES($1,$2,$3) ON CONFLICT(key,instansi_id) DO UPDATE SET value=EXCLUDED.value`,[k,S(req.body[k]),instOf(req,req.body.instansi_id)]);return res.json({ok:true,data:{ok:true}});}catch{return res.status(500).json({ok:false,message:'Gagal menyimpan pengaturan.'});}});
  r.get('/ttd-get',async(req,res)=>{try{const targetNip=S(req.query.nip)||S(req.user?.nip);if(req.user&&req.user.role!=='SUPERADMIN'&&targetNip&&targetNip!==S(req.user.nip)){const u=await query(`SELECT instansi_id FROM public.user_list WHERE "NIP"=$1 LIMIT 1`,[targetNip]);if(!u.rows.length||String(u.rows[0].instansi_id)!==String(req.user.instansi_id))return res.status(403).json({ok:false,message:'Forbidden'});}const {rows}=await query(`SELECT signature FROM public.tanda_tangan WHERE nip=$1 LIMIT 1`,[targetNip]);return json(res,{signature:rows[0]?.signature||null});}catch{return res.status(500).json({ok:false,message:'Gagal memuat tanda tangan.'});}});
  r.post('/aset-kosongkan',async(req,res)=>{if(S(req.body?.confirm)!=='HAPUS')return res.status(400).json({ok:false,message:'Konfirmasi salah: ketik HAPUS'});try{const n=await withTransaction(async c=>{const inst=instOf(req,req.body.instansi_id);await c.query(`DELETE FROM "SIMAPO".riwayat_pemeliharaan WHERE unitasetid IN(SELECT ua.id FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid WHERE b.instansi_id=$1)`,[inst]);await c.query(`DELETE FROM "SIMAPO".unit_aset ua USING "SIMAPO".barang b WHERE ua.barangid=b.id AND b.instansi_id=$1`,[inst]);const x=await c.query(`DELETE FROM "SIMAPO".barang WHERE instansi_id=$1`,[inst]);return x.rowCount});return res.json({ok:true,data:{deleted:n}});}catch{return res.status(500).json({ok:false,message:'Gagal mengosongkan aset.'});}});

  // Impor penuh dari aset-bapperida (SQLite aset.db). Satu endpoint, satu transaksi:
  // menambah kolom baru, upsert ruangan/kategori, kosongkan aset lama, lalu isi ulang
  // barang+unit_aset untuk SELURUH kolom aset.db, plus QR tiap unit.
  // Pegawai TIDAK dibuat: user_list.id = telegram id (tak ada di aset.db) dan tanpa
  // default sequence di produksi. Pegawai hanya DICOCOKKAN ke user_list lewat NIP.
  r.post('/import-bapperida',async(req,res)=>{
    const b=req.body||{};
    if(S(b.confirm)!=='IMPORT-BAPPERIDA')return res.status(400).json({ok:false,message:'Konfirmasi salah: kirim confirm=IMPORT-BAPPERIDA'});
    const pegawai=Array.isArray(b.pegawai)?b.pegawai:[],ruangan=Array.isArray(b.ruangan)?b.ruangan:[],aset=Array.isArray(b.aset)?b.aset:[];
    if(!pegawai.length&&!ruangan.length&&!aset.length)return res.status(400).json({ok:false,message:'payload kosong.'});
    const inst=instOf(req,b.instansi_id);
    try {
      const origin=process.env.APP_ORIGIN||`${req.protocol}://${req.get('host')}`;
      const out=await withTransaction(async c=>{
        // 1. kolom baru unit_aset (idempotent). DDL transaksional di Postgres.
        await c.query(`ALTER TABLE "SIMAPO".unit_aset ADD COLUMN IF NOT EXISTS no_register TEXT,ADD COLUMN IF NOT EXISTS bahan TEXT,ADD COLUMN IF NOT EXISTS asal_usul TEXT,ADD COLUMN IF NOT EXISTS masa_manfaat TEXT,ADD COLUMN IF NOT EXISTS ukuran TEXT,ADD COLUMN IF NOT EXISTS kib TEXT,ADD COLUMN IF NOT EXISTS sumber TEXT,ADD COLUMN IF NOT EXISTS keterangan TEXT`);

        // 2. ruangan -> map id lama (aset.db) ke uuid SIMAPO
        const ruanganMap=new Map();
        for(const x of ruangan){const kode=S(x.kode),nama=S(x.nama)||kode;if(!kode&&!nama)continue;const z=await c.query(`INSERT INTO "SIMAPO".ruangan(kode,nama,keterangan,instansi_id) VALUES($1,$2,$3,$4) ON CONFLICT(kode,instansi_id) DO UPDATE SET nama=EXCLUDED.nama,keterangan=EXCLUDED.keterangan RETURNING id`,[kode,nama,S(x.keterangan),inst]);if(x.id!=null)ruanganMap.set(String(x.id),z.rows[0].id);}

        // 3. pegawai -> cocokkan ke user_list by NIP (JANGAN insert)
        const nips=pegawai.map(x=>S(x.nip)).filter(Boolean),pegawaiMap=new Map();
        if(nips.length){const z=await c.query(`SELECT id::text id,"NIP" nip FROM public.user_list WHERE "NIP"=ANY($1)`,[nips]);const byNip=new Map(z.rows.map(r=>[S(r.nip),r.id]));for(const x of pegawai){const n=S(x.nip);if(n&&byNip.has(n)&&x.id!=null)pegawaiMap.set(String(x.id),byNip.get(n));}}
        const pegawai_dilewati=pegawai.filter(x=>x.id==null||!pegawaiMap.has(String(x.id))).length;

        // 4. kategori_barang -> upsert by nama, map nama ke id
        const kategoriMap=new Map();
        for(const nama of [...new Set(aset.map(x=>S(x.kategori)).filter(Boolean))]){const f=await c.query(`SELECT id FROM "SIMAPO".kategori_barang WHERE nama=$1 AND instansi_id=$2 LIMIT 1`,[nama,inst]);let kid=f.rows[0]?.id;if(!kid){const z=await c.query(`INSERT INTO "SIMAPO".kategori_barang(id,nama,deskripsi,createdat,instansi_id) VALUES(gen_random_uuid()::text,$1,'',NOW(),$2) RETURNING id`,[nama,inst]);kid=z.rows[0]?.id;}if(kid)kategoriMap.set(nama,kid);}

        // 5. kosongkan aset lama (urutan: riwayat -> unit -> barang)
        await c.query(`DELETE FROM "SIMAPO".riwayat_pemeliharaan WHERE unitasetid IN(SELECT ua.id FROM "SIMAPO".unit_aset ua JOIN "SIMAPO".barang b ON b.id=ua.barangid WHERE b.instansi_id=$1)`,[inst]);
        await c.query(`DELETE FROM "SIMAPO".unit_aset ua USING "SIMAPO".barang b WHERE ua.barangid=b.id AND b.instansi_id=$1`,[inst]);
        await c.query(`DELETE FROM "SIMAPO".barang WHERE instansi_id=$1`,[inst]);

        // 6. SATU BARIS ASET = SATU BARANG + SATU UNIT (tanpa grup per kode+nama:
        //    2 unit yang kebetulan kodenya sama tetap jadi 2 aset terpisah)
        let barang_baru=0,unit_baru=0;
        for(const x of aset){const kode=S(x.kode_barang),nama=S(x.nama)||kode;if(!kode&&!nama)continue;
          const zb=await c.query(`INSERT INTO "SIMAPO".barang(id,kodebarang,nama,jenisbarang,satuan,stok_saat_ini,minimumstok,hargasatuan,kategoriid,isactive,createdat,updatedat,instansi_id) VALUES(gen_random_uuid(),$1,$2,'Aset Tetap','Unit',1,0,$3,$4,true,NOW(),NOW(),$5) RETURNING id`,[kode,nama,N(x.harga),kategoriMap.get(S(x.kategori))||null,inst]);const bid=zb.rows[0].id;barang_baru++;
          const inv=S(x.no_register)||`${kode}-${String(unit_baru+1).padStart(3,'0')}`;
          const ka=buatKodeAset({nama,kategori:S(x.kategori),kodeBarang:kode,tahun:x.tahun_pembelian,harga:x.harga});
          const z=await c.query(`INSERT INTO "SIMAPO".unit_aset(id,barangid,nomorinventaris,kondisi,statuspinjam,tahunperolehan,nilaiperolehan,pegawai_id,ruangan_id,no_polisi,no_rangka,no_mesin,roda,merk_type,model_jenis,warna,tahun_pembuatan,no_register,bahan,asal_usul,masa_manfaat,ukuran,kib,sumber,keterangan,kode_aset,updatedat) VALUES(gen_random_uuid(),$1,$2,$3,false,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW()) RETURNING id`,[bid,inv,S(x.kondisi)||'Baik',x.tahun_pembelian?N(x.tahun_pembelian):null,N(x.harga),pegawaiMap.get(String(x.pegawai_id))||null,x.ruangan_id!=null?ruanganMap.get(String(x.ruangan_id))||null:null,S(x.no_polisi),S(x.no_rangka),S(x.no_mesin),S(x.roda),S(x.merk_type),S(x.model_jenis),S(x.warna),S(x.tahun_pembuatan),S(x.no_register),S(x.bahan),S(x.asal_usul),S(x.masa_manfaat),S(x.ukuran),S(x.kib),S(x.sumber),S(x.keterangan),ka]);
          await c.query(`UPDATE "SIMAPO".unit_aset SET qrcode=$1 WHERE id=$2`,[`${origin}/?qr=SIMAPO-${z.rows[0].id}`,z.rows[0].id]);unit_baru++;
        }
        return {pegawai_dilewati,ruangan:ruanganMap.size,kategori:kategoriMap.size,barang_baru,unit_baru};
      });
      return res.json({ok:true,data:out});
    } catch(e){console.error('[import-bapperida]',e);return res.status(500).json({ok:false,message:'Gagal mengimpor data bapperida.'});}
  });

  return r;
}
