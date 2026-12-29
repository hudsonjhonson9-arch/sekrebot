/* Stitch Manajemen Aset — Berita Acara Serah Terima (BAST .docx) Otomatis & KIR Ruangan (A4 Landscape)
 * Ported & diselaraskan dari D:\Code\absensi\js\simapo-bast.js untuk portal Stitch. */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];
  const BELAS = ['sepuluh', 'sebelas', 'dua belas', 'tiga belas', 'empat belas', 'lima belas', 'enam belas', 'tujuh belas', 'delapan belas', 'sembilan belas'];

  let _data = { pegawai: [], aset: [], ruangan: [], penandatangan: [] };
  let _history = [];
  let _sel = { pe: '', ttd: '', incl: {}, customIds: null };

  function rupiah(n) {
    return (Number(n) || 0).toLocaleString('id-ID');
  }

  function terbilang(n) {
    n = Math.floor(Number(n) || 0);
    if (n <= 0) return 'nol';
    if (n < 10) return SATUAN[n];
    if (n < 20) return BELAS[n - 10];
    if (n < 100) return SATUAN[Math.floor(n / 10)] + ' puluh' + (n % 10 ? ' ' + SATUAN[n % 10] : '');
    if (n < 1000) {
      const r = Math.floor(n / 100), rem = n % 100;
      return (r === 1 ? 'seratus' : SATUAN[r] + ' ratus') + (rem ? ' ' + terbilang(rem) : '');
    }
    if (n < 10000) {
      const r = Math.floor(n / 1000), rem = n % 1000;
      return (r === 1 ? 'seribu' : terbilang(r) + ' ribu') + (rem ? ' ' + terbilang(rem) : '');
    }
    const p = Math.floor(n / 1000);
    return terbilang(p) + ' ribu' + (n % 1000 ? ' ' + terbilang(n % 1000) : '');
  }

  function hariTanggal(iso) {
    const dt = iso ? new Date(iso + 'T00:00:00') : new Date();
    const h = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const b = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return `${h[dt.getDay()]} Tanggal ${terbilang(dt.getDate())} Bulan ${b[dt.getMonth()]} Tahun ${terbilang(dt.getFullYear())}`;
  }

  function jumlahUnit(n) {
    return `${n} (${n < 10 ? SATUAN[n] : terbilang(n)})`;
  }

  function rodaText(roda) {
    return Number(roda) > 2 ? '4 (empat)' : '2 (dua)';
  }

  function findPegawai(id) {
    return (_data.pegawai || []).find((p) => String(p.id) === String(id)) || null;
  }

  function findPenandatangan(id) {
    return (_data.penandatangan || []).find((p) => String(p.id) === String(id)) || findPegawai(id);
  }

  function refreshPickersIn(root) {
    if (!root || !w.StitchPicker) return;
    root.querySelectorAll('select').forEach((s) => {
      w.StitchPicker.enhanceSelect?.(s);
      w.StitchPicker.refresh?.(s);
    });
    root.querySelectorAll('input[type="date"]').forEach((i) => w.StitchPicker.enhanceDate?.(i));
  }

  function notify(icon, title, text) {
    if (w.Swal) {
      w.Swal.fire({ icon, title, text, timer: icon === 'success' ? 2000 : undefined, showConfirmButton: icon !== 'success' });
    }
  }

  function suggestNomorBast() {
    const year = new Date().getFullYear();
    let maxSeq = 0;
    (_history || []).forEach((h) => {
      const m = String(h.nomor || '').match(/^(\d+)/);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]) || 0);
    });
    const seq = String(maxSeq + 1).padStart(3, '0');
    const inp = d.getElementById('bastNomorInput');
    if (inp) inp.value = `${seq}/BAST-BMD/BAPPERIDA/${year}`;
  }

  function populateSelects() {
    const peSel = d.getElementById('bastPegawaiSelect');
    const ttdSel = d.getElementById('bastPenandatanganSelect');
    if (!peSel || !ttdSel) return;

    const curPe = _sel.pe || peSel.value || '';
    const countByPeg = {};
    (_data.aset || []).forEach((a) => {
      const k = String(a.pegawai_id || '');
      if (k) countByPeg[k] = (countByPeg[k] || 0) + 1;
    });

    peSel.innerHTML = '<option value="">— Pilih Pegawai (Pihak Kedua) —</option>'
      + (_data.pegawai || []).map((p) => {
        const cnt = countByPeg[String(p.id)] || 0;
        const suffix = cnt > 0 ? ` (${cnt} aset)` : '';
        return `<option value="${esc(p.id)}" ${String(p.id) === String(curPe) ? 'selected' : ''}>${esc(p.nama || '-')}${esc(suffix)}</option>`;
      }).join('');

    const ttdList = (_data.penandatangan && _data.penandatangan.length) ? _data.penandatangan : (_data.pegawai || []);
    const defaultTtd = _sel.ttd || ttdSel.value || (ttdList[0] ? String(ttdList[0].id) : '');
    _sel.ttd = defaultTtd;
    ttdSel.innerHTML = '<option value="">— Pilih Penandatangan (Pihak Pertama) —</option>'
      + ttdList.map((p) => `<option value="${esc(p.id)}" ${String(p.id) === String(defaultTtd) ? 'selected' : ''}>${esc(p.nama || '-')}${p.jabatan ? ' — ' + esc(p.jabatan) : ''}</option>`).join('');

    const tglInp = d.getElementById('bastTanggalInput');
    if (tglInp && !tglInp.value) tglInp.value = new Date().toISOString().slice(0, 10);
    const nomInp = d.getElementById('bastNomorInput');
    if (nomInp && !nomInp.value) suggestNomorBast();

    refreshPickersIn(d.getElementById('asetPanelBastKir'));
  }

  function onPegawaiChange() {
    const peSel = d.getElementById('bastPegawaiSelect');
    _sel.pe = peSel ? peSel.value : '';
    if (!_sel.customIds || !_sel.customIds.length) {
      _sel.incl = {};
      if (_sel.pe) {
        (_data.aset || []).forEach((a) => {
          if (String(a.pegawai_id || '') === String(_sel.pe)) _sel.incl[String(a.id)] = true;
        });
      }
    }
    const jenisSel = d.getElementById('bastJenisSelect');
    if (jenisSel) {
      jenisSel.value = 'auto';
      refreshPickersIn(d.getElementById('asetPanelBastKir'));
    }
    renderBastAsetList();
  }

  function clearCustomSelection() {
    _sel.customIds = null;
    onPegawaiChange();
  }

  async function openWithAssets(assetIds) {
    const ids = [...new Set((assetIds || []).map((x) => String(x)).filter(Boolean))];
    if (!ids.length) {
      notify('info', 'Belum Ada Aset', 'Centang minimal 1 unit aset pada tabel terlebih dahulu.');
      return;
    }
    if (w.AsetSettings && typeof w.AsetSettings.switchTab === 'function') {
      w.AsetSettings.switchTab('bast-kir');
    }
    await load(true);
    _sel.customIds = ids;
    _sel.incl = {};
    ids.forEach((id) => { _sel.incl[id] = true; });

    const picked = (_data.aset || []).filter((a) => ids.includes(String(a.id)));
    const pegIds = [...new Set(picked.map((a) => String(a.pegawai_id || '')).filter(Boolean))];
    const peSel = d.getElementById('bastPegawaiSelect');
    if (pegIds.length === 1 && peSel) {
      _sel.pe = pegIds[0];
      peSel.value = pegIds[0];
      refreshPickersIn(d.getElementById('asetPanelBastKir'));
    }
    const jenisSel = d.getElementById('bastJenisSelect');
    if (jenisSel) {
      jenisSel.value = 'auto';
      refreshPickersIn(d.getElementById('asetPanelBastKir'));
    }
    renderBastAsetList();
    const panel = d.getElementById('asetPanelBastKir');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toggleAset(id, checked) {
    if (checked) _sel.incl[String(id)] = true;
    else delete _sel.incl[String(id)];
    updateBastSummary();
  }

  function isKendaraanAsset(a) {
    if (!a) return false;
    const hasPlateOrEngine = Boolean(
      (a.no_polisi && String(a.no_polisi).trim() && String(a.no_polisi).trim() !== '-') ||
      (a.no_rangka && String(a.no_rangka).trim() && String(a.no_rangka).trim() !== '-') ||
      (a.no_mesin && String(a.no_mesin).trim() && String(a.no_mesin).trim() !== '-')
    );
    if (hasPlateOrEngine) return true;
    const kat = String(a.kategori_nama || '').trim();
    if (/kendaraan/i.test(kat)) return true;
    const text = `${a.nama_barang || ''} ${a.model_jenis || ''} ${a.merk_type || ''}`;
    if (/\b(laptop|notebook|vivobook|zenbook|thinkpad|macbook|komputer|pc|desktop|printer|scanner|proyektor|lcd|monitor|meja|kursi|lemari|rak|ac|kamera|handphone|hp|tablet|ipad|router|switch|ups|speaker|tv|televisi|dispenser|kulkas|kipas|genset|mesin\s*tik|mesin\s*fotocopy)\b/i.test(text)) {
      return false;
    }
    return /\b(kendaraan|sepeda\s*motor|motor|mobil|minibus|mini\s*bus|pickup|pick\s*up|truk|jupiter|beat|vario|supra|revo|klx|crf|vixion|nmax|pcx|scoopy|mio|hilux|rush|avanza|innova|fortuner|strada|triton|l300|elf|toyota|yamaha|suzuki|mitsubishi|daihatsu|isuzu)\b/i.test(text);
  }

  function resolveBastTemplateType(items) {
    const mode = d.getElementById('bastJenisSelect')?.value || 'auto';
    if (mode === 'kendaraan' || mode === 'umum' || mode === 'campuran') return mode;
    if (!items || !items.length) return 'umum';
    const kendCount = items.filter(isKendaraanAsset).length;
    const umumCount = items.length - kendCount;
    if (kendCount > 0 && umumCount > 0) return 'campuran';
    return kendCount > 0 ? 'kendaraan' : 'umum';
  }

  function updateBastSummary() {
    const el = d.getElementById('bastSelectedSummary');
    const ids = Object.keys(_sel.incl);
    const items = (_data.aset || []).filter((a) => ids.includes(String(a.id)));
    const total = items.reduce((s, a) => s + (Number(a.nilaiperolehan) || 0), 0);
    if (el) el.textContent = `${items.length} unit dipilih • Total Rp ${rupiah(total)}`;

    const badge = d.getElementById('bastDetectedBadge');
    const jenis = resolveBastTemplateType(items);
    if (badge) {
      if (jenis === 'campuran') {
        badge.textContent = 'Template: Campuran (2 Tabel: Kendaraan + Peralatan)';
        badge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
      } else if (jenis === 'kendaraan') {
        badge.textContent = 'Template: Kendaraan Dinas';
        badge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300';
      } else {
        badge.textContent = 'Template: Peralatan / BMD Umum';
        badge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
      }
    }
    const perlInp = d.getElementById('bastPerlengkapanInput');
    if (perlInp && !perlInp.dataset.userEdited) {
      perlInp.placeholder = (jenis === 'kendaraan' || jenis === 'campuran')
        ? 'STNK, Surat Ketetapan Pajak Kendaraan Bermotor'
        : 'Opsional (kosongkan jika tidak ada perlengkapan khusus)';
    }
    renderBastPreview();
  }

  function renderBastAsetList() {
    const box = d.getElementById('bastAsetChecklist');
    if (!box) return;
    const hasCustom = Array.isArray(_sel.customIds) && _sel.customIds.length > 0;
    if (!hasCustom && !_sel.pe) {
      box.innerHTML = '<div class="py-6 text-center text-xs text-slate-400">Pilih pegawai (Pihak Kedua) atau centang aset di tab Inventaris lalu klik "Buat Berita Acara".</div>';
      updateBastSummary();
      return;
    }
    let items = [];
    if (hasCustom) {
      const seen = new Set();
      (_data.aset || []).forEach((a) => {
        const sid = String(a.id);
        if (_sel.customIds.includes(sid) || (_sel.pe && String(a.pegawai_id || '') === String(_sel.pe))) {
          if (!seen.has(sid)) { seen.add(sid); items.push(a); }
        }
      });
    } else {
      items = (_data.aset || []).filter((a) => String(a.pegawai_id || '') === String(_sel.pe));
    }
    if (!items.length) {
      box.innerHTML = '<div class="py-6 text-center text-xs text-slate-400">Pegawai ini belum tercatat memegang unit aset BMD. Tetapkan pemegang di tab Inventaris terlebih dahulu.</div>';
      updateBastSummary();
      return;
    }
    const banner = hasCustom
      ? `<div class="lg:col-span-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-[11px] text-blue-700 dark:text-blue-300">
          <span class="font-semibold">${_sel.customIds.length} unit dibawa dari Daftar Aset${!_sel.pe ? ' — pilih Pihak Kedua di atas' : ''}</span>
          <button type="button" onclick="window.AsetBastKir?.clearCustomSelection()" class="font-bold underline hover:opacity-80 cursor-pointer shrink-0">Reset</button>
        </div>`
      : '';
    box.innerHTML = banner + items.map((a) => {
      const checked = !!_sel.incl[String(a.id)];
      const sub = [a.kodebarang, a.merk_type || a.model_jenis, a.no_polisi, a.tahun_pembuatan || a.tahunperolehan].filter(Boolean).join(' • ');
      return `
        <label class="flex items-start gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-800/40 hover:border-[#2563eb] cursor-pointer transition-colors">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="window.AsetBastKir?.toggleAset('${esc(a.id)}', this.checked)" class="mt-0.5 rounded accent-[#2563eb]">
          <div class="min-w-0 flex-1">
            <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(a.nama_barang || a.model_jenis || '-')}</div>
            <div class="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">${esc(sub || '-')}</div>
          </div>
          <div class="text-right shrink-0 font-mono tabular-nums text-xs font-bold text-slate-700 dark:text-slate-200">Rp ${rupiah(a.nilaiperolehan)}</div>
        </label>
      `;
    }).join('');
    updateBastSummary();
  }

  function buildBastTags(silent = false) {
    const peId = _sel.pe || d.getElementById('bastPegawaiSelect')?.value || '';
    const ttdId = d.getElementById('bastPenandatanganSelect')?.value || _sel.ttd || '';
    const pe = findPegawai(peId);
    const ttd = findPenandatangan(ttdId);
    if (!silent && !pe) { notify('warning', 'Perhatian', 'Pilih pegawai (Pihak Kedua) terlebih dahulu.'); return null; }
    if (!silent && !ttd) { notify('warning', 'Perhatian', 'Pilih penandatangan (Pihak Pertama) terlebih dahulu.'); return null; }

    const ids = Object.keys(_sel.incl);
    const items = (_data.aset || []).filter((a) => ids.includes(String(a.id)));
    if (!silent && !items.length) { notify('warning', 'Perhatian', 'Pilih minimal 1 unit aset untuk dimasukkan ke Berita Acara.'); return null; }

    const nomor = (d.getElementById('bastNomorInput')?.value || '').trim();
    if (!silent && !nomor) { notify('warning', 'Perhatian', 'Isi nomor Berita Acara terlebih dahulu.'); return null; }
    const tgl = d.getElementById('bastTanggalInput')?.value || new Date().toISOString().slice(0, 10);
    const tempat = (d.getElementById('bastTempatInput')?.value || 'Waikabubak').trim();
    const alamat = 'Waikabubak, Kabupaten Sumba Barat';
    const templateType = resolveBastTemplateType(items);
    const perlInput = (d.getElementById('bastPerlengkapanInput')?.value || '').trim();
    const perlengkapan = perlInput || ((templateType === 'kendaraan' || templateType === 'campuran')
      ? 'STNK, Surat Ketetapan Pajak Kendaraan Bermotor'
      : '');

    const mapAssetRow = (a, idx, itemJenis) => {
      const isKend = isKendaraanAsset(a);
      return {
        No: idx + 1,
        NamaBarang: a.nama_barang || a.model_jenis || '-',
        ModelJenis: a.model_jenis || a.nama_barang || '-',
        MerkType: a.merk_type || (isKend ? 'Kendaraan Roda ' + (a.roda || '4') : '-'),
        Warna: a.warna || '-',
        Tahun: a.tahun_pembuatan || a.tahunperolehan || '-',
        NoRangka: a.no_rangka || '-',
        NoMesin: a.no_mesin || '-',
        KodeBarang: a.kodebarang || '-',
        NoRegister: a.no_register || a.nomorinventaris || '-',
        NoPolisi: a.no_polisi || '-',
        Kondisi: a.kondisi || 'Baik',
        Harga: rupiah(a.nilaiperolehan),
        Keterangan: a.keterangan || a.nama_ruangan || '-',
        Roda: Number(a.roda) > 2 ? 4 : 2,
        _jenis: templateType,
        _itemTipe: itemJenis,
      };
    };

    const asets = items.map((a, i) => mapAssetRow(a, i, isKendaraanAsset(a) ? 'kendaraan' : 'umum'));
    const kendaraanList = items.filter(isKendaraanAsset).map((a, i) => mapAssetRow(a, i, 'kendaraan'));
    const umumList = items.filter((a) => !isKendaraanAsset(a)).map((a, i) => mapAssetRow(a, i, 'umum'));
    const firstRoda = Number((kendaraanList[0] && kendaraanList[0].Roda) || (items[0] && items[0].roda) || 4);

    return {
      pe: pe || { nama: '(Belum dipilih)', nip: '-', jabatan: '-' },
      ttd: ttd || { nama: '(Belum dipilih)', nip: '-', jabatan: '-' },
      nomor: nomor || '___/BAST-BMD/BAPPERIDA/' + new Date().getFullYear(),
      tgl, tempat, templateType,
      totalAset: asets.length,
      totalNilai: items.reduce((s, a) => s + (Number(a.nilaiperolehan) || 0), 0),
      tags: {
        Nomor: nomor || '___/BAST-BMD/BAPPERIDA/' + new Date().getFullYear(),
        HariTanggal: hariTanggal(tgl),
        Tempat: tempat,
        P1Nama: ttd?.nama || '(Pilih Pihak Pertama)', P1NIP: String(ttd?.nip || '-'), P1Jabatan: ttd?.jabatan || '-', P1Alamat: alamat,
        P2Nama: pe?.nama || '(Pilih Pihak Kedua)', P2NIP: String(pe?.nip || '-'), P2Jabatan: pe?.jabatan || '-', P2Alamat: alamat,
        JumlahUnit: jumlahUnit(asets.length),
        JumlahKendaraan: jumlahUnit(kendaraanList.length),
        JumlahUmum: jumlahUnit(umumList.length),
        RodaText: rodaText(firstRoda),
        Perlengkapan: perlengkapan,
        asets,
        kendaraan: kendaraanList,
        umum: umumList,
      },
    };
  }

  function buildBastPreviewHtml(built) {
    const t = built.tags;
    const isMix = built.templateType === 'campuran';
    const isKend = built.templateType === 'kendaraan';
    const judulSub = isKend
      ? 'SERAH TERIMA PEMEGANG KENDARAAN DINAS'
      : 'SERAH TERIMA PEMEGANG BARANG MILIK DAERAH';
    const kalimatSerah = isMix
      ? `Dengan ini <b>PIHAK PERTAMA</b> menyerahkan <b>${esc(t.JumlahKendaraan)}</b> unit kendaraan dinas dan <b>${esc(t.JumlahUmum)}</b> item barang inventaris milik Pemerintah Kabupaten Sumba Barat kepada <b>PIHAK KEDUA</b> sebagai pemegang kendaraan dan barang, dan <b>PIHAK KEDUA</b> menerima kendaraan dan barang tersebut dari <b>PIHAK PERTAMA</b> dalam keadaan BAIK untuk dipergunakan pada BAPPERIDA Kabupaten Sumba Barat.`
      : isKend
        ? `Dengan ini <b>PIHAK PERTAMA</b> menyerahkan <b>${esc(t.JumlahUnit)}</b> unit kendaraan dinas roda <b>${esc(t.RodaText)}</b> milik Pemerintah Kabupaten Sumba Barat kepada <b>PIHAK KEDUA</b> sebagai pemegang kendaraan dinas dan <b>PIHAK KEDUA</b> menerima kendaraan dinas tersebut dari <b>PIHAK PERTAMA</b> dalam keadaan BAIK untuk dipergunakan pada BAPPERIDA Kabupaten Sumba Barat.`
        : `Dengan ini <b>PIHAK PERTAMA</b> menyerahkan sebanyak <b>${esc(t.JumlahUnit)}</b> item barang inventaris milik Pemerintah Kabupaten Sumba Barat kepada <b>PIHAK KEDUA</b> sebagai pemegang barang dan <b>PIHAK KEDUA</b> menerima barang tersebut dari <b>PIHAK PERTAMA</b> dalam keadaan BAIK untuk dipergunakan pada BAPPERIDA Kabupaten Sumba Barat.`;

    const thStyle = 'border:1px solid #334155;padding:5px 6px;background:#f1f5f9;font-weight:700;text-align:center;font-size:11px;';
    const tdStyle = 'border:1px solid #cbd5e1;padding:5px 6px;font-size:11px;vertical-align:top;';

    const renderKendTable = (list) => `
      <div style="overflow-x:auto;margin-bottom:10px;">
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>
            <th style="${thStyle}">No</th><th style="${thStyle}">Model / Jenis</th><th style="${thStyle}">Merk / Type</th>
            <th style="${thStyle}">Warna</th><th style="${thStyle}">Tahun</th><th style="${thStyle}">No. Rangka</th>
            <th style="${thStyle}">No. Mesin</th><th style="${thStyle}">Kode Barang</th><th style="${thStyle}">No. Polisi</th>
          </tr></thead>
          <tbody>${list.length ? list.map((a) => `<tr>
            <td style="${tdStyle}text-align:center;">${a.No}</td>
            <td style="${tdStyle}">${esc(a.ModelJenis)}</td>
            <td style="${tdStyle}">${esc(a.MerkType)}</td>
            <td style="${tdStyle}text-align:center;">${esc(a.Warna)}</td>
            <td style="${tdStyle}text-align:center;">${esc(a.Tahun)}</td>
            <td style="${tdStyle}font-family:monospace;">${esc(a.NoRangka)}</td>
            <td style="${tdStyle}font-family:monospace;">${esc(a.NoMesin)}</td>
            <td style="${tdStyle}font-family:monospace;">${esc(a.KodeBarang)}</td>
            <td style="${tdStyle}text-align:center;font-weight:700;">${esc(a.NoPolisi)}</td>
          </tr>`).join('') : `<tr><td colspan="9" style="${tdStyle}text-align:center;color:#94a3b8;padding:12px;">Belum ada kendaraan dicentang.</td></tr>`}</tbody>
        </table>
      </div>`;

    const renderUmumTable = (list) => `
      <div style="overflow-x:auto;margin-bottom:10px;">
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>
            <th style="${thStyle}">No</th><th style="${thStyle}">Nama Barang</th><th style="${thStyle}">Merk / Type</th>
            <th style="${thStyle}">Kode Barang</th><th style="${thStyle}">Reg.</th><th style="${thStyle}">Tahun</th>
            <th style="${thStyle}">Kondisi</th><th style="${thStyle}">Harga (Rp)</th><th style="${thStyle}">Keterangan</th>
          </tr></thead>
          <tbody>${list.length ? list.map((a) => `<tr>
            <td style="${tdStyle}text-align:center;">${a.No}</td>
            <td style="${tdStyle}font-weight:600;">${esc(a.NamaBarang)}</td>
            <td style="${tdStyle}">${esc(a.MerkType)}</td>
            <td style="${tdStyle}font-family:monospace;">${esc(a.KodeBarang)}</td>
            <td style="${tdStyle}text-align:center;font-family:monospace;">${esc(a.NoRegister)}</td>
            <td style="${tdStyle}text-align:center;">${esc(a.Tahun)}</td>
            <td style="${tdStyle}text-align:center;">${esc(a.Kondisi)}</td>
            <td style="${tdStyle}text-align:right;font-family:monospace;">${esc(a.Harga)}</td>
            <td style="${tdStyle}">${esc(a.Keterangan)}</td>
          </tr>`).join('') : `<tr><td colspan="9" style="${tdStyle}text-align:center;color:#94a3b8;padding:12px;">Belum ada barang inventaris dicentang.</td></tr>`}</tbody>
        </table>
      </div>`;

    const tablesHtml = isMix
      ? `<p style="margin:6px 0 4px;font-weight:700;">A. Kendaraan Dinas</p>${renderKendTable(t.kendaraan || [])}
         <p style="margin:8px 0 4px;font-weight:700;">B. Barang Inventaris / Peralatan</p>${renderUmumTable(t.umum || [])}`
      : isKend
        ? renderKendTable(t.asets || [])
        : renderUmumTable(t.asets || []);

    return `
      <div style="font-family:'Times New Roman',Georgia,serif;color:#0f172a;line-height:1.5;font-size:13px;">
        <div style="text-align:center;border-bottom:3px double #0f172a;padding-bottom:8px;margin-bottom:14px;">
          <div style="font-size:13px;font-weight:700;letter-spacing:0.4px;">PEMERINTAH KABUPATEN SUMBA BARAT</div>
          <div style="font-size:15px;font-weight:800;letter-spacing:0.3px;">BADAN PERENCANAAN PEMBANGUNAN, RISET DAN INOVASI DAERAH</div>
          <div style="font-size:11px;">JALAN WEEKAROU NO. - TELP. 0387 ( 21124 ) W A I K A B U B A K</div>
        </div>
        <div style="text-align:center;margin-bottom:14px;">
          <div style="font-size:14px;font-weight:700;text-decoration:underline;">BERITA ACARA</div>
          <div style="font-size:13px;font-weight:700;">${judulSub}</div>
          <div style="font-size:12px;">Nomor : <b>${esc(t.Nomor)}</b></div>
        </div>
        <p style="margin:0 0 10px;text-align:justify;">${esc(t.HariTanggal)}</p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 6px 16px;font-size:12.5px;">
          <tr><td style="width:90px;padding:1px 0;">Nama</td><td style="width:14px;">:</td><td><b>${esc(t.P1Nama)}</b></td></tr>
          <tr><td style="padding:1px 0;">NIP</td><td>:</td><td>${esc(t.P1NIP)}</td></tr>
          <tr><td style="padding:1px 0;">Jabatan</td><td>:</td><td>${esc(t.P1Jabatan)}</td></tr>
          <tr><td style="padding:1px 0;">Alamat</td><td>:</td><td>${esc(t.P1Alamat)}</td></tr>
        </table>
        <p style="margin:0 0 10px;">Selanjutnya disebut <b>PIHAK PERTAMA</b></p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 6px 16px;font-size:12.5px;">
          <tr><td style="width:90px;padding:1px 0;">Nama</td><td style="width:14px;">:</td><td><b>${esc(t.P2Nama)}</b></td></tr>
          <tr><td style="padding:1px 0;">NIP</td><td>:</td><td>${esc(t.P2NIP)}</td></tr>
          <tr><td style="padding:1px 0;">Jabatan</td><td>:</td><td>${esc(t.P2Jabatan)}</td></tr>
          <tr><td style="padding:1px 0;">Alamat</td><td>:</td><td>${esc(t.P2Alamat)}</td></tr>
        </table>
        <p style="margin:0 0 10px;">Selanjutnya disebut <b>PIHAK KEDUA</b></p>
        <p style="margin:0 0 8px;text-align:justify;">${kalimatSerah}</p>
        <p style="margin:0 0 6px;">Adapun identitas barang tersebut adalah sebagai berikut :</p>
        ${tablesHtml}
        ${t.Perlengkapan ? `<p style="margin:0 0 4px;">Dengan rincian perlengkapan barang : <b>${esc(t.Perlengkapan)}</b></p>` : ''}
        <ol style="margin:6px 0 10px 18px;padding:0;text-align:justify;font-size:12.5px;">
          <li>PIHAK KEDUA bertanggung jawab atas barang beserta perlengkapannya dengan seluruh risiko yang melekat pada barang tersebut.</li>
          <li>PIHAK KEDUA bersedia dan wajib mengembalikan barang dimaksud pada saat berakhirnya jangka waktu penggunaan atau berakhirnya masa jabatan.</li>
          <li>Kehilangan barang sebagai akibat dari kesalahan atau kelalaian atau penyimpangan dari ketentuan, menjadi tanggung jawab PIHAK KEDUA dengan sanksi sesuai ketentuan peraturan perundang-undangan.</li>
        </ol>
        <p style="margin:0 0 18px;">Demikian Berita Acara ini dibuat di ${esc(t.Tempat)} untuk dipergunakan sebagaimana mestinya.</p>
        <table style="width:100%;border-collapse:collapse;text-align:center;font-size:12.5px;margin-top:8px;">
          <tr>
            <td style="width:50%;">PIHAK PERTAMA,</td>
            <td style="width:50%;">PIHAK KEDUA,</td>
          </tr>
          <tr><td style="height:56px;"></td><td></td></tr>
          <tr>
            <td><b><u>${esc(t.P1Nama)}</u></b><br/>NIP. ${esc(t.P1NIP)}</td>
            <td><b><u>${esc(t.P2Nama)}</u></b><br/>NIP. ${esc(t.P2NIP)}</td>
          </tr>
        </table>
      </div>
    `;
  }

  function renderBastPreview() {
    const body = d.getElementById('bastLivePreviewBody');
    const wrap = d.getElementById('bastLivePreviewWrap');
    if (!body || !wrap || wrap.classList.contains('hidden')) return;
    const built = buildBastTags(true);
    if (!built) return;
    body.innerHTML = buildBastPreviewHtml(built);
  }

  function toggleBastPreview(forceOpen) {
    const wrap = d.getElementById('bastLivePreviewWrap');
    if (!wrap) return;
    const open = typeof forceOpen === 'boolean' ? forceOpen : wrap.classList.contains('hidden');
    wrap.classList.toggle('hidden', !open);
    const btnLbl = d.getElementById('bastPreviewToggleLabel');
    if (btnLbl) btnLbl.textContent = open ? 'Tutup Pratinjau' : 'Pratinjau BAST';
    if (open) {
      renderBastPreview();
      wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function printBastPreview() {
    const built = buildBastTags(true);
    if (!built) return;
    const win = w.open('', '_blank', 'width=900,height=720');
    if (!win) { notify('warning', 'Pop-up Diblokir', 'Izinkan pop-up browser untuk mencetak pratinjau BAST.'); return; }
    win.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>BAST ${esc(built.nomor)}</title>
      <style>@page{size:A4 portrait;margin:18mm 18mm;}body{margin:0;padding:16px;background:#fff;}</style>
      </head><body>${buildBastPreviewHtml(built)}<script>window.onload=()=>setTimeout(()=>window.print(),250);</script></body></html>`);
    win.document.close();
  }

  async function renderAndDownloadDocx(tags, filename, templateType = 'kendaraan') {
    if (!w.PizZip || !w.docxtemplater) {
      notify('error', 'Library Belum Siap', 'PizZip / docxtemplater belum dimuat. Muat ulang halaman.');
      return false;
    }
    try {
      const tplUrl = templateType === 'campuran'
        ? '/bast_campuran_template.docx'
        : templateType === 'umum'
          ? '/bast_umum_template.docx'
          : '/bast_template.docx';
      const tp = await fetch(tplUrl, { cache: 'no-cache' });
      if (!tp.ok) throw new Error(`Template BAST (${tplUrl}) tidak ditemukan (HTTP ${tp.status})`);
      const buf = await tp.arrayBuffer();
      const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4B) {
        throw new Error(`Template BAST (${tplUrl}) tidak valid atau bukan file .docx. Muat ulang halaman atau hubungi admin.`);
      }
      const zip = new w.PizZip(buf);
      const Docx = w.docxtemplater.default || w.docxtemplater;
      const doc = new Docx(zip, { delimiters: { start: '{', end: '}' }, paragraphLoop: true, linebreaks: true });
      doc.render(tags);
      const blob = doc.getZip().generate({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        compression: 'DEFLATE',
      });
      const url = URL.createObjectURL(blob);
      const a = d.createElement('a');
      a.href = url;
      a.download = filename || 'BAST.docx';
      d.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
      return true;
    } catch (e) {
      console.error('[AsetBastKir] render docx error:', e);
      notify('error', 'Gagal Membuat BAST', e?.message || 'Terjadi kesalahan saat merender template .docx.');
      return false;
    }
  }

  async function downloadBastDocx(saveArchive) {
    const built = buildBastTags(false);
    if (!built) return;
    if (saveArchive) {
      try {
        const inst = localStorage.getItem('MY_INSTANSI') || 'bapperida';
        const payload = {
          id: null,
          nomor: built.nomor,
          instansi_id: inst,
          pegawai_id: built.pe.id,
          pegawai_nama: built.pe.nama || '',
          pegawai_nip: built.pe.nip || '',
          pegawai_jabatan: built.pe.jabatan || '',
          pegawai_alamat: 'Waikabubak, Kabupaten Sumba Barat',
          penandatangan_id: built.ttd.id,
          penandatangan_nama: built.ttd.nama || '',
          penandatangan_nip: built.ttd.nip || '',
          penandatangan_jabatan: built.ttd.jabatan || '',
          penandatangan_alamat: 'Waikabubak, Kabupaten Sumba Barat',
          tanggal: new Date(built.tgl + 'T00:00:00Z').toISOString(),
          hari_tanggal: built.tags.HariTanggal,
          tempat: built.tempat,
          daftar_aset: built.tags.asets,
          total_aset: built.totalAset,
          total_nilai: built.totalNilai,
          createdby: localStorage.getItem('MY_NIP') || null,
        };
        const r = await fetch('/api/simapo/bast-save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
        await loadHistory();
      } catch (e) {
        notify('error', 'Gagal Mengarsipkan BAST', e?.message || 'Koneksi terganggu.');
        return;
      }
    }
    const suffix = built.templateType === 'campuran'
      ? 'Campuran'
      : built.templateType === 'umum'
        ? 'BMD'
        : 'Kendaraan';
    const labelJenis = built.templateType === 'campuran'
      ? 'Campuran'
      : built.templateType === 'umum'
        ? 'Peralatan/BMD'
        : 'Kendaraan';
    const fname = `BAST_${suffix}_` + built.nomor.replace(/[^A-Za-z0-9._-]/g, '_') + '.docx';
    const ok = await renderAndDownloadDocx(built.tags, fname, built.templateType);
    if (ok && saveArchive) notify('success', 'BAST Diarsipkan & Diunduh', `Nomor ${built.nomor} (${labelJenis}) berhasil dibuat.`);
  }

  async function redownloadHistory(idx) {
    const h = _history[idx];
    if (!h) return;
    let daftar = [];
    try { daftar = Array.isArray(h.daftar_aset) ? h.daftar_aset : JSON.parse(h.daftar_aset || '[]'); } catch { daftar = []; }
    const first = daftar[0] || {};
    const templateType = first._jenis === 'campuran'
      ? 'campuran'
      : first._jenis === 'umum'
        ? 'umum'
        : first._jenis === 'kendaraan'
          ? 'kendaraan'
          : (first.NoPolisi && first.NoPolisi !== '-' ? 'kendaraan' : (first.NamaBarang ? 'umum' : 'kendaraan'));
    const kendList = daftar.filter((x) => x._itemTipe === 'kendaraan' || (x.NoPolisi && x.NoPolisi !== '-')).map((x, i) => ({ ...x, No: i + 1 }));
    const umumList = daftar.filter((x) => !(x._itemTipe === 'kendaraan' || (x.NoPolisi && x.NoPolisi !== '-'))).map((x, i) => ({ ...x, No: i + 1 }));
    const firstRoda = Number((kendList[0] && kendList[0].Roda) || first.Roda || 4);
    const tglIso = String(h.tanggal || h.createdat || '').slice(0, 10);
    const alamat = 'Waikabubak, Kabupaten Sumba Barat';
    const tags = {
      Nomor: h.nomor || '-',
      HariTanggal: h.hari_tanggal || hariTanggal(tglIso),
      Tempat: h.tempat || 'Waikabubak',
      P1Nama: h.penandatangan_nama || '', P1NIP: String(h.penandatangan_nip || ''), P1Jabatan: h.penandatangan_jabatan || '', P1Alamat: h.penandatangan_alamat || alamat,
      P2Nama: h.pegawai_nama || '', P2NIP: String(h.pegawai_nip || ''), P2Jabatan: h.pegawai_jabatan || '', P2Alamat: h.pegawai_alamat || alamat,
      JumlahUnit: jumlahUnit(daftar.length || Number(h.total_aset) || 0),
      JumlahKendaraan: jumlahUnit(kendList.length),
      JumlahUmum: jumlahUnit(umumList.length),
      RodaText: rodaText(firstRoda),
      Perlengkapan: (templateType === 'kendaraan' || templateType === 'campuran')
        ? 'STNK, Surat Ketetapan Pajak Kendaraan Bermotor'
        : '',
      asets: daftar,
      kendaraan: kendList,
      umum: umumList,
    };
    const fname = 'BAST_' + String(h.nomor || 'arsip').replace(/[^A-Za-z0-9._-]/g, '_') + '.docx';
    await renderAndDownloadDocx(tags, fname, templateType);
  }

  function renderHistoryTable() {
    const tbody = d.getElementById('bastKirHistoryBody');
    if (!tbody) return;
    if (!_history.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">Belum ada arsip Berita Acara Serah Terima (BAST).</td></tr>';
      return;
    }
    tbody.innerHTML = _history.slice(0, 25).map((b, i) => `
      <tr class="border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
        <td class="px-4 py-2.5 font-mono tabular-nums text-xs font-bold text-[#2563eb] whitespace-nowrap">${esc(b.nomor || '-')}</td>
        <td class="px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-white">${esc(b.pegawai_nama || '-')}<div class="text-[10.5px] font-mono text-slate-400">${esc(b.pegawai_nip || '')}</div></td>
        <td class="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(String(b.tanggal || b.createdat || '-').slice(0, 10))}</td>
        <td class="px-4 py-2.5 font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200 text-right whitespace-nowrap">${esc(b.total_aset || 0)} unit • Rp ${rupiah(b.total_nilai)}</td>
        <td class="px-4 py-2.5 text-right whitespace-nowrap">
          <button type="button" onclick="window.AsetBastKir?.redownloadHistory(${i})" class="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-[#2563eb] dark:text-blue-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
            <span class="material-symbols-outlined text-[14px]">download</span>
            <span>DOCX</span>
          </button>
        </td>
      </tr>
    `).join('');
  }

  /* ── KIR RUANGAN (KARTU INVENTARIS RUANGAN — CETAK A4 LANDSCAPE) ───────── */
  function renderKirRuanganGrid() {
    const grid = d.getElementById('kirRuanganGrid');
    if (!grid) return;
    const rooms = _data.ruangan || [];
    const asets = _data.aset || [];
    if (!rooms.length) {
      grid.innerHTML = '<div class="col-span-full py-8 text-center text-xs text-slate-400">Belum ada ruangan KIR terdaftar. Tambahkan ruangan di tab Pengaturan.</div>';
      return;
    }
    grid.innerHTML = rooms.map((r) => {
      const list = asets.filter((a) => String(a.ruangan_id || '') === String(r.id));
      let baik = 0, kb = 0, rb = 0, total = 0;
      list.forEach((a) => {
        if (/kurang baik/i.test(a.kondisi || '')) kb++;
        else if (/rusak/i.test(a.kondisi || '')) rb++;
        else baik++;
        total += Number(a.nilaiperolehan) || 0;
      });
      return `
        <div class="p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/70 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="text-sm font-bold text-slate-900 dark:text-white truncate">${esc(r.nama || '-')}</div>
                <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400">${esc(r.kode || 'Tanpa kode')} • PJ: ${esc(r.penanggung_nama || 'Belum diatur')}</div>
              </div>
              <span class="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#2563eb] dark:text-blue-300 font-mono tabular-nums text-[11px] font-bold shrink-0">${list.length} unit</span>
            </div>
            <div class="mt-2.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
              <span>Baik ${baik} • KB ${kb} • RB ${rb}</span>
              <span class="font-bold text-slate-900 dark:text-white">Rp ${rupiah(total)}</span>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="window.AsetBastKir?.cetakKirRuangan('${esc(r.id)}')" class="flex-1 h-9 px-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs">
              <span class="material-symbols-outlined text-[16px]">print</span>
              <span>Cetak KIR Ruangan</span>
            </button>
            <button type="button" onclick="window.AsetBastKir?.aturPjRuangan('${esc(r.id)}')" class="h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer" title="Atur Penanggung Jawab Ruangan">
              <span class="material-symbols-outlined text-[15px]">person</span>
              <span>PJ</span>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  function cetakKirRuangan(rid) {
    if (!rid) return;
    const ruang = (_data.ruangan || []).find((x) => String(x.id) === String(rid));
    const asets = (_data.aset || []).filter((a) => String(a.ruangan_id || '') === String(rid));
    if (!asets.length) {
      notify('warning', 'Ruangan Kosong', 'Tidak ada aset BMD yang tercatat di ruangan ini.');
      return;
    }

    const KOP = {
      provinsi: 'Nusa Tenggara Timur',
      kabupaten: 'Sumba Barat',
      kota: 'Waikabubak',
      opd: 'Badan Perencanaan Pembangunan, Riset dan Inovasi Daerah (BAPPERIDA)',
    };
    const kepala = (_data.pegawai || []).find((p) => /^Kepala Badan|^Kepala Dinas|^Inspektur/i.test(String(p.jabatan || '').trim()))
      || (_data.penandatangan || [])[0] || null;
    const pj = (ruang && ruang.penanggung_nama)
      ? { nama: ruang.penanggung_nama, nip: ruang.penanggung_nip || '' }
      : { nama: '', nip: '' };
    const tgl = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

    let nBaik = 0, nKb = 0, nRb = 0, total = 0;
    const rows = asets.map((a, i) => {
      const kd = /kurang baik/i.test(a.kondisi || '') ? 'Kurang Baik'
        : /rusak/i.test(a.kondisi || '') ? 'Rusak Berat' : 'Baik';
      if (kd === 'Kurang Baik') nKb++; else if (kd === 'Rusak Berat') nRb++; else nBaik++;
      const nilai = Number(a.nilaiperolehan) || 0;
      total += nilai;
      return `<tr>
        <td style="text-align:center;">${i + 1}</td>
        <td>${esc(a.nama_barang || '-')}</td>
        <td>${esc(a.merk_type || a.model_jenis || '')}</td>
        <td>${esc(a.ukuran || a.no_polisi || '')}</td>
        <td>${esc(a.bahan || '')}</td>
        <td style="text-align:center;">${esc(a.tahunperolehan || a.tahun_pembuatan || '')}</td>
        <td style="text-align:center;">${esc(a.kodebarang || '')}</td>
        <td style="text-align:center;">${esc(a.no_register || '')}</td>
        <td style="text-align:center;">1</td>
        <td style="text-align:right;">${rupiah(nilai)}</td>
        <td style="text-align:center;">${kd === 'Baik' ? '1' : ''}</td>
        <td style="text-align:center;">${kd === 'Kurang Baik' ? '1' : ''}</td>
        <td style="text-align:center;">${kd === 'Rusak Berat' ? '1' : ''}</td>
        <td>${esc(a.keterangan || '')}</td>
      </tr>`;
    }).join('');

    const ttdKiri = `Mengetahui,<br>${esc(kepala ? (kepala.jabatan || 'Kepala Badan') : 'Kepala Badan')}<div style="height:48px"></div><b><u>${esc(kepala ? kepala.nama : '...............................')}</u></b>${kepala && kepala.nip ? '<br>NIP. ' + esc(kepala.nip) : ''}`;
    const ttdKanan = `${esc(KOP.kota)}, ${tgl}<br>Penanggung Jawab Ruangan<div style="height:48px"></div><b><u>${esc(pj.nama || '...............................')}</u></b>${pj.nip ? '<br>NIP. ' + esc(pj.nip) : ''}`;

    const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>KIR - ${esc(ruang?.nama || '')}</title>
      <style>
        @page{size:A4 landscape;margin:10mm;}
        body{font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#000;margin:0;padding:10px;}
        .kop{text-align:center;margin-bottom:8px;}.kop div{font-size:11px;font-weight:bold;}
        .kop h1{font-size:13px;margin:2px 0 0;text-transform:uppercase;}
        .info{margin:0 0 6px;font-size:10px;}.info b{display:inline-block;min-width:120px;}
        table{width:100%;border-collapse:collapse;font-size:9px;}
        th,td{border:1px solid #000;padding:2px 4px;}
        th{background:#f0f0f0;font-size:8.5px;}
        .ttd{margin-top:36px;display:flex;justify-content:space-between;font-size:10px;}
        .ttd>div{width:46%;text-align:center;}
        .print-btn{position:fixed;top:10px;right:12px;padding:7px 14px;background:#2563eb;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer;font-size:11px;}
        @media print{.print-btn{display:none;}body{padding:0;}}
      </style></head><body>
      <button class="print-btn" onclick="window.print()">Cetak KIR (A4 Landscape)</button>
      <div class="kop">
        <div>PEMERINTAH KABUPATEN ${esc(KOP.kabupaten.toUpperCase())}</div>
        <div>${esc(KOP.opd.toUpperCase())}</div>
        <h1>KARTU INVENTARIS RUANGAN (KIR)</h1>
      </div>
      <div class="info">
        <div><b>Provinsi</b> : ${esc(KOP.provinsi)}</div>
        <div><b>Kabupaten / Kota</b> : ${esc(KOP.kabupaten)}</div>
        <div><b>OPD / Unit</b> : ${esc(KOP.opd)}</div>
        <div><b>Ruangan</b> : <b>${esc(ruang?.nama || '-')}</b>${ruang?.kode ? ' (kode ' + esc(ruang.kode) + ')' : ''}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th rowspan="2">No</th><th rowspan="2">Nama Barang</th><th rowspan="2">Merk / Model</th>
            <th rowspan="2">No. Seri / Ukuran</th><th rowspan="2">Bahan</th><th rowspan="2">Tahun</th>
            <th rowspan="2">Kode Barang</th><th rowspan="2">No. Register</th><th rowspan="2">Jumlah</th>
            <th rowspan="2">Harga Perolehan (Rp)</th>
            <th colspan="3" style="text-align:center;">Keadaan Barang</th><th rowspan="2">Keterangan</th>
          </tr>
          <tr><th>Baik</th><th>Kurang Baik</th><th>Rusak Berat</th></tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <th colspan="8" style="text-align:right;">JUMLAH</th>
            <th style="text-align:center;">${asets.length}</th>
            <th style="text-align:right;">${rupiah(total)}</th>
            <th style="text-align:center;">${nBaik}</th>
            <th style="text-align:center;">${nKb}</th>
            <th style="text-align:center;">${nRb}</th>
            <th></th>
          </tr>
        </tfoot>
      </table>
      <div class="ttd"><div>${ttdKiri}</div><div>${ttdKanan}</div></div>
      </body></html>`;

    const win = w.open('', '_blank', 'width=1120,height=760');
    if (!win) { notify('warning', 'Pop-up Diblokir', 'Izinkan pop-up untuk mencetak KIR Ruangan.'); return; }
    win.document.write(html);
    win.document.close();
  }

  async function aturPjRuangan(rid) {
    const r = (_data.ruangan || []).find((x) => String(x.id) === String(rid));
    if (!r || !w.Swal) return;
    const opts = '<option value="">— Kosongkan PJ —</option>' + (_data.pegawai || []).map((p) =>
      `<option value="${esc(p.id)}" ${String(p.id) === String(r.penanggung_id || '') ? 'selected' : ''}>${esc(p.nama)} (${esc(p.nip || '-')})</option>`
    ).join('');
    const res = await w.Swal.fire({
      title: `Penanggung Jawab Ruangan`,
      width: 480,
      html: `
        <div class="text-left space-y-2.5 text-xs pt-1">
          <div class="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
            <div class="font-bold text-slate-900 dark:text-white">${esc(r.nama || '-')}</div>
            <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400">Kode: ${esc(r.kode || '-')} • PJ saat ini: ${esc(r.penanggung_nama || 'Belum diatur')}</div>
          </div>
          <div>
            <label for="swalKirPjSel" class="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">Pilih Pegawai Penanggung Jawab (PJ)</label>
            <select id="swalKirPjSel" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${opts}</select>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Simpan PJ',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      didOpen: (el) => {
        const sel = el.querySelector('#swalKirPjSel');
        if (sel && w.StitchPicker) {
          w.StitchPicker.enhanceSelect?.(sel, { searchable: true, placeholder: '— Pilih Penanggung Jawab —' });
          w.StitchPicker.refresh?.(sel);
        }
      },
      willClose: () => { w.StitchPicker?.closeAll?.(); },
      preConfirm: () => d.getElementById('swalKirPjSel')?.value || '',
    });
    if (!res.isConfirmed) return;
    const picked = (_data.pegawai || []).find((p) => String(p.id) === String(res.value || ''));
    try {
      const resp = await fetch('/api/simapo/bast-ruangan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: r.id,
          nama: r.nama,
          kode: r.kode || '',
          penanggung_id: res.value || null,
          penanggung_nama: picked ? (picked.nama || '') : '',
          penanggung_nip: picked ? (picked.nip || '') : '',
        }),
      });
      const j = await resp.json().catch(() => ({}));
      if (!resp.ok || j.ok === false) throw new Error(j.message || `HTTP ${resp.status}`);
      await load(true);
      notify('success', 'Tersimpan', 'Penanggung jawab ruangan diperbarui.');
    } catch (e) {
      notify('error', 'Gagal', e?.message || 'Tidak dapat menyimpan PJ ruangan.');
    }
  }

  async function loadHistory() {
    try {
      const r = await fetch('/api/simapo/bast-history');
      const j = await r.json().catch(() => ({}));
      _history = Array.isArray(j.data) ? j.data : [];
    } catch (_) {
      _history = [];
    }
    renderHistoryTable();
  }

  async function load(force = false) {
    if (force || !_data.pegawai.length) {
      try {
        const r = await fetch('/api/simapo/bast-list');
        const j = await r.json().catch(() => ({}));
        if (j.ok && j.data) _data = j.data;
      } catch (_) {}
    }
    await loadHistory();
    populateSelects();
    const jenisSel = d.getElementById('bastJenisSelect');
    if (jenisSel) {
      jenisSel.value = 'auto';
      refreshPickersIn(d.getElementById('asetPanelBastKir'));
    }
    renderBastAsetList();
    renderKirRuanganGrid();
  }

  w.AsetBastKir = {
    load,
    onPegawaiChange,
    toggleAset,
    openWithAssets,
    clearCustomSelection,
    updateBastSummary,
    renderBastPreview,
    toggleBastPreview,
    printBastPreview,
    suggestNomorBast,
    downloadBastDocx,
    redownloadHistory,
    cetakKirRuangan,
    aturPjRuangan,
  };
})(window, document);
