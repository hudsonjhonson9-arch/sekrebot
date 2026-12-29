import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';

const ROOT = path.resolve(import.meta.dirname, '..');
const BAST_TEMPLATES = [
  'bast_template.docx',
  'bast_umum_template.docx',
  'bast_campuran_template.docx',
];

const SAMPLE_TAGS = {
  Nomor: 'BAPPERIDA/011.7/701/BA-BMD/53.12/XII/2026',
  HariTanggal: 'Selasa Tanggal dua puluh sembilan Bulan Desember Tahun dua ribu dua puluh enam',
  Tempat: 'Waikabubak',
  P1Nama: 'Charles Hermana Weru, S.Sos',
  P1NIP: '197001011999031001',
  P1Jabatan: 'Kepala Badan',
  P1Alamat: 'Waikabubak, Kabupaten Sumba Barat',
  P2Nama: 'Jackson Ubulele Dade, SE., M.Acc., CA',
  P2NIP: '198501012010011002',
  P2Jabatan: 'Analis Perencanaan',
  P2Alamat: 'Waikabubak, Kabupaten Sumba Barat',
  JumlahUnit: '1 (satu)',
  JumlahKendaraan: '1 (satu)',
  JumlahUmum: '1 (satu)',
  RodaText: '2 (dua)',
  Perlengkapan: 'Charger, Tas Laptop',
  asets: [{
    No: 1,
    NamaBarang: 'Laptop',
    ModelJenis: 'Sepeda Motor',
    MerkType: 'Lenovo',
    Warna: 'Hitam',
    Tahun: '2023',
    NoRangka: 'R123',
    NoMesin: 'M123',
    KodeBarang: '1.3.2.10.01.02.002',
    NoRegister: '001',
    NoPolisi: 'ED 1234',
    Kondisi: 'Baik',
    Harga: '11.322.500',
    Keterangan: '-',
  }],
  kendaraan: [{
    No: 1,
    ModelJenis: 'Sepeda Motor',
    MerkType: 'Yamaha',
    Warna: 'Hitam',
    Tahun: '2023',
    NoRangka: 'R123',
    NoMesin: 'M123',
    KodeBarang: '1.3.2.02.01.01.001',
    NoPolisi: 'ED 1234',
  }],
  umum: [{
    No: 1,
    NamaBarang: 'Laptop',
    MerkType: 'Lenovo',
    KodeBarang: '1.3.2.10.01.02.002',
    NoRegister: '001',
    Tahun: '2023',
    Kondisi: 'Baik',
    Harga: '11.322.500',
    Keterangan: '-',
  }],
};

describe('BAST .docx template deployment & rendering', () => {
  it('semua template BAST disalin ke /usr/share/nginx/html/ di Dockerfile setelah public/', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    const idxPublic = dockerfile.indexOf('COPY public/ /usr/share/nginx/html/');
    assert.ok(idxPublic !== -1, 'Dockerfile harus memiliki COPY public/ /usr/share/nginx/html/');
    for (const tpl of BAST_TEMPLATES) {
      const idxTpl = dockerfile.indexOf(tpl);
      assert.ok(idxTpl !== -1, `Dockerfile harus menyalin ${tpl}`);
      assert.ok(idxTpl > idxPublic, `${tpl} harus disalin setelah COPY public/ agar tidak tertimpa file lama`);
    }
  });

  it('nginx.conf melayani .docx secara eksplisit dengan try_files $uri =404', () => {
    const nginx = fs.readFileSync(path.join(ROOT, 'nginx.conf'), 'utf8');
    assert.match(nginx, /location\s+~\*\s+\\\.docx\$\s*\{[\s\S]*?try_files\s+\$uri\s+=404;/);
  });

  it('semua template BAST ada di root dan public/, identik, valid ZIP, dan lolos render Docxtemplater', () => {
    for (const tpl of BAST_TEMPLATES) {
      const rootBuf = fs.readFileSync(path.join(ROOT, tpl));
      const pubBuf = fs.readFileSync(path.join(ROOT, 'public', tpl));
      assert.equal(rootBuf[0], 0x50, `${tpl} magic byte 0 harus 0x50 (P)`);
      assert.equal(rootBuf[1], 0x4B, `${tpl} magic byte 1 harus 0x4B (K)`);
      assert.ok(rootBuf.equals(pubBuf), `public/${tpl} harus identik dengan ${tpl} di root`);

      const zip = new PizZip(rootBuf);
      const doc = new Docxtemplater(zip, {
        delimiters: { start: '{', end: '}' },
        paragraphLoop: true,
        linebreaks: true,
      });
      doc.render(SAMPLE_TAGS);
      const out = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
      assert.ok(out.length > 5000, `hasil render ${tpl} terlalu kecil`);
      assert.equal(out[0], 0x50);
      assert.equal(out[1], 0x4B);
    }
  });

  it('stitch-aset-bast-kir.js memeriksa magic bytes PK sebelum PizZip', () => {
    const js = fs.readFileSync(path.join(ROOT, 'js', 'stitch-aset-bast-kir.js'), 'utf8');
    assert.match(js, /cache:\s*'no-cache'/);
    assert.match(js, /0x50.*0x4B/);
  });
});
