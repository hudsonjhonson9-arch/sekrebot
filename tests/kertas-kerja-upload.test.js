import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Modal periode Kertas Kerja menggabungkan form unggah inline sesuai parity peta-ekonomi', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'stitch-arsip-kertas-kerja.js'), 'utf8');

  // Tidak membuka modal eksternal #modalArsipUpload di belakang SweetAlert2
  assert.ok(!src.includes('openUploadModal'), 'Modal periode tidak boleh memanggil openUploadModal eksternal');

  // Memiliki dua tab bukti dukung di dalam modal card: Unggah Baru & Pilih dari Arsip
  assert.ok(src.includes('data-kk-doc-tab="upload"'), 'Harus ada tab Unggah Baru di dalam modal periode');
  assert.ok(src.includes('data-kk-doc-tab="link"'), 'Harus ada tab Pilih dari Arsip di dalam modal periode');

  // Parity field & mode UploadForm.jsx peta-ekonomi (file 1 berkas + link Google Drive)
  assert.ok(src.includes('id="kkUpTitle"'), 'Harus ada input Judul Dokumen');
  assert.ok(src.includes('id="kkUpType"'), 'Harus ada select Jenis Dokumen');
  assert.ok(src.includes('id="kkUpSector"'), 'Harus ada select Sektor');
  assert.ok(src.includes('id="kkUpBidang"'), 'Harus ada select Bidang');
  assert.ok(src.includes('id="kkUpYear"'), 'Harus ada select Tahun Dokumen');
  assert.ok(src.includes('data-kk-up-mode="file"'), 'Harus mendukung mode Upload File');
  assert.ok(src.includes('data-kk-up-mode="gdrive"'), 'Harus mendukung mode Link Google Drive');
  assert.ok(src.includes('/api/arsip/p/api/kategori-dokumen'), 'Harus mengambil master kategori dokumen');
  assert.ok(src.includes('/api/arsip/p/api/sektor'), 'Harus mengambil master sektor');
  assert.ok(src.includes('/api/arsip/p/api/bidang'), 'Harus mengambil master bidang');

  // Parity transaksi atomik peta-ekonomi: kirim kertas_kerja_periode_id saat POST /api/arsip/docs + validator ketat
  assert.ok(src.includes("const PEMBATAS = ' \\u2014 '"), 'Pemisah judul dokumen harus sama dengan tautan-periode.js');
  assert.ok(src.includes('/^[0-9]+$/'), 'Validator idDokumenValid harus menolak non-digit');
  assert.ok(src.includes('/api/arsip/docs/upload-file'), 'Harus mengunggah berkas lewat /api/arsip/docs/upload-file');
  assert.ok(src.includes('kertas_kerja_periode_id: pr.id'), 'Harus mengirim kertas_kerja_periode_id agar tertaut atomik');
  assert.ok(src.includes('saveJson.tertaut'), 'Harus memeriksa flag tertaut dari respons server');
  assert.ok(src.includes('uploadOutput'), 'Harus menyediakan aksi Unggah cepat dari baris output');
});

test('Sub Kegiatan dan Output Kertas Kerja mendukung Penanggung Jawab, Bidang, Kode Rekening, Validasi, dan Aturan Deadline', () => {
  const fe = fs.readFileSync(path.join(ROOT, 'js', 'stitch-arsip-kertas-kerja.js'), 'utf8');
  assert.ok(fe.includes('id="kkPksPic"'), 'Form Sub Kegiatan harus punya dropdown Penanggung Jawab (PIC)');
  assert.ok(fe.includes('id="kkPksBidang"'), 'Form Sub Kegiatan harus punya dropdown Bidang Penanggung Jawab');
  assert.ok(fe.includes('id="kkPksPicCustom"'), 'Form Sub Kegiatan harus mendukung input PIC bebas');
  assert.ok(fe.includes('id="kkPksRekening"'), 'Form Sub Kegiatan harus punya input Kode Rekening Belanja');
  assert.ok(fe.includes('id="kkPksStatus"'), 'Form Sub Kegiatan harus punya Status Validasi');
  assert.ok(fe.includes('id="kkPksCatatanVal"'), 'Form Sub Kegiatan harus punya Catatan Validasi');
  assert.ok(fe.includes('id="kkPksApplyPic"'), 'Form Sub Kegiatan harus mendukung propagasi PIC ke output kosong');
  assert.ok(fe.includes('id="kkOutDeadlineRule"'), 'Form Output harus punya pilihan Aturan Deadline');
  assert.ok(fe.includes('id="kkOutBulanWajib"'), 'Form Output harus punya input Periode Wajib');
  assert.ok(fe.includes('syncOutputWajib'), 'Output harus punya aksi sinkron periode wajib');

  const be = fs.readFileSync(path.join(ROOT, 'server', 'stitch-api-aset-arsip.js'), 'utf8');
  assert.ok(be.includes('ensureSubPicCols'), 'Backend harus memastikan kolom pic_id dan pic_bidang pada pks_subkegiatan');
  assert.ok(be.includes('apply_pic_to_outputs'), 'Backend harus mendukung propagasi PIC Sub Kegiatan ke output');
  assert.ok(be.includes('kode_rekening'), 'Backend harus menyimpan kode_rekening pada pks_subkegiatan');
  assert.ok(be.includes('status_validasi'), 'Backend harus menyimpan status_validasi pada pks_subkegiatan');
  assert.ok(be.includes('hitungDeadline'), 'Backend harus menghitung deadline berdasarkan deadline_rule');
  assert.ok(be.includes('/kertas-kerja/:id/sinkron-wajib'), 'Backend harus menyediakan endpoint sinkron-wajib');
});
