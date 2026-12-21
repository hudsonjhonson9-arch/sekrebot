/* Stitch Manajemen Aset — Tab Router, Real CRUD, Pemeliharaan, Tiket/Pinjam, & Pengaturan SIMAPO */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  let _activeTab = 'inventaris';
  let _bastData = { pegawai: [], ruangan: [], aset: [] };
  let _barangList = [];
  let _kategoriList = [];

  const TABS = ['inventaris', 'bast-kir', 'pemeliharaan', 'tiket-pinjam', 'laporan-permen47', 'pengaturan'];
  const CRUMBS = {
    inventaris: 'Inventaris & Aset • Daftar KIR',
    'bast-kir': 'Inventaris & Aset • Berita Acara (BAST) & KIR Ruangan',
    pemeliharaan: 'Inventaris & Aset • Kartu Pemeliharaan',
    'tiket-pinjam': 'Inventaris & Aset • Tiket & Peminjaman',
    'laporan-permen47': 'Inventaris & Aset • Laporan Barang Permen 47',
    pengaturan: 'Inventaris & Aset • Pengaturan SIMAPO',
  };

  function resolveTab() {
    const h = String(w.location.hash || '').replace(/^#/, '').toLowerCase();
    if (TABS.includes(h)) return h;
    try {
      const saved = String(localStorage.getItem('stitch_aset_last_tab') || '').toLowerCase();
      if (TABS.includes(saved)) return saved;
    } catch (_) {}
    return 'inventaris';
  }

  function togglePanel(id, show) {
    const el = d.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  }

  function refreshPickers(root) {
    if (!root || !w.StitchPicker) return;
    root.querySelectorAll('select').forEach((s) => {
      w.StitchPicker.enhanceSelect?.(s);
      w.StitchPicker.refresh?.(s);
    });
    root.querySelectorAll('input[type="date"]').forEach((i) => w.StitchPicker.enhanceDate?.(i));
  }

  function switchTab(tab, updateHash = true) {
    const next = TABS.includes(tab) ? tab : 'inventaris';
    _activeTab = next;
    try { localStorage.setItem('stitch_aset_last_tab', next); } catch (_) {}
    if (updateHash && w.location.hash !== '#' + next) {
      try { w.history.replaceState(null, '', '#' + next); } catch (_) { w.location.hash = next; }
      w.dispatchEvent(new HashChangeEvent('hashchange'));
    }

    togglePanel('asetPanelInventaris', next === 'inventaris');
    togglePanel('asetPanelBastKir', next === 'bast-kir');
    togglePanel('asetPanelPemeliharaan', next === 'pemeliharaan');
    togglePanel('asetPanelTiketPinjam', next === 'tiket-pinjam');
    togglePanel('asetPanelLaporanPermen47', next === 'laporan-permen47');
    togglePanel('asetPanelPengaturan', next === 'pengaturan');

    d.querySelectorAll('[data-aset-tab-btn]').forEach((btn) => {
      const act = btn.dataset.asetTabBtn === next;
      btn.className = act
        ? 'inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2563eb] text-white text-xs font-bold shadow-sm transition-all cursor-pointer'
        : 'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface text-xs font-semibold transition-all cursor-pointer';
    });

    const crumb = d.getElementById('asetBreadcrumbTitle');
    if (crumb) crumb.textContent = CRUMBS[next];

    if (next === 'bast-kir') w.AsetBastKir?.load();
    if (next === 'pemeliharaan') loadPemeliharaan();
    if (next === 'tiket-pinjam') { loadTiketList(); loadPinjamFullTable(); }
    if (next === 'laporan-permen47') loadLaporanPermen47();
    if (next === 'pengaturan') loadPengaturanAll();
  }

  function formatRp(n) {
    return 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');
  }

  /* ── REAL QR CODE RENDERER FOR STIKER KIR ─────────────────────────────── */
  function renderStickerQr(codeText) {
    const box = d.getElementById('asetStickerQrBox');
    if (!box) return;
    const text = String(codeText || 'SIMAPO-KIR');
    if (typeof w.QRCode === 'function') {
      box.innerHTML = '';
      try {
        new w.QRCode(box, {
          text,
          width: 72,
          height: 72,
          colorDark: '#0f172a',
          colorLight: '#ffffff',
          correctLevel: w.QRCode.CorrectLevel ? w.QRCode.CorrectLevel.M : 0,
        });
        return;
      } catch (_) {}
    }
  }

  /* ── TAMBAH ASET / KIB BARU (REAL POST /api/simapo/bast-import-unit) ──── */
  async function openTambahAsetModal() {
    const m = d.getElementById('modalTambahAsetUnit');
    if (!m) return;
    const yr = String(new Date().getFullYear());
    m.querySelectorAll('input, select').forEach((el) => {
      const k = el.dataset.asetAddField;
      if (k === 'tahunperolehan' || k === 'tahun_pembuatan') el.value = yr;
      else if (k === 'satuan') el.value = 'Unit';
      else if (k === 'kondisi') el.value = 'Baik';
      else el.value = '';
    });
    m.classList.remove('hidden');
    m.classList.add('flex');
    await ensureBastData();
    const pegSel = d.getElementById('asetAddPegawai');
    if (pegSel) {
      pegSel.innerHTML = '<option value="">— Tanpa Pemegang (Gudang / Umum) —</option>' +
        (_bastData.pegawai || []).map((p) => `<option value="${esc(p.id)}">${esc(p.nama)} (${esc(p.nip || '-')})</option>`).join('');
    }
    const ruangSel = d.getElementById('asetAddRuangan');
    if (ruangSel) {
      ruangSel.innerHTML = '<option value="">— Tanpa Ruangan —</option>' +
        (_bastData.ruangan || []).map((r) => `<option value="${esc(r.id)}">${esc(r.nama)}</option>`).join('');
    }
    refreshPickers(m);
  }

  function closeTambahAsetModal() {
    const m = d.getElementById('modalTambahAsetUnit');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }

  async function submitTambahAset(btnEl) {
    const m = d.getElementById('modalTambahAsetUnit');
    if (!m) return;
    const v = (k) => (m.querySelector(`[data-aset-add-field="${k}"]`)?.value || '').trim();
    const payload = {
      nama: v('nama'),
      kodebarang: v('kodebarang'),
      nomorinventaris: v('nomorinventaris'),
      no_register: v('no_register'),
      kondisi: v('kondisi') || 'Baik',
      satuan: v('satuan') || 'Unit',
      tahunperolehan: v('tahunperolehan') || String(new Date().getFullYear()),
      tahun_pembuatan: v('tahun_pembuatan') || v('tahunperolehan') || String(new Date().getFullYear()),
      nilaiperolehan: Number(v('nilaiperolehan') || 0),
      merk_type: v('merk_type'),
      model_jenis: v('model_jenis'),
      ukuran: v('ukuran'),
      bahan: v('bahan'),
      warna: v('warna'),
      keterangan: v('keterangan'),
      pegawai_id: v('pegawai_id'),
      ruangan_id: v('ruangan_id'),
      roda: v('roda'),
      no_polisi: v('no_polisi'),
      no_rangka: v('no_rangka'),
      no_mesin: v('no_mesin'),
    };

    if (!payload.nama || !payload.kodebarang) {
      if (w.Swal) w.Swal.fire('Perhatian', 'Nama barang dan kode barang wajib diisi.', 'warning');
      return;
    }

    const orig = btnEl ? btnEl.innerHTML : '';
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Menyimpan...'; }
    try {
      const r = await fetch('/api/simapo/bast-import-unit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      closeTambahAsetModal();
      if (w.Swal) w.Swal.fire({ icon: 'success', title: 'Unit Aset Ditambahkan', text: `"${payload.nama}" berhasil dicatat lengkap dan siap untuk BAST / KIR.` });
      if (typeof w.loadRealAsetData === 'function') w.loadRealAsetData();
      if (w.BastKir && typeof w.BastKir.load === 'function') w.BastKir.load(true);
    } catch (err) {
      if (w.Swal) w.Swal.fire({ icon: 'error', title: 'Gagal Menambah Aset', text: err?.message || 'Koneksi terganggu.' });
    } finally {
      if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = orig; }
    }
  }

  /* ── EDIT / ASSIGN UNIT ASET (POST /api/simapo/bast-assign — LENGKAP BAST & KIR) ── */
  async function openAssignUnitModal(asset) {
    if (!asset || !w.Swal) return;
    await ensureBastData();
    const ruangOpts = ['<option value="">— Tanpa Ruangan —</option>']
      .concat((_bastData.ruangan || []).map((r) => `<option value="${esc(r.id)}" ${String(r.id) === String(asset.ruangan_id || '') ? 'selected' : ''}>${esc(r.nama)}</option>`))
      .join('');
    const pegOpts = ['<option value="">— Inventaris Umum / Tanpa Pemegang —</option>']
      .concat((_bastData.pegawai || []).map((p) => `<option value="${esc(p.id)}" ${String(p.id) === String(asset.pegawai_id || '') ? 'selected' : ''}>${esc(p.nama)} (${esc(p.nip || '-')})</option>`))
      .join('');
    const isKend = !!(asset.no_polisi || asset.no_rangka || asset.no_mesin || /kendaraan|motor|mobil/i.test(`${asset.nama_barang || ''} ${asset.model_jenis || ''}`));

    const swalRes = await w.Swal.fire({
      title: `Edit Detail & Pemegang: ${esc(asset.nama_barang || 'Aset')}`,
      width: 860,
      html: `
        <div class="text-left space-y-3 text-xs max-h-[68vh] overflow-y-auto pr-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nomor Inventaris</label>
              <input id="swAsInv" type="text" value="${esc(asset.nomorinventaris || '')}" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">No. Register (KIR)</label>
              <input id="swAsReg" type="text" value="${esc(asset.no_register || '')}" placeholder="0001" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Tahun Perolehan</label>
              <input id="swAsTahun" type="number" value="${esc(asset.tahunperolehan || '')}" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nilai Perolehan (Rp)</label>
              <input id="swAsNilai" type="number" value="${esc(asset.nilaiperolehan || '')}" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Pemegang / PJ ASN (Pihak Kedua BAST)</label>
              <select id="swAsPeg" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${pegOpts}</select>
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Lokasi Ruangan (KIR)</label>
              <select id="swAsRuang" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${ruangOpts}</select>
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Kondisi Fisik</label>
              <select id="swAsKondisi" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                <option value="Baik" ${/baik/i.test(asset.kondisi || '') && !/kurang/i.test(asset.kondisi || '') ? 'selected' : ''}>Baik</option>
                <option value="Kurang Baik" ${/kurang/i.test(asset.kondisi || '') ? 'selected' : ''}>Kurang Baik</option>
                <option value="Rusak Berat" ${/rusak/i.test(asset.kondisi || '') ? 'selected' : ''}>Rusak Berat</option>
              </select>
            </div>
          </div>

          <div class="pt-2 border-t border-slate-200/70 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Merk / Tipe (BAST)</label>
              <input id="swAsMerk" type="text" value="${esc(asset.merk_type || '')}" placeholder="ASUS / Toyota / Canon" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Model / Jenis</label>
              <input id="swAsModel" type="text" value="${esc(asset.model_jenis || '')}" placeholder="Laptop / Mini Bus / Meja" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">No. Seri / Ukuran (KIR)</label>
              <input id="swAsUkuran" type="text" value="${esc(asset.ukuran || '')}" placeholder="Serial Number / Ukuran" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Bahan (KIR)</label>
              <input id="swAsBahan" type="text" value="${esc(asset.bahan || '')}" placeholder="Logam / Kayu / Plastik" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Warna</label>
              <input id="swAsWarna" type="text" value="${esc(asset.warna || '')}" placeholder="Hitam / Silver / Putih" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Tahun Pembuatan (BAST)</label>
              <input id="swAsThBuat" type="text" value="${esc(asset.tahun_pembuatan || asset.tahunperolehan || '')}" placeholder="2026" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Keterangan</label>
              <input id="swAsKet" type="text" value="${esc(asset.keterangan || '')}" placeholder="Catatan tambahan unit" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
          </div>

          <details ${isKend ? 'open' : ''} class="pt-2 border-t border-slate-200/70 dark:border-slate-700">
            <summary class="text-[11px] font-extrabold uppercase tracking-wider text-blue-600 cursor-pointer select-none">Data Kendaraan Dinas (BAST Kendaraan)</summary>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2">
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Roda</label>
                <select id="swAsRoda" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                  <option value="" ${!asset.roda ? 'selected' : ''}>— Pilih Roda —</option>
                  <option value="2" ${String(asset.roda) === '2' ? 'selected' : ''}>Roda 2</option>
                  <option value="4" ${String(asset.roda) === '4' ? 'selected' : ''}>Roda 4</option>
                  <option value="6" ${String(asset.roda) === '6' ? 'selected' : ''}>Roda 6</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nomor Polisi</label>
                <input id="swAsNopol" type="text" value="${esc(asset.no_polisi || '')}" placeholder="ED xxxx WB" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nomor Rangka</label>
                <input id="swAsRangka" type="text" value="${esc(asset.no_rangka || '')}" placeholder="MH1..." class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nomor Mesin</label>
                <input id="swAsMesin" type="text" value="${esc(asset.no_mesin || '')}" placeholder="JM..." class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
            </div>
          </details>
        </div>
      `,
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: 'Simpan Perubahan',
      denyButtonText: 'Hapus Unit',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      denyButtonColor: '#dc2626',
      didOpen: (el) => refreshPickers(el),
      preConfirm: () => ({
        aset_id: asset.id,
        nomorinventaris: (d.getElementById('swAsInv')?.value || '').trim(),
        no_register: (d.getElementById('swAsReg')?.value || '').trim(),
        tahunperolehan: (d.getElementById('swAsTahun')?.value || '').trim(),
        nilaiperolehan: (d.getElementById('swAsNilai')?.value || '').trim(),
        ruangan_id: d.getElementById('swAsRuang')?.value || '',
        pegawai_id: d.getElementById('swAsPeg')?.value || '',
        kondisi: d.getElementById('swAsKondisi')?.value || 'Baik',
        merk_type: (d.getElementById('swAsMerk')?.value || '').trim(),
        model_jenis: (d.getElementById('swAsModel')?.value || '').trim(),
        ukuran: (d.getElementById('swAsUkuran')?.value || '').trim(),
        bahan: (d.getElementById('swAsBahan')?.value || '').trim(),
        warna: (d.getElementById('swAsWarna')?.value || '').trim(),
        tahun_pembuatan: (d.getElementById('swAsThBuat')?.value || '').trim(),
        keterangan: (d.getElementById('swAsKet')?.value || '').trim(),
        roda: d.getElementById('swAsRoda')?.value || '',
        no_polisi: (d.getElementById('swAsNopol')?.value || '').trim(),
        no_rangka: (d.getElementById('swAsRangka')?.value || '').trim(),
        no_mesin: (d.getElementById('swAsMesin')?.value || '').trim(),
      }),
    });

    if (swalRes.isDenied) {
      const cf = await w.Swal.fire({
        icon: 'warning',
        title: 'Hapus Unit Aset?',
        text: `Unit "${asset.nama_barang || asset.id}" akan dihapus permanen dari SIMAPO.`,
        showCancelButton: true,
        confirmButtonText: 'Ya, Hapus',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#dc2626',
      });
      if (!cf.isConfirmed) return;
      try {
        const r = await fetch('/api/simapo/unit-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aset_id: asset.id }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
        w.Swal.fire({ icon: 'success', title: 'Unit Dihapus', text: 'Data unit aset berhasil dihapus.' });
        if (typeof w.loadRealAsetData === 'function') w.loadRealAsetData();
        if (w.BastKir && typeof w.BastKir.load === 'function') w.BastKir.load(true);
      } catch (err) {
        w.Swal.fire({ icon: 'error', title: 'Gagal Menghapus', text: err?.message || 'Koneksi terganggu.' });
      }
      return;
    }

    const fv = swalRes.value;
    if (!swalRes.isConfirmed || !fv) return;
    try {
      const r = await fetch('/api/simapo/bast-assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fv),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      w.Swal.fire({ icon: 'success', title: 'Unit Diperbarui', text: 'Detail unit, spesifikasi BAST/KIR, pemegang, dan ruangan berhasil disimpan.' });
      if (typeof w.loadRealAsetData === 'function') w.loadRealAsetData();
      if (w.BastKir && typeof w.BastKir.load === 'function') w.BastKir.load(true);
    } catch (err) {
      w.Swal.fire({ icon: 'error', title: 'Gagal Menyimpan', text: err?.message || 'Koneksi terganggu.' });
    }
  }

  /* ── TAB 2: KARTU PEMELIHARAAN ASET (PERMENDAGRI NO. 47) ─────────────── */
  let _allPemeliharaanData = [];
  let _pemeliharaanEditId = null;
  let _pemeliharaanBatchBarangId = null;
  let _pemeliharaanDeletedIds = [];
  let _pmSort = { key: 'tgl_pemeliharaan', dir: 'desc' };

  function pmTodayWita() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function pmNormalizeDate(raw) {
    if (!raw) return pmTodayWita();
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    // Jika ISO UTC timestamp (mis. 2026-06-25T16:00:00.000Z), konversi ke WITA (+8 jam)
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const ms = Date.parse(s);
      if (Number.isFinite(ms)) return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
    }
    return s.slice(0, 10);
  }

  async function ensureBarangListForPm() {
    if (_barangList.length) return _barangList;
    try {
      const r = await fetch('/api/simapo/admin-master-list');
      const j = await r.json().catch(() => ({}));
      if (j.ok && Array.isArray(j.data) && j.data.length) {
        _barangList = j.data;
        return _barangList;
      }
    } catch (_) {}
    try {
      const r2 = await fetch('/api/stitch/aset/barang');
      const j2 = await r2.json().catch(() => ({}));
      if (j2.ok && Array.isArray(j2.data)) _barangList = j2.data;
    } catch (_) {}
    return _barangList;
  }

  function isBmdKendaraan(b) {
    const kode = String(b?.kodebarang || b?.kode_barang || '').trim();
    if (kode.startsWith('1.3.2.02')) return true;
    if (b?.no_polisi && String(b.no_polisi).trim() && String(b.no_polisi).trim() !== '-') return true;
    const nm = String(b?.nama || b?.nama_barang || b?.namabarang || '').toLowerCase();
    return /\b(motor|mobil|sepeda motor|kendaraan|bus|truk|pickup|pick up|minibus|station wagon)\b/.test(nm);
  }

  function matchBmdGolongan(b, gol) {
    const g = String(gol || 'all').trim();
    if (!g || g === 'all') return true;
    const kode = String(b?.kodebarang || b?.kode_barang || '').trim();
    if (g === 'kendaraan') return isBmdKendaraan(b);
    if (g === 'non_kendaraan') return !isBmdKendaraan(b);
    if (g === '1.3.2.other') {
      return kode.startsWith('1.3.2') && !isBmdKendaraan(b) && !kode.startsWith('1.3.2.05') && !kode.startsWith('1.3.2.10');
    }
    return kode.startsWith(g);
  }

  function formatPmBarangOptionLabel(b) {
    const nama = b.nama || b.nama_barang || b.namabarang || 'Tanpa Nama';
    const merk = [b.merk_type, b.model_jenis].filter((x) => x && x !== '-').join(' ');
    const nopol = b.no_polisi && b.no_polisi !== '-' ? b.no_polisi : '';
    const inv = b.nomorinventaris || b.kodebarang || b.kode_barang || '';
    const tahun = b.tahunperolehan || b.tahun_selesai || b.tahun_mulai || '';
    const holder = b.nama_pemegang || b.nama_ruangan || '';
    const details = [merk, nopol, inv, holder, tahun ? `Th.${tahun}` : ''].filter(Boolean);
    return details.length ? `${nama} — ${details.join(' • ')}` : nama;
  }

  function populateKartuPemeliharaanSelects(target = 'both') {
    const filterSel = d.getElementById('kpFilterBarang');
    const formSel = d.getElementById('pmBarangId');
    const items = _barangList || [];

    if ((target === 'both' || target === 'filter') && filterSel) {
      const gol = d.getElementById('kpFilterGolongan')?.value || 'all';
      const filtered = items.filter((b) => matchBmdGolongan(b, gol));
      const prev = filterSel.value;
      filterSel.innerHTML = `<option value="">-- Semua Barang (${filtered.length} aset) --</option>` +
        filtered.map((b) => `<option value="${esc(b.id)}">${esc(formatPmBarangOptionLabel(b))}</option>`).join('');
      filterSel.value = filtered.some((b) => String(b.id) === String(prev)) ? prev : '';
      if (w.StitchPicker) {
        w.StitchPicker.enhanceSelect?.(filterSel, { searchable: true, placeholder: 'Cari aset, nopol, merk, pemegang...' });
        w.StitchPicker.refresh?.(filterSel);
      }
    }
    if ((target === 'both' || target === 'form') && formSel) {
      const gol2 = d.getElementById('pmFilterGolongan')?.value || 'all';
      const filtered2 = items.filter((b) => matchBmdGolongan(b, gol2));
      const prev2 = formSel.value;
      formSel.innerHTML = `<option value="">-- Pilih Aset (${filtered2.length} tersedia) --</option>` +
        filtered2.map((b) => `<option value="${esc(b.id)}">${esc(formatPmBarangOptionLabel(b))}</option>`).join('');
      formSel.value = filtered2.some((b) => String(b.id) === String(prev2)) ? prev2 : '';
      if (w.StitchPicker) {
        w.StitchPicker.enhanceSelect?.(formSel, { searchable: true, placeholder: 'Cari nama aset, nopol, merk, pemegang...' });
        w.StitchPicker.refresh?.(formSel);
      }
    }
    if (target === 'both' && w.StitchPicker) {
      ['kpFilterGolongan', 'pmFilterGolongan'].forEach((id) => {
        const el = d.getElementById(id);
        if (el) {
          w.StitchPicker.enhanceSelect?.(el, { searchable: false });
          w.StitchPicker.refresh?.(el);
        }
      });
    }
  }

  function onKpGolonganChange() {
    populateKartuPemeliharaanSelects('filter');
    filterKartuPemeliharaan();
  }

  function onPmGolonganChange() {
    populateKartuPemeliharaanSelects('form');
    onPmBarangChange();
  }

  function onPmBarangChange() {
    const barangId = d.getElementById('pmBarangId')?.value;
    const b = (_barangList || []).find((item) => String(item.id) === String(barangId)) || {};
    const setVal = (id, val) => { const el = d.getElementById(id); if (el) el.value = val || ''; };
    const spekDetail = [b.merk_type, b.model_jenis, b.no_polisi, b.spesifikasi].filter((x) => x && x !== '-').join(' • ');
    setVal('pmPenggunaBarang', b.nama_pemegang || b.pemegang_nama || b.nama_ruangan || b.pemegang || '-');
    setVal('pmKuasaPengguna', 'Kepala Badan/Dinas');
    setVal('pmKodeBarang', b.kodebarang || b.kode_barang || '');
    setVal('pmNamaBarang', b.nama || b.nama_barang || b.namabarang || b.uraian || '');
    setVal('pmNibar', b.nomorinventaris || b.kodebarang || b.nibar || '-');
    setVal('pmSpesifikasi', spekDetail || '-');
  }

  function updatePmRowDeleteButtons() {
    const container = d.getElementById('pmRowsContainer');
    if (!container) return;
    const rows = container.querySelectorAll('.pm-maintenance-row');
    rows.forEach((r) => {
      const btn = r.querySelector('.pm-row-del');
      if (btn) btn.style.display = rows.length > 1 ? 'inline-flex' : 'none';
    });
  }

  function updatePmTotalBiaya() {
    const container = d.getElementById('pmRowsContainer');
    if (!container) return;
    let total = 0;
    container.querySelectorAll('.pm-row-biaya').forEach((inp) => {
      total += parseFloat(inp.value) || 0;
    });
    const el = d.getElementById('pmTotalBiayaText');
    if (el) el.textContent = total.toLocaleString('id-ID');
  }

  function _pmRowCells(rowEl) {
    if (!rowEl) return [];
    const pickVisible = (sel) => {
      const inp = rowEl.querySelector(sel);
      if (!inp) return null;
      if (inp.type === 'hidden' || inp.offsetParent === null) {
        const trig = inp.parentElement?.querySelector('button:not(.pm-row-del)');
        if (trig) return trig;
      }
      return inp;
    };
    return [
      pickVisible('.pm-row-tgl'),
      pickVisible('.pm-row-jenis'),
      pickVisible('.pm-row-biaya'),
      pickVisible('.pm-row-penyedia'),
      pickVisible('.pm-row-kontrak'),
      pickVisible('.pm-row-ket'),
    ].filter(Boolean);
  }

  function _focusPmCell(el) {
    if (!el) return;
    el.focus();
    if (el.tagName === 'INPUT' && typeof el.select === 'function' && el.type !== 'date') {
      try { el.select(); } catch (_) {}
    }
  }

  function bindPmKeyboardNav() {
    const container = d.getElementById('pmRowsContainer');
    if (!container || container._pmKeyNavBound) return;
    container._pmKeyNavBound = true;
    container.addEventListener('keydown', (e) => {
      const key = e.key;
      if (!['Enter', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(key)) return;
      const row = e.target?.closest?.('.pm-maintenance-row');
      if (!row) return;
      const cells = _pmRowCells(row);
      const colIdx = cells.indexOf(e.target);
      if (colIdx === -1) return;
      const rows = Array.from(container.querySelectorAll('.pm-maintenance-row'));
      const rowIdx = rows.indexOf(row);

      if (key === 'Enter') {
        // Jika fokus di tombol datepicker, biarkan Enter membuka popup kalender
        if (e.target.tagName === 'BUTTON' && !e.shiftKey) return;
        e.preventDefault();
        if (e.shiftKey) {
          if (colIdx > 0) _focusPmCell(cells[colIdx - 1]);
          else if (rowIdx > 0) {
            const prevCells = _pmRowCells(rows[rowIdx - 1]);
            _focusPmCell(prevCells[prevCells.length - 1]);
          }
          return;
        }
        if (colIdx < cells.length - 1) {
          _focusPmCell(cells[colIdx + 1]);
        } else if (rowIdx < rows.length - 1) {
          const nextCells = _pmRowCells(rows[rowIdx + 1]);
          _focusPmCell(nextCells[1] || nextCells[0]);
        } else {
          const newRow = addPemeliharaanRow({
            tgl_pemeliharaan: row.querySelector('.pm-row-tgl')?.value || pmTodayWita(),
            nama_penyedia: (row.querySelector('.pm-row-penyedia')?.value || '').trim(),
            bentuk_kontrak: (row.querySelector('.pm-row-kontrak')?.value || '').trim(),
          }, { asCopy: true });
          const nextCells = _pmRowCells(newRow);
          _focusPmCell(nextCells[1] || nextCells[0]);
        }
        return;
      }

      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        const targetRow = rows[rowIdx + (key === 'ArrowDown' ? 1 : -1)];
        if (targetRow) {
          const tCells = _pmRowCells(targetRow);
          _focusPmCell(tCells[Math.min(colIdx, tCells.length - 1)]);
        }
        return;
      }

      if (key === 'ArrowRight' || key === 'ArrowLeft') {
        const isText = e.target.tagName === 'INPUT' && e.target.type !== 'number' && e.target.type !== 'date';
        if (isText) {
          const len = e.target.value.length;
          const pos = e.target.selectionStart;
          const selEnd = e.target.selectionEnd;
          if (pos !== selEnd) return;
          if (key === 'ArrowRight' && pos < len) return;
          if (key === 'ArrowLeft' && pos > 0) return;
        }
        const nextCol = colIdx + (key === 'ArrowRight' ? 1 : -1);
        if (nextCol >= 0 && nextCol < cells.length) {
          e.preventDefault();
          _focusPmCell(cells[nextCol]);
        }
      }
    });
  }

  function addPemeliharaanRow(initialData, opts = {}) {
    const container = d.getElementById('pmRowsContainer');
    if (!container) return null;
    bindPmKeyboardNav();
    const data = initialData || {};
    const tglVal = pmNormalizeDate(data.tgl_pemeliharaan || data.tanggal || pmTodayWita());
    const rowId = opts.asCopy ? '' : String(data.id || '');
    const row = d.createElement('div');
    row.dataset.pmRowId = rowId;
    row.className = 'pm-maintenance-row grid grid-cols-1 md:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 transition-all';
    row.innerHTML = `
      <div class="md:col-span-2">
        <input type="date" class="pm-row-tgl w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs font-mono text-on-surface" value="${esc(tglVal)}" title="Tanggal Pemeliharaan">
      </div>
      <div class="md:col-span-3">
        <input type="text" class="pm-row-jenis w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs text-on-surface" value="${esc(data.jenis_pemeliharaan || data.jenis || '')}" placeholder="Servis / Perbaikan..." title="Jenis Pemeliharaan">
      </div>
      <div class="md:col-span-2">
        <input type="number" min="0" class="pm-row-biaya w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs font-mono tabular-nums text-on-surface" value="${data.biaya !== undefined && data.biaya !== null ? esc(data.biaya) : ''}" placeholder="Biaya (Rp)" oninput="window.AsetSettings?.updatePmTotalBiaya()" title="Biaya Rp">
      </div>
      <div class="md:col-span-2">
        <input type="text" class="pm-row-penyedia w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs text-on-surface" value="${esc(data.nama_penyedia || data.penyedia || '')}" placeholder="Bengkel / vendor" title="Nama Penyedia">
      </div>
      <div class="md:col-span-1">
        <input type="text" class="pm-row-kontrak w-full h-9 px-2 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs text-on-surface" value="${esc(data.bentuk_kontrak || data.kontrak || '')}" placeholder="Kontrak" title="Bentuk Kontrak">
      </div>
      <div class="md:col-span-2 flex items-center gap-1">
        <input type="text" class="pm-row-ket w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-xs text-on-surface" value="${esc(data.keterangan || '')}" placeholder="Ket..." title="Keterangan">
        <button type="button" class="h-9 w-8 shrink-0 rounded-lg bg-blue-500/12 hover:bg-blue-500/20 text-primary flex items-center justify-center cursor-pointer" onclick="window.AsetSettings?.duplicatePemeliharaanRow(this)" title="Salin baris ini">
          <span class="material-symbols-outlined text-[15px]">content_copy</span>
        </button>
        <button type="button" class="pm-row-del h-9 w-8 shrink-0 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 flex items-center justify-center cursor-pointer" onclick="window.AsetSettings?.removePemeliharaanRow(this)" title="Hapus Baris">
          <span class="material-symbols-outlined text-[15px]">delete</span>
        </button>
      </div>
    `;
    if (opts.insertAfter && opts.insertAfter.parentNode === container) {
      opts.insertAfter.insertAdjacentElement('afterend', row);
    } else {
      container.appendChild(row);
    }
    const tglInp = row.querySelector('.pm-row-tgl');
    if (tglInp && w.StitchPicker && typeof w.StitchPicker.enhanceDate === 'function') {
      w.StitchPicker.enhanceDate(tglInp, { placeholder: 'Pilih tanggal' });
    }
    updatePmRowDeleteButtons();
    updatePmTotalBiaya();
    return row;
  }

  function readPmRowData(rowEl) {
    if (!rowEl) return {};
    return {
      id: rowEl.dataset.pmRowId || '',
      tgl_pemeliharaan: rowEl.querySelector('.pm-row-tgl')?.value || pmTodayWita(),
      jenis_pemeliharaan: (rowEl.querySelector('.pm-row-jenis')?.value || '').trim(),
      biaya: rowEl.querySelector('.pm-row-biaya')?.value || '',
      nama_penyedia: (rowEl.querySelector('.pm-row-penyedia')?.value || '').trim(),
      bentuk_kontrak: (rowEl.querySelector('.pm-row-kontrak')?.value || '').trim(),
      keterangan: (rowEl.querySelector('.pm-row-ket')?.value || '').trim(),
    };
  }

  function duplicatePemeliharaanRow(btn) {
    const srcRow = btn?.closest?.('.pm-maintenance-row');
    if (!srcRow) return;
    const newRow = addPemeliharaanRow(readPmRowData(srcRow), { asCopy: true, insertAfter: srcRow });
    if (newRow) {
      newRow.classList.add('ring-2', 'ring-primary/40');
      setTimeout(() => newRow.classList.remove('ring-2', 'ring-primary/40'), 900);
      newRow.querySelector('.pm-row-jenis')?.focus();
    }
  }

  function copyLastPemeliharaanRow() {
    const container = d.getElementById('pmRowsContainer');
    if (!container) return;
    const rows = container.querySelectorAll('.pm-maintenance-row');
    const last = rows.length ? rows[rows.length - 1] : null;
    const newRow = addPemeliharaanRow(last ? readPmRowData(last) : {}, { asCopy: true });
    if (newRow) {
      newRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      newRow.querySelector('.pm-row-jenis')?.focus();
    }
  }

  function removePemeliharaanRow(btn) {
    const row = btn?.closest?.('.pm-maintenance-row');
    if (row) {
      const existingId = String(row.dataset.pmRowId || '').trim();
      if (existingId && !_pemeliharaanDeletedIds.includes(existingId)) {
        _pemeliharaanDeletedIds.push(existingId);
      }
      row.remove();
      updatePmRowDeleteButtons();
      updatePmTotalBiaya();
    }
  }

  function setModePemeliharaan(idBaris, batchBarangId = null) {
    _pemeliharaanEditId = idBaris || null;
    _pemeliharaanBatchBarangId = batchBarangId || null;
    if (!batchBarangId) _pemeliharaanDeletedIds = [];
    const editing = !!(_pemeliharaanEditId || _pemeliharaanBatchBarangId);
    const judul = d.getElementById('pemeliharaanFormTitle');
    const tombol = d.getElementById('btnSavePemeliharaan');
    if (judul) {
      judul.innerHTML = `<span class="material-symbols-outlined text-[16px]">${editing ? 'edit_note' : 'add_circle'}</span><span>${_pemeliharaanBatchBarangId ? 'Edit Semua Baris Kartu Pemeliharaan' : (editing ? 'Ubah Riwayat Pemeliharaan' : 'Form Catat Riwayat Pemeliharaan')}</span>`;
    }
    if (tombol) {
      tombol.innerHTML = `<span class="material-symbols-outlined text-[16px]">save</span><span>${editing ? 'Simpan Perubahan Kartu' : 'Simpan Pemeliharaan'}</span>`;
    }
  }

  async function toggleFormPemeliharaan(forceOpen) {
    const wrap = d.getElementById('pemeliharaanFormWrap');
    const btn = d.getElementById('btnToggleFormPm');
    if (!wrap) return;
    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : wrap.classList.contains('hidden');
    wrap.classList.toggle('hidden', !willOpen);
    wrap.classList.toggle('flex', willOpen);
    if (btn) {
      btn.innerHTML = willOpen
        ? '<span class="material-symbols-outlined text-[17px]">close</span><span>Tutup Form</span>'
        : '<span class="material-symbols-outlined text-[17px]">add</span><span>Catat Pemeliharaan</span>';
    }
    if (!willOpen && (_pemeliharaanEditId || _pemeliharaanBatchBarangId)) setModePemeliharaan(null, null);
    if (willOpen) {
      await ensureBarangListForPm();
      populateKartuPemeliharaanSelects();
      const container = d.getElementById('pmRowsContainer');
      if (container && !_pemeliharaanEditId && !_pemeliharaanBatchBarangId) {
        container.innerHTML = '';
        addPemeliharaanRow();
      }
    }
  }

  async function savePemeliharaan() {
    const barangId = d.getElementById('pmBarangId')?.value || '';
    const container = d.getElementById('pmRowsContainer');
    const rows = [];
    if (container) {
      container.querySelectorAll('.pm-maintenance-row').forEach((r) => {
        const dRow = readPmRowData(r);
        if (dRow.jenis_pemeliharaan) {
          rows.push({
            id: dRow.id || undefined,
            tgl_pemeliharaan: pmNormalizeDate(dRow.tgl_pemeliharaan),
            jenis_pemeliharaan: dRow.jenis_pemeliharaan,
            biaya: parseFloat(dRow.biaya) || 0,
            nama_penyedia: dRow.nama_penyedia,
            bentuk_kontrak: dRow.bentuk_kontrak,
            keterangan: dRow.keterangan,
          });
        }
      });
    }
    if (!barangId) {
      w.Swal?.fire('Perhatian', 'Pilih barang terlebih dahulu.', 'warning');
      return;
    }
    const isBatch = Boolean(_pemeliharaanBatchBarangId);
    if (!rows.length && (!isBatch || !_pemeliharaanDeletedIds.length)) {
      w.Swal?.fire('Perhatian', 'Isi minimal 1 jenis pemeliharaan.', 'warning');
      return;
    }

    const endpoint = isBatch
      ? '/api/simapo/pemeliharaan-batch'
      : (_pemeliharaanEditId ? '/api/simapo/pemeliharaan-update' : '/api/simapo/pemeliharaan');
    const payload = isBatch
      ? { barang_id: barangId, items: rows, deleted_ids: _pemeliharaanDeletedIds }
      : (_pemeliharaanEditId ? { id: _pemeliharaanEditId, barang_id: barangId, items: rows } : { barang_id: barangId, items: rows });

    const btn = d.getElementById('btnSavePemeliharaan');
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      setModePemeliharaan(null, null);
      await toggleFormPemeliharaan(false);
      w.Swal?.fire({ icon: 'success', title: 'Tersimpan', text: j.message || 'Data pemeliharaan berhasil disimpan.' });
      loadPemeliharaan(true);
    } catch (err) {
      w.Swal?.fire({ icon: 'error', title: 'Gagal Menyimpan', text: err?.message || 'Koneksi terganggu.' });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function editKartuPemeliharaan(barangId, focusRowId = null) {
    const bId = String(barangId || '');
    const cardItems = (_allPemeliharaanData || []).filter((x) => String(x.barang_id || x.barangid) === bId);
    if (!cardItems.length) {
      w.Swal?.fire('Tidak Ditemukan', 'Belum ada baris pemeliharaan pada kartu ini.', 'warning');
      return;
    }
    _pemeliharaanDeletedIds = [];
    setModePemeliharaan(null, bId);
    await toggleFormPemeliharaan(true);
    const golSel = d.getElementById('pmFilterGolongan');
    if (golSel && golSel.value !== 'all') {
      golSel.value = 'all';
      populateKartuPemeliharaanSelects('form');
    }
    const sel = d.getElementById('pmBarangId');
    if (sel) {
      sel.value = bId;
      if (w.StitchPicker) w.StitchPicker.refresh?.(sel);
      onPmBarangChange();
    }
    const container = d.getElementById('pmRowsContainer');
    let focusEl = null;
    if (container) {
      container.innerHTML = '';
      cardItems.forEach((it) => {
        const rEl = addPemeliharaanRow(it);
        if (focusRowId && String(it.id) === String(focusRowId)) focusEl = rEl;
      });
    }
    d.getElementById('pemeliharaanFormWrap')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (focusEl) {
      focusEl.classList.add('ring-2', 'ring-primary');
      setTimeout(() => focusEl.classList.remove('ring-2', 'ring-primary'), 1800);
      focusEl.querySelector('.pm-row-jenis')?.focus();
    }
  }

  async function editPemeliharaan(id) {
    const item = (_allPemeliharaanData || []).find((x) => String(x.id) === String(id));
    if (!item) {
      w.Swal?.fire('Tidak Ditemukan', 'Data pemeliharaan tidak ditemukan.', 'warning');
      return;
    }
    return editKartuPemeliharaan(item.barang_id || item.barangid, item.id);
  }

  async function deletePemeliharaan(id) {
    let confirmed = false;
    if (w.Swal) {
      const res = await w.Swal.fire({
        title: 'Hapus Riwayat Pemeliharaan?',
        text: 'Tindakan ini tidak dapat dibatalkan.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Hapus',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#dc2626',
      });
      confirmed = !!res.isConfirmed;
    } else {
      confirmed = confirm('Hapus riwayat pemeliharaan ini?');
    }
    if (!confirmed) return;
    try {
      const r = await fetch('/api/simapo/pemeliharaan-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      if (String(_pemeliharaanEditId) === String(id)) setModePemeliharaan(null);
      w.Swal?.fire({ icon: 'success', title: 'Dihapus', text: 'Riwayat pemeliharaan berhasil dihapus.' });
      loadPemeliharaan(true);
    } catch (err) {
      w.Swal?.fire({ icon: 'error', title: 'Gagal Menghapus', text: err?.message || 'Koneksi terganggu.' });
    }
  }

  function sortKartuPemeliharaan(key) {
    if (_pmSort.key === key) {
      _pmSort.dir = _pmSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
      _pmSort = { key, dir: key === 'tgl_pemeliharaan' || key === 'biaya' ? 'desc' : 'asc' };
    }
    filterKartuPemeliharaan();
  }

  function _sortPmList(list) {
    const { key, dir } = _pmSort;
    const mul = dir === 'asc' ? 1 : -1;
    return list.slice().sort((a, b) => {
      if (key === 'biaya') return ((Number(a.biaya) || 0) - (Number(b.biaya) || 0)) * mul;
      if (key === 'tgl_pemeliharaan') {
        const da = pmNormalizeDate(a.tgl_pemeliharaan || a.tanggal || '');
        const db = pmNormalizeDate(b.tgl_pemeliharaan || b.tanggal || '');
        return da.localeCompare(db) * mul;
      }
      const va = String(a[key] || '').toLowerCase();
      const vb = String(b[key] || '').toLowerCase();
      return va.localeCompare(vb, 'id') * mul;
    });
  }

  function _pmSortTh(key, label, extraCls = '') {
    const active = _pmSort.key === key;
    const arrow = active ? (_pmSort.dir === 'asc' ? '↑' : '↓') : '↕';
    return `<th class="px-3 py-2.5 ${extraCls}"><button type="button" onclick="window.AsetSettings?.sortKartuPemeliharaan('${key}')" class="inline-flex items-center gap-1 font-bold uppercase tracking-wider cursor-pointer hover:text-primary transition-colors ${active ? 'text-primary' : ''}"><span>${label}</span><span class="text-[11px] font-mono opacity-80">${arrow}</span></button></th>`;
  }

  function filterKartuPemeliharaan() {
    const el = d.getElementById('adminPemeliharaanList');
    if (!el) return;
    const data = _allPemeliharaanData || [];
    const golongan = d.getElementById('kpFilterGolongan')?.value || 'all';
    const barangId = d.getElementById('kpFilterBarang')?.value || '';
    const tahun = d.getElementById('kpFilterTahun')?.value || '';

    let filtered = data.slice();
    if (golongan && golongan !== 'all') {
      const byId = new Map((_barangList || []).map((b) => [String(b.id), b]));
      filtered = filtered.filter((item) => {
        const b = byId.get(String(item.barang_id || item.barangid)) || item;
        return matchBmdGolongan(b, golongan);
      });
    }
    if (barangId) {
      filtered = filtered.filter((item) => String(item.barang_id || item.barangid) === String(barangId));
    }
    if (tahun) {
      filtered = filtered.filter((item) => String(item.tgl_pemeliharaan || item.tanggal || '').includes(tahun));
    }

    const cnt = d.getElementById('asetPemeliharaanCount');
    if (cnt) cnt.textContent = `${filtered.length} catatan`;

    if (!filtered.length) {
      el.innerHTML = `
        <div class="rounded-2xl border border-outline-variant/30 bg-surface-container-low/50 p-10 text-center text-xs text-on-surface-variant">
          <div class="mb-2 opacity-40"><span class="material-symbols-outlined text-3xl">build</span></div>
          Belum ada catatan pemeliharaan${barangId ? ' untuk barang terpilih' : ''}${tahun ? ' pada tahun ' + esc(tahun) : ''}.<br>
          Klik <strong>Catat Pemeliharaan</strong> di atas untuk menambahkan riwayat perawatan.
        </div>`;
      return;
    }

    // Kelompokkan per barang_id sesuai template Permendagri No. 47 (4. KARTU PEMELIHARAAN)
    const groups = {};
    filtered.forEach((item) => {
      const bId = item.barang_id || item.barangid || 'default';
      if (!groups[bId]) groups[bId] = [];
      groups[bId].push(item);
    });

    el.innerHTML = Object.keys(groups).map((bId) => {
      const list = _sortPmList(groups[bId]);
      const bInfo = (_barangList || []).find((x) => String(x.id) === String(bId)) || {};
      const namaBarang = bInfo.nama || bInfo.nama_barang || list[0].nama_barang || list[0].namabarang || 'Barang';
      const kodeBarang = bInfo.kodebarang || list[0].kodebarang || '—';
      const spesifikasi = [bInfo.merk_type, bInfo.model_jenis, bInfo.no_polisi, bInfo.spesifikasi || list[0].spesifikasi].filter((x) => x && x !== '-').join(' • ') || '-';
      const nibar = bInfo.nomorinventaris || list[0].nomorinventaris || '—';
      const penggunaBarang = bInfo.nama_pemegang || list[0].nama_pemegang || bInfo.nama_ruangan || '-';
      const kuasaPenggunaBarang = 'Kepala Badan/Dinas';

      let totalBiaya = 0;
      const rowsHtml = list.map((item, idx) => {
        const biaya = Number(item.biaya) || 0;
        totalBiaya += biaya;
        const tgl = pmNormalizeDate(item.tgl_pemeliharaan || item.tanggal || '');
        return `
          <tr class="border-b border-outline-variant/25 hover:bg-surface-container-low/60">
            <td class="px-3 py-2.5 text-center font-mono tabular-nums text-xs text-on-surface-variant">${idx + 1}</td>
            <td class="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums text-xs text-on-surface">${esc(tgl || '—')}</td>
            <td class="px-3 py-2.5 text-xs font-bold text-on-surface">${esc(item.jenis_pemeliharaan || item.jenis || '—')}</td>
            <td class="px-3 py-2.5 text-right font-mono tabular-nums text-xs font-bold text-primary whitespace-nowrap">${esc(formatRp(biaya))}</td>
            <td class="px-3 py-2.5 text-xs text-on-surface-variant">${esc(item.nama_penyedia || item.penyedia || '—')}</td>
            <td class="px-3 py-2.5 text-xs text-on-surface-variant">${esc(item.bentuk_kontrak || item.kontrak || '—')}</td>
            <td class="px-3 py-2.5 text-xs text-on-surface-variant">${esc(item.keterangan || '—')}</td>
            <td class="px-3 py-2.5 text-right whitespace-nowrap print-hide-col">
              <button type="button" onclick="window.AsetSettings?.editPemeliharaan('${esc(item.id)}')" title="Edit baris ini (dan seluruh baris kartu)" class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface cursor-pointer mr-1">
                <span class="material-symbols-outlined text-[15px]">edit</span>
              </button>
              <button type="button" onclick="window.AsetSettings?.deletePemeliharaan('${esc(item.id)}')" title="Hapus riwayat ini" class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 cursor-pointer">
                <span class="material-symbols-outlined text-[15px]">delete</span>
              </button>
            </td>
          </tr>`;
      }).join('');

      return `
        <div class="kartu-pm-card rounded-2xl border border-outline-variant/40 bg-surface-container-lowest p-5 shadow-sm">
          <div class="flex items-start justify-between gap-3 mb-4">
            <div class="flex-1 text-center">
              <div class="text-sm font-extrabold uppercase tracking-wider text-on-surface">KARTU PEMELIHARAAN</div>
              <div class="text-[11px] font-mono font-bold text-primary mt-0.5">NIBAR: ${esc(nibar)}</div>
            </div>
            <button type="button" onclick="window.AsetSettings?.editKartuPemeliharaan('${esc(bId)}')" class="print-hide-col shrink-0 h-8 px-3 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer" title="Edit semua baris kartu aset ini sekaligus">
              <span class="material-symbols-outlined text-[15px]">edit_note</span>
              <span>Edit Kartu (${list.length} Baris)</span>
            </button>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-xs pb-3 mb-3 border-b border-outline-variant/30">
            <div class="flex justify-between gap-2"><span class="text-on-surface-variant">Pengguna Barang:</span><span class="font-bold text-on-surface text-right">${esc(penggunaBarang)}</span></div>
            <div class="flex justify-between gap-2"><span class="text-on-surface-variant">Kuasa Pengguna Barang:</span><span class="font-bold text-on-surface text-right">${esc(kuasaPenggunaBarang)}</span></div>
            <div class="flex justify-between gap-2"><span class="text-on-surface-variant">Kode Barang:</span><span class="font-mono font-bold text-primary text-right">${esc(kodeBarang)}</span></div>
            <div class="flex justify-between gap-2"><span class="text-on-surface-variant">Nama Barang:</span><span class="font-extrabold text-on-surface text-right">${esc(namaBarang)}</span></div>
            <div class="flex justify-between gap-2 md:col-span-2"><span class="text-on-surface-variant">Spesifikasi Barang:</span><span class="font-semibold text-on-surface text-right">${esc(spesifikasi)}</span></div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-left min-w-[700px]">
              <thead>
                <tr class="bg-surface-container-low text-on-surface-variant text-[11px] font-bold uppercase tracking-wider border-b border-outline-variant/40">
                  <th class="px-3 py-2.5 text-center w-10">No.</th>
                  ${_pmSortTh('tgl_pemeliharaan', 'Tanggal', 'w-32')}
                  ${_pmSortTh('jenis_pemeliharaan', 'Jenis Pemeliharaan')}
                  ${_pmSortTh('biaya', 'Biaya (Rp)', 'text-right w-36')}
                  ${_pmSortTh('nama_penyedia', 'Nama Penyedia')}
                  ${_pmSortTh('bentuk_kontrak', 'Bentuk Kontrak')}
                  <th class="px-3 py-2.5">Ket.</th>
                  <th class="px-3 py-2.5 text-right w-24 print-hide-col">Aksi</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
              <tfoot>
                <tr class="border-t-2 border-outline-variant/40 font-extrabold bg-surface-container-low/40">
                  <td colspan="3" class="px-3 py-2.5 text-right text-xs text-on-surface">TOTAL BIAYA:</td>
                  <td class="px-3 py-2.5 text-right font-mono tabular-nums text-xs text-primary whitespace-nowrap">${esc(formatRp(totalBiaya))}</td>
                  <td colspan="4"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>`;
    }).join('');
  }

  async function loadPemeliharaan(silent = false) {
    const el = d.getElementById('adminPemeliharaanList');
    if (el && !silent && !el.innerHTML.trim()) {
      el.innerHTML = '<div class="py-10 text-center text-xs text-on-surface-variant">Memuat kartu pemeliharaan aset...</div>';
    }
    try {
      const [pmRes] = await Promise.all([
        fetch('/api/simapo/pemeliharaan'),
        ensureBarangListForPm(),
      ]);
      const pmJson = await pmRes.json().catch(() => ({}));
      _allPemeliharaanData = Array.isArray(pmJson.data) ? pmJson.data : [];
      populateKartuPemeliharaanSelects();
      filterKartuPemeliharaan();
    } catch (err) {
      if (el && !silent) el.innerHTML = `<div class="py-10 text-center text-xs text-rose-500">Gagal memuat kartu pemeliharaan: ${esc(err?.message)}</div>`;
    }
  }

  async function downloadExcelKartuPemeliharaan() {
    const barangId = d.getElementById('kpFilterBarang')?.value || '';
    const tahun = d.getElementById('kpFilterTahun')?.value || '';
    const url = `/api/simapo/kartu-pemeliharaan/xlsx?barang_id=${encodeURIComponent(barangId)}&tahun=${encodeURIComponent(tahun)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = d.createElement('a');
      a.href = blobUrl;
      a.download = `Kartu_Pemeliharaan_${barangId ? 'Barang_' + barangId : 'Semua'}_${tahun || 'Semua'}.xlsx`;
      d.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch (err) {
      w.Swal?.fire('Gagal Unduh', err?.message || 'Tidak dapat mengunduh Excel Kartu Pemeliharaan.', 'error');
    }
  }

  function cetakKartuPemeliharaan() {
    const el = d.getElementById('adminPemeliharaanList');
    if (!el || !el.innerHTML.trim() || el.innerHTML.includes('Belum ada catatan')) {
      w.Swal?.fire('Info', 'Tidak ada kartu pemeliharaan untuk dicetak.', 'info');
      return;
    }
    const popup = w.open('', '_blank');
    if (!popup) {
      w.Swal?.fire('Pop-up Diblokir', 'Izinkan pop-up pada browser untuk mencetak Kartu Pemeliharaan.', 'warning');
      return;
    }
    popup.document.write(`<!DOCTYPE html><html><head><title>Kartu Pemeliharaan Barang</title>
      <style>
        body{font-family:Arial,sans-serif;color:#000;background:#fff;margin:20px;font-size:12px;}
        .kartu-pm-card{border:1px solid #000;padding:16px;margin-bottom:24px;page-break-after:always;border-radius:4px;}
        table{width:100%;border-collapse:collapse;margin-top:12px;font-size:11px;}
        th,td{border:1px solid #333;padding:6px 8px;text-align:left;}
        th{background:#eee;}
        .print-hide-col{display:none!important;}
        @page{size:A4 portrait;margin:15mm;}
      </style></head><body>${el.innerHTML}<script>window.onload=function(){window.print();};<\/script></body></html>`);
    popup.document.close();
  }

  function openCatatPemeliharaanModal() {
    toggleFormPemeliharaan(true);
  }

  /* ── TAB 3: TIKET KERUSAKAN & PEMINJAMAN ──────────────────────────────── */
  async function loadTiketList(silent = false) {
    const tbody = d.getElementById('asetTiketBody');
    if (!tbody) return;
    if (!silent && !tbody.innerHTML.trim()) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Memuat tiket kerusakan...</td></tr>';
    }
    try {
      const r = await fetch('/api/simapo/admin-tiket-list');
      const j = await r.json().catch(() => ({}));
      const items = Array.isArray(j.data) ? j.data : [];
      if (!items.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Tidak ada tiket kerusakan aset saat ini.</td></tr>';
        return;
      }
      tbody.innerHTML = items.map((t) => `
        <tr class="border-b border-slate-100 dark:border-slate-800/80">
          <td class="px-4 py-3 font-mono text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">${esc(t.nomortiket || t.id)}<div class="text-[10px] font-normal text-slate-400">${esc(t.createdat || '')}</div></td>
          <td class="px-4 py-3 text-xs font-semibold text-slate-800 dark:text-slate-200">${esc(t.judul || '-')}<div class="text-[11px] font-normal text-slate-500">${esc(t.deskripsi || '')}</div></td>
          <td class="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">${esc(t.nama_pelapor || t.userid || '-')}<div class="text-[10px] text-slate-400">${esc(t.lokasi || '')}</div></td>
          <td class="px-4 py-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-[#2563eb] dark:text-blue-300">${esc(t.status || 'MENUNGGU')}</span></td>
          <td class="px-4 py-3 text-right whitespace-nowrap">
            <div class="inline-flex gap-1">
              <button type="button" onclick="window.AsetSettings?.updateTiketStatus('${esc(t.id)}','DIPROSES')" class="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[11px] font-bold cursor-pointer">Proses</button>
              <button type="button" onclick="window.AsetSettings?.updateTiketStatus('${esc(t.id)}','SELESAI')" class="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold cursor-pointer">Selesai</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Akses tiket khusus Pengelola Barang / Admin SIMAPO.</td></tr>';
    }
  }

  async function updateTiketStatus(id, status) {
    try {
      const r = await fetch('/api/simapo/admin-tiket-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      loadTiketList();
    } catch (err) {
      if (w.Swal) w.Swal.fire('Gagal', err?.message || 'Tidak dapat memperbarui tiket.', 'error');
    }
  }

  async function loadPinjamFullTable(silent = false) {
    const tbody = d.getElementById('asetPinjamFullBody');
    if (!tbody) return;
    if (!silent && !tbody.innerHTML.trim()) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Memuat daftar peminjaman unit...</td></tr>';
    }
    try {
      const r = await fetch('/api/simapo/admin-pinjam-list');
      const j = await r.json().catch(() => ({}));
      const items = Array.isArray(j.data) ? j.data : [];
      if (!items.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Belum ada riwayat peminjaman unit.</td></tr>';
        return;
      }
      tbody.innerHTML = items.map((p) => {
        const st = String(p.status || 'MENUNGGU').toUpperCase();
        return `
          <tr class="border-b border-slate-100 dark:border-slate-800/80">
            <td class="px-4 py-3 text-xs font-bold text-slate-900 dark:text-white">${esc(p.nama_peminjam || p.userid)}</td>
            <td class="px-4 py-3 text-xs text-slate-800 dark:text-slate-200">${esc(p.nama_barang || '-')}<div class="text-[10px] font-mono text-slate-400">${esc(p.kodebarang || '')}</div></td>
            <td class="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(p.tanggalmulai || '-')} s/d ${esc(p.tanggalselesai || '-')}</td>
            <td class="px-4 py-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">${esc(st)}</span></td>
            <td class="px-4 py-3 text-right whitespace-nowrap">
              <div class="inline-flex gap-1">
                ${st === 'MENUNGGU' ? `<button type="button" onclick="window.handleAdminPinjamAction?.('${esc(p.id)}','DIPINJAM').then(()=>window.AsetSettings?.loadPinjamFullTable())" class="px-2 py-1 rounded-lg bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer">Setujui</button><button type="button" onclick="window.handleAdminPinjamAction?.('${esc(p.id)}','DITOLAK').then(()=>window.AsetSettings?.loadPinjamFullTable())" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-[11px] font-bold cursor-pointer">Tolak</button>` : ''}
                ${st === 'DIPINJAM' ? `<button type="button" onclick="window.handleAdminPinjamAction?.('${esc(p.id)}','DIKEMBALIKAN').then(()=>window.AsetSettings?.loadPinjamFullTable())" class="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer">Kembalikan</button>` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Akses peminjaman khusus Pengelola Barang / Admin SIMAPO.</td></tr>';
    }
  }

  /* ── TAB 4: PENGATURAN ASET (RUANGAN KIR, PEJABAT BAST, KATEGORI) ─────── */
  async function ensureBastData(force = false) {
    if (_bastData.ruangan.length && !force) return _bastData;
    try {
      const r = await fetch('/api/simapo/bast-list');
      const j = await r.json().catch(() => ({}));
      if (j.ok && j.data) _bastData = j.data;
    } catch (_) {}
    return _bastData;
  }

  async function loadPengaturanAll() {
    await Promise.all([
      ensureBastData(true).then(renderRuanganTable),
      loadPejabatSettings(),
      loadKategoriList(),
      loadBastHistory(),
    ]);
  }

  async function loadBastHistory() {
    const tbody = d.getElementById('asetBastHistoryBody');
    if (!tbody) return;
    try {
      const r = await fetch('/api/simapo/bast-history');
      const j = await r.json().catch(() => ({}));
      const items = Array.isArray(j.data) ? j.data : [];
      if (!items.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-xs text-slate-400">Belum ada riwayat Berita Acara Serah Terima (BAST).</td></tr>';
        return;
      }
      tbody.innerHTML = items.slice(0, 20).map((b) => `
        <tr class="border-b border-slate-100 dark:border-slate-800/80">
          <td class="px-4 py-2.5 font-mono text-xs font-bold text-primary whitespace-nowrap">${esc(b.nomor || '-')}</td>
          <td class="px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-white">${esc(b.pegawai_nama || '-')}<div class="text-[10px] font-mono text-slate-400">${esc(b.pegawai_nip || '')}</div></td>
          <td class="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(String(b.tanggal || b.createdat || '-').slice(0, 10))}</td>
          <td class="px-4 py-2.5 font-mono text-xs font-bold text-slate-800 dark:text-slate-200 text-right whitespace-nowrap">${esc(b.total_aset || 0)} unit • ${esc(formatRp(b.total_nilai))}</td>
        </tr>
      `).join('');
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-xs text-slate-400">Akses riwayat BAST khusus Pengelola Barang.</td></tr>';
    }
  }

  function downloadPermen47Excel() {
    w.open('/api/simapo/laporan-permen47/xlsx', '_blank', 'noopener');
  }

  function downloadKartuPemeliharaanExcel() {
    w.open('/api/simapo/kartu-pemeliharaan/xlsx', '_blank', 'noopener');
  }

  /* ── MOBILE #view-aset SUB-MENU (Aset Saya | Pemeliharaan | Pengaturan) ── */
  let _mAsetTab = 'aset';

  function switchMobileAsetTab(tab) {
    const valid = ['aset', 'pemeliharaan', 'pengaturan', 'laporan', 'tiket'];
    _mAsetTab = valid.includes(tab) ? tab : 'aset';
    togglePanel('mobileAsetTabUtama', _mAsetTab === 'aset');
    togglePanel('mobileAsetTabPemeliharaan', _mAsetTab === 'pemeliharaan');
    togglePanel('mobileAsetTabPengaturan', _mAsetTab === 'pengaturan');
    togglePanel('mobileAsetTabLaporan', _mAsetTab === 'laporan');
    togglePanel('mobileAsetTabTiket', _mAsetTab === 'tiket');

    d.querySelectorAll('[data-m-aset-tab]').forEach((btn) => {
      const t = btn.dataset.mAsetTab;
      const act = t === _mAsetTab;
      if (t === 'laporan' || t === 'tiket') {
        btn.className = act
          ? 'py-2 px-3 rounded-xl bg-[#2563eb] text-white border border-[#2563eb] text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer'
          : 'py-2 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-500 text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer';
      } else {
        btn.className = act
          ? 'flex-1 py-2 px-2 rounded-xl bg-[#2563eb] text-white text-[11px] font-bold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1'
          : 'flex-1 py-2 px-2 rounded-xl text-slate-600 dark:text-slate-300 text-[11px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1';
      }
    });

    if (_mAsetTab === 'pemeliharaan') loadMobilePemeliharaan();
    if (_mAsetTab === 'pengaturan') loadMobilePengaturan();
    if (_mAsetTab === 'laporan') loadMobileLaporan();
    if (_mAsetTab === 'tiket') loadMobileTiket();
  }

  async function loadMobileLaporan() {
    const box = d.getElementById('mobileAsetLaporanSummary');
    if (!box) return;
    box.innerHTML = '<div class="py-6 text-center text-xs text-slate-400">Memuat ringkasan Permen 47...</div>';
    try {
      const tahun = new Date().getFullYear();
      const r = await fetch(`/api/simapo/laporan-permen47?periode=tahunan&tahun=${tahun}`);
      const j = await r.json().catch(() => ({}));
      const summary = j.summary || j.ringkasan || {};
      const rows = Array.isArray(j.data) ? j.data : (Array.isArray(j.items) ? j.items : []);
      const totalUnit = summary.total_unit ?? summary.totalUnit ?? rows.length;
      const totalNilai = summary.total_nilai ?? summary.totalNilai ?? rows.reduce((a, b) => a + Number(b.harga || b.nilai || 0), 0);
      box.innerHTML = `
        <div class="grid grid-cols-2 gap-2">
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
            <div class="text-[10px] text-slate-400 font-semibold">Total Barang (${tahun})</div>
            <div class="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">${esc(String(totalUnit))}</div>
          </div>
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
            <div class="text-[10px] text-slate-400 font-semibold">Total Nilai BMD</div>
            <div class="text-sm font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5 truncate">${esc(formatRp(totalNilai))}</div>
          </div>
        </div>
        <p class="text-[11px] text-slate-500 dark:text-slate-400">Tekan tombol <strong>Excel</strong> di atas untuk mengunduh format lengkap Permendagri 47/2021.</p>
      `;
    } catch (err) {
      box.innerHTML = `<div class="py-5 text-center text-xs text-rose-500">Gagal memuat laporan: ${esc(err?.message)}</div>`;
    }
  }

  async function loadMobileTiket() {
    const tBox = d.getElementById('mobileAsetTiketList');
    const pBox = d.getElementById('mobileAsetPinjamList');
    if (tBox) tBox.innerHTML = '<div class="py-5 text-center text-xs text-slate-400">Memuat tiket kerusakan...</div>';
    if (pBox) pBox.innerHTML = '<div class="py-5 text-center text-xs text-slate-400">Memuat daftar peminjaman...</div>';
    try {
      const [tRes, pRes] = await Promise.allSettled([
        fetch('/api/simapo/admin-tiket-list').then((r) => r.json()),
        fetch('/api/simapo/admin-pinjam-list').then((r) => r.json())
      ]);
      if (tBox) {
        const items = (tRes.status === 'fulfilled' && Array.isArray(tRes.value?.data)) ? tRes.value.data : [];
        tBox.innerHTML = items.length ? items.slice(0, 20).map((t) => `
          <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shadow-xs space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(t.judul || t.nomortiket || '-')}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-[#2563eb] dark:text-blue-300 shrink-0">${esc(t.status || 'MENUNGGU')}</span>
            </div>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">${esc(t.nama_pelapor || t.userid || '-')} • ${esc(t.deskripsi || '')}</p>
            <div class="flex items-center gap-1.5">
              <button type="button" onclick="window.AsetSettings?.updateTiketStatus('${esc(t.id)}','DIPROSES').then(()=>window.AsetSettings?.loadMobileTiket())" class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[11px] font-bold cursor-pointer">Proses</button>
              <button type="button" onclick="window.AsetSettings?.updateTiketStatus('${esc(t.id)}','SELESAI').then(()=>window.AsetSettings?.loadMobileTiket())" class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold cursor-pointer">Selesai</button>
            </div>
          </div>
        `).join('') : '<div class="p-5 text-center text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800">Tidak ada tiket kerusakan aset saat ini.</div>';
      }
      if (pBox) {
        const rows = (pRes.status === 'fulfilled' && Array.isArray(pRes.value?.data)) ? pRes.value.data : [];
        pBox.innerHTML = rows.length ? rows.slice(0, 20).map((p) => {
          const st = String(p.status || 'MENUNGGU').toUpperCase();
          return `
            <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shadow-xs space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(p.nama_barang || '-')}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0">${esc(st)}</span>
              </div>
              <p class="text-[11px] text-slate-500 dark:text-slate-400">${esc(p.nama_peminjam || p.userid || '-')} • <span class="font-mono">${esc(p.tanggalmulai || '-')} s/d ${esc(p.tanggalselesai || '-')}</span></p>
              ${st === 'MENUNGGU' ? `<div class="flex items-center gap-1.5 pt-1"><button type="button" onclick="window.handleAdminPinjamAction?.('${esc(p.id)}','DIPINJAM').then(()=>window.AsetSettings?.loadMobileTiket())" class="px-2.5 py-1 rounded-lg bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer">Setujui</button><button type="button" onclick="window.handleAdminPinjamAction?.('${esc(p.id)}','DITOLAK').then(()=>window.AsetSettings?.loadMobileTiket())" class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 text-[11px] font-bold cursor-pointer">Tolak</button></div>` : ''}
            </div>
          `;
        }).join('') : '<div class="p-5 text-center text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800">Belum ada riwayat peminjaman unit.</div>';
      }
    } catch (_) {}
  }

  async function loadMobilePemeliharaan() {
    const box = d.getElementById('mobileAsetPemeliharaanList');
    if (!box) return;
    box.innerHTML = '<div class="py-8 text-center text-xs text-slate-400">Memuat riwayat pemeliharaan...</div>';
    try {
      const r = await fetch('/api/stitch/aset/pemeliharaan');
      const j = await r.json().catch(() => ({}));
      const rows = Array.isArray(j.data) ? j.data : [];
      if (!rows.length) {
        box.innerHTML = '<div class="p-6 text-center text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800">Belum ada catatan pemeliharaan aset.</div>';
        return;
      }
      box.innerHTML = rows.slice(0, 30).map((p) => `
        <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shadow-xs flex flex-col gap-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(p.nama_barang || '-')}</span>
            <span class="font-mono text-[11px] font-bold text-primary shrink-0">${esc(formatRp(p.biaya))}</span>
          </div>
          <div class="text-[11px] text-slate-600 dark:text-slate-300">${esc(p.jenis_pemeliharaan || '-')} • ${esc(p.nama_penyedia || '-')}</div>
          <div class="flex items-center justify-between text-[10px] text-slate-400 font-mono">
            <span>${esc(String(p.tgl_pemeliharaan || '-').slice(0, 10))}</span>
            <span class="truncate max-w-[180px]">${esc(p.keterangan || '')}</span>
          </div>
        </div>
      `).join('');
    } catch (err) {
      box.innerHTML = `<div class="p-6 text-center text-xs text-rose-500">Gagal memuat: ${esc(err?.message)}</div>`;
    }
  }

  async function loadMobilePengaturan() {
    const box = d.getElementById('mobileAsetRuanganList');
    if (!box) return;
    box.innerHTML = '<div class="py-6 text-center text-xs text-slate-400">Memuat daftar ruangan KIR...</div>';
    await ensureBastData(true);
    const list = _bastData.ruangan || [];
    if (!list.length) {
      box.innerHTML = '<div class="p-5 text-center text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800">Belum ada ruangan KIR terdaftar.</div>';
      return;
    }
    box.innerHTML = list.map((r, i) => `
      <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shadow-xs flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(r.nama || '-')} <span class="font-mono text-[10px] text-primary">(${esc(r.kode || '-')})</span></div>
          <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">PJ: ${esc(r.penanggung_nama || 'Belum ditetapkan')}</div>
        </div>
        <button type="button" onclick="window.AsetSettings?.openRuanganModal(${i})" class="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#2563eb] dark:text-blue-300 text-[11px] font-bold shrink-0 cursor-pointer">Atur PJ</button>
      </div>
    `).join('');
  }

  function renderRuanganTable() {
    const tbody = d.getElementById('asetRuanganBody');
    if (!tbody) return;
    const list = _bastData.ruangan || [];
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="py-8 text-center text-xs text-slate-400">Belum ada ruangan KIR terdaftar.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map((r, i) => `
      <tr class="border-b border-slate-100 dark:border-slate-800/80">
        <td class="px-4 py-2.5 font-mono text-xs font-bold text-primary">${esc(r.kode || '-')}</td>
        <td class="px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-white">${esc(r.nama || '-')}<div class="text-[10px] font-normal text-slate-400">${esc(r.keterangan || '')}</div></td>
        <td class="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">${esc(r.penanggung_nama || 'Belum ditetapkan')}<div class="text-[10px] font-mono text-slate-400">${esc(r.penanggung_nip || '')}</div></td>
        <td class="px-4 py-2.5 text-right"><button type="button" onclick="window.AsetSettings?.openRuanganModal(${i})" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 text-slate-700 dark:text-slate-200 hover:text-[#2563eb] text-[11px] font-bold cursor-pointer">Atur PJ</button></td>
      </tr>
    `).join('');
  }

  async function openRuanganModal(idx = -1) {
    if (!w.Swal) return;
    await ensureBastData();
    const existing = idx >= 0 ? (_bastData.ruangan || [])[idx] : null;
    const pegOpts = ['<option value="">— Pilih Penanggung Jawab Ruangan —</option>']
      .concat((_bastData.pegawai || []).map((p) => `<option value="${esc(p.id)}" data-nama="${esc(p.nama)}" data-nip="${esc(p.nip)}" ${existing && String(existing.penanggung_id || '') === String(p.id) ? 'selected' : ''}>${esc(p.nama)} (${esc(p.nip || '-')})</option>`))
      .join('');

    const { value: fv } = await w.Swal.fire({
      title: existing ? 'Edit Ruangan & PJ KIR' : 'Tambah Ruangan KIR Baru',
      width: 520,
      html: `
        <div class="text-left flex flex-col gap-3 text-xs">
          <div class="grid grid-cols-3 gap-2.5">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Kode Ruang *</label>
              <input id="swRgKode" type="text" value="${esc(existing?.kode || '')}" placeholder="R-01" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nama Ruangan *</label>
              <input id="swRgNama" type="text" value="${esc(existing?.nama || '')}" placeholder="Ruang Rapat Utama" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
          </div>
          <div>
            <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Penanggung Jawab (PJ) Ruangan</label>
            <select id="swRgPj" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${pegOpts}</select>
          </div>
          <div>
            <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Keterangan</label>
            <input id="swRgKet" type="text" value="${esc(existing?.keterangan || '')}" placeholder="Lantai / Gedung (opsional)" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Simpan Ruangan',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      didOpen: (el) => refreshPickers(el),
      preConfirm: () => {
        const sel = d.getElementById('swRgPj');
        const opt = sel?.selectedOptions?.[0];
        return {
          id: existing?.id || undefined,
          kode: (d.getElementById('swRgKode')?.value || '').trim(),
          nama: (d.getElementById('swRgNama')?.value || '').trim(),
          keterangan: (d.getElementById('swRgKet')?.value || '').trim(),
          penanggung_id: sel?.value || '',
          penanggung_nama: opt?.dataset?.nama || '',
          penanggung_nip: opt?.dataset?.nip || '',
        };
      },
    });
    if (!fv || !fv.nama) return;
    try {
      const r = await fetch('/api/simapo/bast-ruangan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fv),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      w.Swal.fire({ icon: 'success', title: 'Ruangan Tersimpan', text: `Data ruangan "${fv.nama}" berhasil diperbarui.` });
      await ensureBastData(true);
      renderRuanganTable();
    } catch (err) {
      w.Swal.fire({ icon: 'error', title: 'Gagal', text: err?.message || 'Koneksi terganggu.' });
    }
  }

  async function loadPejabatSettings() {
    try {
      const r = await fetch('/api/simapo/pengaturan-get');
      const j = await r.json().catch(() => ({}));
      const data = j.data || {};
      ['sekda_nama', 'sekda_nip', 'sekda_jabatan', 'sekda_alamat', 'p1_jabatan', 'p1_alamat'].forEach((k) => {
        const el = d.querySelector(`[data-aset-set-field="${k}"]`);
        if (el) el.value = data[k] || '';
      });
    } catch (_) {}
  }

  async function savePejabatSettings(btnEl) {
    const payload = {};
    ['sekda_nama', 'sekda_nip', 'sekda_jabatan', 'sekda_alamat', 'p1_jabatan', 'p1_alamat'].forEach((k) => {
      const el = d.querySelector(`[data-aset-set-field="${k}"]`);
      if (el) payload[k] = el.value.trim();
    });
    const orig = btnEl ? btnEl.innerHTML : '';
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Menyimpan...'; }
    try {
      const r = await fetch('/api/simapo/pengaturan-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      if (w.Swal) w.Swal.fire({ icon: 'success', title: 'Pengaturan Disimpan', text: 'Data penandatangan BAST & KIR berhasil disimpan.' });
    } catch (err) {
      if (w.Swal) w.Swal.fire({ icon: 'error', title: 'Gagal', text: err?.message || 'Koneksi terganggu.' });
    } finally {
      if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = orig; }
    }
  }

  async function loadKategoriList() {
    const box = d.getElementById('asetKategoriList');
    if (!box) return;
    try {
      const r = await fetch('/api/simapo/kategori-list');
      const j = await r.json().catch(() => ({}));
      _kategoriList = Array.isArray(j.data) ? j.data : [];
      if (!_kategoriList.length) {
        box.innerHTML = '<div class="text-xs text-slate-400 py-4 text-center">Belum ada kategori barang.</div>';
        return;
      }
      box.innerHTML = _kategoriList.map((k) => `
        <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70">
          <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">${esc(k.nama)}</span>
          <button type="button" onclick="window.AsetSettings?.deleteKategori('${esc(k.id)}')" class="text-rose-500 hover:text-rose-700 text-[11px] font-bold cursor-pointer">Hapus</button>
        </div>
      `).join('');
    } catch (_) {
      box.innerHTML = '<div class="text-xs text-slate-400 py-4 text-center">Akses kategori khusus Pengelola Barang.</div>';
    }
  }

  async function addKategori() {
    const inp = d.getElementById('asetNewKategoriInput');
    const nama = (inp?.value || '').trim();
    if (!nama) return;
    try {
      const r = await fetch('/api/simapo/kategori-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      if (inp) inp.value = '';
      loadKategoriList();
    } catch (err) {
      if (w.Swal) w.Swal.fire('Gagal', err?.message || 'Gagal menambah kategori.', 'error');
    }
  }

  async function deleteKategori(id) {
    try {
      const r = await fetch('/api/simapo/kategori-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      loadKategoriList();
    } catch (err) {
      if (w.Swal) w.Swal.fire('Gagal', err?.message || 'Kategori mungkin masih digunakan.', 'error');
    }
  }

  /* ── TAB 5: LAPORAN BARANG PERMEN 47 (FORMAT PERMENDAGRI NO. 47) ──────── */
  let _p47DraftItems = [];
  let _p47RekeningList = [];
  let _p47RekeningLoaded = false;
  let _p47PksLoadedYear = null;
  let _p47PksPrograms = [];
  let _p47PksKegiatan = [];
  let _p47SubKegCache = [];
  let _p47SuggestRows = [];
  let _p47SuggestTimer = null;
  let _p47PickedItem = null; // { barang_id, kode_barang, kode_rekening, nama }

  function _p47ActiveYear() {
    const tglVal = String(d.getElementById('p47Tgl')?.value || '').trim();
    const yTgl = parseInt(tglVal.slice(0, 4), 10);
    if (yTgl >= 2020 && yTgl <= 2100) return yTgl;
    const yFilter = parseInt(d.getElementById('permen47Tahun')?.value, 10);
    if (yFilter >= 2020 && yFilter <= 2100) return yFilter;
    return new Date().getFullYear();
  }

  function _p47RefreshSelects() {
    const wrap = d.getElementById('permen47FormWrap');
    if (wrap) refreshPickers(wrap);
  }

  async function loadPermen47Master() {
    if (_p47RekeningLoaded) return;
    const sel = d.getElementById('p47ItemRekening');
    try {
      const r = await fetch('/api/simapo/penerimaan');
      const j = await r.json().catch(() => ({}));
      const data = j?.data || (Array.isArray(j) ? j[0]?.data : null) || {};
      _p47RekeningList = Array.isArray(data.rekening) ? data.rekening : [];
      _p47RekeningLoaded = true;
      if (sel) {
        sel.innerHTML = '<option value="">-- Pilih Rekening Belanja (opsional) --</option>' +
          _p47RekeningList.map((rk) => `<option value="${esc(rk.kode)}" data-uraian="${esc(rk.uraian || '')}">${esc(rk.kode)} — ${esc(rk.uraian || '')}</option>`).join('');
        _p47RefreshSelects();
      }
    } catch { /* ignore */ }
  }

  function _p47RenderPksOptions({ programId = '', kegiatanId = '', subKegId = '' } = {}) {
    const progSel = d.getElementById('p47Program');
    const kegSel = d.getElementById('p47Kegiatan');
    const subSel = d.getElementById('p47SubKegSelect');

    if (progSel) {
      progSel.innerHTML = '<option value="">-- Semua Program --</option>' +
        _p47PksPrograms.map((p) => `<option value="${esc(p.id)}">${esc(p.kode)} — ${esc(p.nama)}</option>`).join('');
      progSel.value = programId ? String(programId) : '';
    }

    const kegList = programId
      ? _p47PksKegiatan.filter((k) => String(k.program_id) === String(programId))
      : _p47PksKegiatan;
    if (kegSel) {
      kegSel.innerHTML = '<option value="">-- Semua Kegiatan --</option>' +
        kegList.map((k) => `<option value="${esc(k.id)}">${esc(k.kode)} — ${esc(k.nama)}</option>`).join('');
      kegSel.value = kegiatanId && kegList.some((k) => String(k.id) === String(kegiatanId)) ? String(kegiatanId) : '';
    }

    const subList = kegiatanId
      ? _p47SubKegCache.filter((s) => String(s.kegiatan_id) === String(kegiatanId))
      : programId
        ? _p47SubKegCache.filter((s) => String(s.program_id) === String(programId))
        : _p47SubKegCache;
    if (subSel) {
      subSel.innerHTML = '<option value="">-- Pilih Sub Kegiatan --</option>' +
        subList.map((s) => `<option value="${esc(s.id)}">${esc(s.kode)} — ${esc(s.nama)}</option>`).join('');
      subSel.value = subKegId && subList.some((s) => String(s.id) === String(subKegId)) ? String(subKegId) : '';
    }
    _p47RefreshSelects();
  }

  async function loadPermen47PksPrograms(forceYear) {
    const tahun = forceYear || _p47ActiveYear();
    const lbl = d.getElementById('p47PksYearLabel');
    if (lbl) lbl.textContent = `TA ${tahun}`;
    if (_p47PksLoadedYear === tahun) return;
    _p47PksLoadedYear = tahun;
    const subSel = d.getElementById('p47SubKegSelect');
    if (subSel) subSel.innerHTML = '<option value="">Memuat Sub Kegiatan...</option>';
    const fetchArr = async (url) => {
      const r = await fetch(url);
      const j = await r.json().catch(() => []);
      return Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
    };
    try {
      let [progs, kegs, subs] = await Promise.all([
        fetchArr(`/api/simapo/pks-list?type=program&tahun=${encodeURIComponent(tahun)}`),
        fetchArr(`/api/simapo/pks-list?type=kegiatan&tahun=${encodeURIComponent(tahun)}`),
        fetchArr(`/api/simapo/pks-list?type=subkegiatan&tahun=${encodeURIComponent(tahun)}`),
      ]);
      if (!subs.length && !progs.length) {
        [progs, kegs, subs] = await Promise.all([
          fetchArr('/api/simapo/pks-list?type=program'),
          fetchArr('/api/simapo/pks-list?type=kegiatan'),
          fetchArr('/api/simapo/pks-list?type=subkegiatan'),
        ]);
      }
      _p47PksPrograms = progs;
      _p47PksKegiatan = kegs;
      _p47SubKegCache = subs;
      _p47RenderPksOptions();
    } catch {
      if (subSel) subSel.innerHTML = '<option value="">Gagal memuat Sub Kegiatan</option>';
    }
  }

  function onPermen47ProgramChange() {
    const progId = String(d.getElementById('p47Program')?.value || '').trim();
    const curKegId = String(d.getElementById('p47Kegiatan')?.value || '').trim();
    const curSubId = String(d.getElementById('p47SubKegSelect')?.value || '').trim();
    _p47RenderPksOptions({ programId: progId, kegiatanId: curKegId, subKegId: curSubId });
  }

  function onPermen47KegiatanChange() {
    const kegId = String(d.getElementById('p47Kegiatan')?.value || '').trim();
    const foundKeg = _p47PksKegiatan.find((k) => String(k.id) === kegId);
    const progId = foundKeg ? String(foundKeg.program_id || '') : String(d.getElementById('p47Program')?.value || '').trim();
    const curSubId = String(d.getElementById('p47SubKegSelect')?.value || '').trim();
    _p47RenderPksOptions({ programId: progId, kegiatanId: kegId, subKegId: curSubId });
  }

  function onPermen47SubKegChange() {
    const subId = String(d.getElementById('p47SubKegSelect')?.value || '').trim();
    const found = _p47SubKegCache.find((s) => String(s.id) === subId);
    if (!found) return;
    // Otomatis sinkronkan Program & Kegiatan mengikuti Sub Kegiatan terpilih
    _p47RenderPksOptions({
      programId: found.program_id || '',
      kegiatanId: found.kegiatan_id || '',
      subKegId: found.id,
    });
    const kodeEl = d.getElementById('p47SubKeg');
    const urEl = d.getElementById('p47SubKegUraian');
    if (kodeEl) kodeEl.value = found.kode || '';
    if (urEl) urEl.value = found.nama || '';
    // Jika sub kegiatan memiliki kode_rekening dan dropdown rekening belum dipilih, cocokkan otomatis
    const rekEl = d.getElementById('p47ItemRekening');
    if (rekEl && !rekEl.value && Array.isArray(found.kode_rekening) && found.kode_rekening.length) {
      const match = Array.from(rekEl.options).find((o) => found.kode_rekening.includes(o.value));
      if (match) {
        rekEl.value = match.value;
        _p47RefreshSelects();
      }
    }
  }

  function onPermen47TglChange() {
    const y = _p47ActiveYear();
    if (y !== _p47PksLoadedYear) loadPermen47PksPrograms(y);
  }

  function updatePermen47ItemPreview() {
    const el = d.getElementById('p47ItemSubPreview');
    if (!el) return;
    const vol = Math.max(0, parseFloat(d.getElementById('p47ItemJumlah')?.value) || 0);
    const harga = Math.max(0, parseFloat(d.getElementById('p47ItemHarga')?.value) || 0);
    el.textContent = `Subtotal: ${formatRp(vol * harga)}`;
  }

  function hidePermen47Suggest() {
    const box = d.getElementById('p47ItemSuggest');
    if (box) box.classList.add('hidden');
  }

  function onPermen47ItemSearch(rawQ) {
    const q = String(rawQ || '').trim();
    if (_p47PickedItem && _p47PickedItem.nama !== q) _p47PickedItem = null;
    clearTimeout(_p47SuggestTimer);
    const box = d.getElementById('p47ItemSuggest');
    if (!box) return;
    if (q.length < 2) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    _p47SuggestTimer = setTimeout(async () => {
      try {
        const instId = (localStorage.getItem('MY_INSTANSI') || localStorage.getItem('_sess_inst') || 'bapperida').trim() || 'bapperida';
        const r = await fetch(`/api/simapo/standar-harga-list?q=${encodeURIComponent(q)}&limit=25&instansi_id=${encodeURIComponent(instId)}`);
        let rows = await r.json().catch(() => []);
        if (!Array.isArray(rows)) rows = Array.isArray(rows?.data) ? rows.data : [];
        _p47SuggestRows = rows;
        if (!rows.length) {
          box.innerHTML = '<div class="px-3 py-2 text-[11px] text-on-surface-variant">Tidak ditemukan di Master/SSH — tetap bisa diinput manual.</div>';
          box.classList.remove('hidden');
          return;
        }
        box.innerHTML = rows.map((it, idx) => {
          const isMaster = it.source === 'MASTER';
          const tagCls = isMaster ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-blue-50 text-blue-700 border-blue-200';
          const tagTxt = isMaster ? `Master • Stok ${it.stok ?? 0}` : `${esc(it.source || 'SSH')}${it.tahun ? ` ${it.tahun}` : ''}`;
          return `
            <button type="button" onmousedown="event.preventDefault(); window.AsetSettings?.pickPermen47Suggest(${idx})" class="w-full text-left px-3 py-2 hover:bg-surface-container-low transition-colors cursor-pointer flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="text-xs font-semibold text-on-surface truncate">${esc(it.nama || '')}</div>
                ${it.spesifikasi ? `<div class="text-[11px] text-on-surface-variant truncate">${esc(it.spesifikasi)}</div>` : ''}
                <div class="flex flex-wrap items-center gap-1.5 mt-0.5">
                  <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold ${tagCls}">${tagTxt}</span>
                  ${it.kode_rekening ? `<span class="text-[10px] font-mono text-on-surface-variant">${esc(it.kode_rekening)}</span>` : ''}
                </div>
              </div>
              <div class="text-right shrink-0">
                <div class="text-xs font-mono font-bold text-primary tabular-nums">${formatRp(it.harga || 0)}</div>
                <div class="text-[10px] text-on-surface-variant">per ${esc(it.satuan || 'Unit')}</div>
              </div>
            </button>`;
        }).join('');
        box.classList.remove('hidden');
      } catch {
        box.classList.add('hidden');
      }
    }, 200);
  }

  function pickPermen47Suggest(idx) {
    const it = _p47SuggestRows[idx];
    if (!it) return;
    _p47PickedItem = {
      barang_id: it.barang_id || '',
      kode_barang: it.kode_barang || '',
      kode_rekening: it.kode_rekening || '',
      nama: it.nama || '',
    };
    const nmEl = d.getElementById('p47ItemNama');
    const spEl = d.getElementById('p47ItemSpek');
    const satEl = d.getElementById('p47ItemSatuan');
    const hrgEl = d.getElementById('p47ItemHarga');
    const rekEl = d.getElementById('p47ItemRekening');
    if (nmEl) nmEl.value = it.nama || '';
    if (spEl) spEl.value = it.spesifikasi || '';
    if (satEl) satEl.value = it.satuan || 'Unit';
    if (hrgEl) hrgEl.value = Number(it.harga || 0) || '';
    if (rekEl && it.kode_rekening && !rekEl.value) {
      const match = Array.from(rekEl.options).find((o) => o.value === it.kode_rekening);
      if (match) rekEl.value = match.value;
    }
    hidePermen47Suggest();
    updatePermen47ItemPreview();
  }

  d.addEventListener('click', (ev) => {
    const box = d.getElementById('p47ItemSuggest');
    const inp = d.getElementById('p47ItemNama');
    if (box && !box.classList.contains('hidden') && !box.contains(ev.target) && ev.target !== inp) {
      box.classList.add('hidden');
    }
  });

  function toggleFormPermen47(forceState) {
    const wrap = d.getElementById('permen47FormWrap');
    if (!wrap) return;
    const show = typeof forceState === 'boolean' ? forceState : wrap.classList.contains('hidden');
    wrap.classList.toggle('hidden', !show);
    if (show) {
      const tglEl = d.getElementById('p47Tgl');
      if (tglEl && !tglEl.value) tglEl.value = new Date().toISOString().slice(0, 10);
      loadPermen47Master();
      loadPermen47PksPrograms();
      updatePermen47ItemPreview();
    }
  }

  function renderPermen47DraftItems() {
    const box = d.getElementById('p47DraftItems');
    const totEl = d.getElementById('p47DraftTotal');
    const total = _p47DraftItems.reduce((s, it) => s + (Number(it.volume || 1) * Number(it.harga_satuan || 0)), 0);
    if (totEl) totEl.textContent = `Total: ${formatRp(total)}`;
    if (!box) return;
    if (!_p47DraftItems.length) {
      box.innerHTML = 'Belum ada item barang ditambahkan.';
      return;
    }
    box.innerHTML = _p47DraftItems.map((it, idx) => `
      <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-on-surface truncate">
            ${esc(it.nama_barang)}${it.spesifikasi ? ` <span class="font-normal text-on-surface-variant">(${esc(it.spesifikasi)})</span>` : ''}
          </div>
          <div class="text-[11px] text-on-surface-variant flex flex-wrap items-center gap-2 mt-0.5">
            <span class="font-mono tabular-nums">${it.volume} ${esc(it.satuan)} &times; ${formatRp(it.harga_satuan)}</span>
            ${it.kode_rekening ? `<span class="font-mono text-[10px] text-primary">${esc(it.kode_rekening)}${it.uraian_belanja ? ` — ${esc(it.uraian_belanja)}` : ''}</span>` : ''}
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="font-mono font-bold text-primary text-xs tabular-nums">${formatRp(it.volume * it.harga_satuan)}</span>
          <button type="button" onclick="window.AsetSettings?.removePermen47Item(${idx})" class="w-6 h-6 rounded-md hover:bg-error/10 text-error font-bold text-sm cursor-pointer">&times;</button>
        </div>
      </div>`).join('');
  }

  function addPermen47Item() {
    const nama = String(d.getElementById('p47ItemNama')?.value || '').trim();
    const spek = String(d.getElementById('p47ItemSpek')?.value || '').trim();
    const vol = Math.max(0.01, parseFloat(d.getElementById('p47ItemJumlah')?.value) || 1);
    const sat = String(d.getElementById('p47ItemSatuan')?.value || 'Unit').trim() || 'Unit';
    const harga = Math.max(0, parseFloat(d.getElementById('p47ItemHarga')?.value) || 0);
    const rekEl = d.getElementById('p47ItemRekening');
    const kodeRek = String(rekEl?.value || '').trim() || (_p47PickedItem?.kode_rekening || '');
    const optRek = rekEl?.selectedOptions?.[0];
    const uraianBelanja = String(optRek?.dataset?.uraian || '').trim();
    if (!nama) {
      if (w.Swal) w.Swal.fire({ icon: 'warning', title: 'Nama Barang Kosong', text: 'Pilih dari daftar atau ketik nama barang terlebih dahulu.' });
      return;
    }
    const picked = _p47PickedItem && _p47PickedItem.nama === nama ? _p47PickedItem : null;
    _p47DraftItems.push({
      barang_id: picked?.barang_id || '',
      kode_barang: picked?.kode_barang || '',
      nama_barang: nama,
      spesifikasi: spek,
      volume: vol,
      satuan: sat,
      harga_satuan: harga,
      kode_rekening: kodeRek,
      uraian_belanja: uraianBelanja,
    });
    _p47PickedItem = null;
    if (d.getElementById('p47ItemNama')) d.getElementById('p47ItemNama').value = '';
    if (d.getElementById('p47ItemSpek')) d.getElementById('p47ItemSpek').value = '';
    if (d.getElementById('p47ItemJumlah')) d.getElementById('p47ItemJumlah').value = '1';
    if (d.getElementById('p47ItemHarga')) d.getElementById('p47ItemHarga').value = '';
    hidePermen47Suggest();
    updatePermen47ItemPreview();
    renderPermen47DraftItems();
  }

  function removePermen47Item(idx) {
    _p47DraftItems.splice(idx, 1);
    renderPermen47DraftItems();
  }

  async function savePermen47Nota() {
    const noNota = String(d.getElementById('p47NoNota')?.value || '').trim();
    const tglNota = String(d.getElementById('p47Tgl')?.value || new Date().toISOString().slice(0, 10)).trim();
    const penyedia = String(d.getElementById('p47Penyedia')?.value || '').trim();
    if (!noNota || !tglNota || !penyedia) {
      if (w.Swal) w.Swal.fire({ icon: 'warning', title: 'Data Nota Belum Lengkap', text: 'No. Nota/Kwitansi, Tanggal Nota, dan Nama Penyedia wajib diisi.' });
      return;
    }
    if (!_p47DraftItems.length) {
      if (w.Swal) w.Swal.fire({ icon: 'warning', title: 'Belum Ada Item', text: 'Tambahkan minimal 1 item barang terlebih dahulu.' });
      return;
    }
    const btn = d.getElementById('btnSavePermen47Nota');
    if (btn) btn.disabled = true;
    try {
      const instId = (localStorage.getItem('MY_INSTANSI') || localStorage.getItem('_sess_inst') || 'bapperida').trim() || 'bapperida';
      const kontrakVal = String(d.getElementById('p47Kontrak')?.value || 'Nota / Kwitansi').trim();
      const payload = {
        no_nota: noNota,
        tgl_nota: tglNota,
        kontrak: kontrakVal,
        bentuk_kontrak: kontrakVal,
        penyedia,
        nama_penyedia: penyedia,
        no_sp2d: String(d.getElementById('p47Sp2d')?.value || '').trim(),
        status_spj: String(d.getElementById('p47StatusSpj')?.value || 'belum_dikumpulkan').trim(),
        sub_kegiatan: String(d.getElementById('p47SubKeg')?.value || '').trim(),
        sub_kegiatan_uraian: String(d.getElementById('p47SubKegUraian')?.value || '').trim(),
        instansi_id: instId,
        items: _p47DraftItems,
      };
      const r = await fetch('/api/simapo/penerimaan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
      _p47DraftItems = [];
      ['p47NoNota', 'p47Penyedia', 'p47Sp2d', 'p47SubKeg', 'p47SubKegUraian'].forEach((id) => {
        const el = d.getElementById(id);
        if (el) el.value = '';
      });
      renderPermen47DraftItems();
      toggleFormPermen47(false);
      if (w.Swal) w.Swal.fire({ icon: 'success', title: 'Tersimpan', text: j.message || 'Penerimaan barang berhasil disimpan.' });
      await loadLaporanPermen47();
    } catch (err) {
      if (w.Swal) w.Swal.fire({ icon: 'error', title: 'Gagal Menyimpan', text: err.message });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  let _p47LastRows = [];
  let _p47LastMeta = {};
  let _p47ActiveSection = 'ALL';

  function resolvePermen47Section(r) {
    const kodeRek = String(r.kode_rekening || r.koderekening || '').trim();
    const uraian = String(r.uraian_belanja || '').trim();
    if (kodeRek) return uraian ? `${kodeRek} — ${uraian}` : kodeRek;
    const fallback = String(uraian || r.nama_kategori || '').trim();
    return fallback || 'Tanpa Kode Rekening';
  }

  function setPermen47Section(sec) {
    _p47ActiveSection = sec || 'ALL';
    renderPermen47Preview(_p47LastRows, _p47LastMeta);
  }

  function renderPermen47Preview(rows, meta) {
    _p47LastRows = rows || [];
    _p47LastMeta = meta || {};
    const container = d.getElementById('permen47PreviewContainer');
    const sumEl = d.getElementById('permen47SummaryTotal');
    if (!container) return;
    const pMap = {
      TW1: 'Triwulan I (Januari - Maret)',
      TW2: 'Triwulan II (April - Juni)',
      TW3: 'Triwulan III (Juli - September)',
      TW4: 'Triwulan IV (Oktober - Desember)',
      SM1: 'Semester I (Januari - Juni)',
      SM2: 'Semester II (Juli - Desember)',
      TAHUNAN: 'Tahunan (Januari - Desember)',
    };
    const labelPeriode = pMap[meta.periode] || meta.periode;
    const fmt = (n) => new Intl.NumberFormat('id-ID').format(Number(n) || 0);
    const leafRowsAll = (rows || []).filter((r) => !r.is_header);
    const sectionMap = new Map();
    leafRowsAll.forEach((r) => {
      const kodeRek = String(r.kode_rekening || r.koderekening || '').trim();
      const uraian = String(r.uraian_belanja || '').trim();
      const key = kodeRek || `~${resolvePermen47Section(r).toUpperCase()}`;
      const label = resolvePermen47Section(r);
      if (!sectionMap.has(key)) sectionMap.set(key, { key, name: label, kode_rekening: kodeRek, uraian_belanja: uraian, items: [], qty: 0, total: 0 });
      const grp = sectionMap.get(key);
      if (!grp.uraian_belanja && uraian && kodeRek) {
        grp.uraian_belanja = uraian;
        grp.name = `${kodeRek} — ${uraian}`;
      }
      const jml = Number(r.jumlah || r.volume) || 1;
      const tot = Number(r.total_nilai || r.total || (jml * (Number(r.harga_satuan || r.hargasatuan || r.harga) || 0))) || 0;
      grp.items.push(r);
      grp.qty += jml;
      grp.total += tot;
    });
    const sections = Array.from(sectionMap.values()).sort((a, b) => a.key.localeCompare(b.key, 'id'));
    if (_p47ActiveSection !== 'ALL' && !sections.some((s) => s.name === _p47ActiveSection)) {
      _p47ActiveSection = 'ALL';
    }
    const visibleSections = _p47ActiveSection === 'ALL' ? sections : sections.filter((s) => s.name === _p47ActiveSection);
    const totalKeseluruhan = visibleSections.reduce((a, s) => a + s.total, 0);
    if (sumEl) {
      sumEl.innerHTML = `<span class="text-on-surface-variant font-medium">Total Nilai ${_p47ActiveSection === 'ALL' ? 'Pengadaan' : esc(_p47ActiveSection)}</span><span class="font-mono font-extrabold text-primary tabular-nums">Rp ${fmt(totalKeseluruhan)}</span>`;
    }

    if (!leafRowsAll.length) {
      container.innerHTML = `<div class="p-8 text-center text-xs text-on-surface-variant bg-surface-container-low rounded-xl border border-outline-variant/30">Belum ada data pengadaan untuk <strong>${esc(labelPeriode)} Tahun ${esc(meta.tahun)}</strong>.<br>Klik <strong>Catat Pengadaan Baru</strong> di atas untuk menambahkan transaksi pengadaan barang pakai habis.</div>`;
      return;
    }

    const kodeParts = (r) => {
      if (Array.isArray(r.kode_parts)) return Array.from({ length: 7 }, (_, i) => (r.kode_parts[i] == null ? '' : String(r.kode_parts[i])));
      const parts = String(r.kode_barang || r.kodebarang || '').split('.').filter(Boolean).slice(0, 7);
      return Array.from({ length: 7 }, (_, i) => parts[i] || '');
    };
    const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const tglIndo = (v) => {
      const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${Number(m[3])} ${BULAN[Number(m[2]) - 1]} ${m[1]}` : String(v || '');
    };

    const th = (inner, attrs = '') => `<th class="p-1.5 border border-outline-variant/50 bg-surface-container-low text-on-surface font-bold text-center text-[10.5px] align-middle" ${attrs}>${inner}</th>`;
    const td = (inner, cls = '') => `<td class="p-1.5 border border-outline-variant/40 text-[11px] align-middle ${cls}">${inner == null ? '' : inner}</td>`;
    const tdNum = (v, cls = '') => td(v === '' || v == null ? '' : fmt(v), `text-right font-mono tabular-nums ${cls}`);
    const kotak = Array.from({ length: 6 }, () => th('')).join('');
    const rp = '<span class="font-semibold opacity-70">(Rp)</span>';

    const headRow1 = `<tr>${th('No.', 'rowspan="3"')}${th('Penggolongan dan Kodefikasi Barang', 'colspan="8"')}${th('Spesifikasi Nama Barang', 'rowspan="3"')}${th('Merek', 'rowspan="3"')}${th('Jumlah Barang', 'rowspan="3"')}${th('Satuan Barang', 'rowspan="3"')}${th('Harga Satuan<br>' + rp, 'rowspan="2"')}${th('Total Nilai Barang<br>' + rp, 'rowspan="2"')}${th('Total Biaya Atribusi<br>' + rp, 'rowspan="2"')}${th('Nilai Perolehan Barang<br>' + rp, 'rowspan="2"')}${th('Harga Satuan Perolehan<br>' + rp, 'rowspan="2"')}${th('Sub Kegiatan dan Rekening Anggaran Belanja Daerah atas Pengadaan Barang', 'colspan="4"')}${th('Tanggal Perolehan', 'rowspan="3"')}${th('Dokumen Sumber Perolehan', 'colspan="3"')}${th('Ket.', 'rowspan="3"')}${th('Aksi', 'rowspan="3" style="position:sticky;right:0;z-index:2;box-shadow:-4px 0 8px rgba(15,23,42,0.06);"')}</tr>`;
    const headRow2 = `<tr>${th('Kode Barang', 'rowspan="2"')}${kotak}${th('Nama Barang', 'rowspan="2"')}${th('Sub Kegiatan', 'colspan="2"')}${th('Rekening Belanja Daerah', 'colspan="2"')}${th('Bentuk Kontrak', 'rowspan="2"')}${th('Nama Penyedia', 'rowspan="2"')}${th('No.', 'rowspan="2"')}</tr>`;
    const headRow3 = `<tr>${kotak}${th(rp)}${th(rp)}${th(rp)}${th(rp)}${th(rp)}${th('Kode Sub Kegiatan')}${th('Nama Sub Kegiatan')}${th('Kode Rekening')}${th('Uraian Belanja')}</tr>`;
    const headRow4 = `<tr>${th('1')}${th('2', 'colspan="7"')}${['3', '4', '5', '6', '7', '8', '9 = 6 X 8', '10', '11 = 9 + 10', '12 = 11 : 6', '13', '14', '15', '16', '17', '18', '19', '20', '21'].map((v) => th(v)).join('')}${th('', 'style="position:sticky;right:0;z-index:2;"')}</tr>`;

    w._p47LastLeafRows = [];
    let noUrut = 0;
    const trs = visibleSections.map((sec, secIdx) => {
      const secHeader = `
        <tr class="bg-blue-50/70 dark:bg-blue-950/40">
          ${td(String.fromCharCode(65 + (secIdx % 26)), 'text-center font-extrabold text-primary font-mono')}
          <td colspan="10" class="p-2 border border-outline-variant/40 text-xs font-extrabold text-primary uppercase tracking-wide">${esc(sec.name)} <span class="font-normal text-[10.5px] text-on-surface-variant ml-1">(${sec.items.length} item)</span></td>
          ${tdNum(sec.qty, 'font-extrabold text-on-surface')}
          ${td('')}
          ${td('')}
          ${tdNum(sec.total, 'font-extrabold text-primary')}
          ${td('')}
          ${tdNum(sec.total, 'font-extrabold text-primary')}
          ${Array.from({ length: 10 }, () => td('')).join('')}
          <td class="p-1 border border-outline-variant/40 bg-blue-50/70 dark:bg-blue-950/40" style="position:sticky;right:0;"></td>
        </tr>`;

      const itemRows = sec.items.map((r) => {
        noUrut += 1;
        const leafIdx = w._p47LastLeafRows.length;
        w._p47LastLeafRows.push(r);
        const jumlah = Number(r.jumlah || r.volume) || 1;
        const harga = Number(r.harga_satuan || r.hargasatuan || r.harga) || 0;
        const total = Number(r.total_nilai || r.total || (jumlah * harga)) || 0;
        const atribusi = Number(r.biaya_atribusi) || 0;
        const perolehan = Number(r.nilai_perolehan) || total;
        const hsp = Number(r.harga_satuan_perolehan) || (jumlah > 0 ? Math.round(perolehan / jumlah) : harga);
        const c = [td(noUrut, 'text-center text-on-surface-variant font-mono tabular-nums')];
        kodeParts(r).forEach((k) => c.push(td(esc(k), 'text-center font-mono text-[10.5px]')));
        c.push(td(esc(r.nama_barang || r.nama || ''), 'font-bold text-on-surface'));
        c.push(td(esc(r.spesifikasi || ''), 'text-on-surface-variant'));
        c.push(td(esc(r.merek || ''), 'text-on-surface-variant'));
        c.push(tdNum(jumlah));
        c.push(td(esc(r.satuan || 'Unit'), 'text-center text-on-surface-variant'));
        c.push(tdNum(harga));
        c.push(tdNum(total, 'font-bold text-primary'));
        c.push(tdNum(atribusi));
        c.push(tdNum(perolehan, 'font-bold'));
        c.push(tdNum(hsp));
        c.push(td(esc(r.sub_kegiatan || ''), 'text-center font-mono text-[10.5px]'));
        c.push(td(esc(r.nama_sub_kegiatan || ''), 'text-on-surface-variant'));
        c.push(td(esc(r.kode_rekening || ''), 'text-center font-mono text-[10.5px]'));
        c.push(td(esc(r.uraian_belanja || sec.name), 'text-on-surface-variant'));
        c.push(td(esc(tglIndo(r.tgl_nota || r.tanggal || r.tgl)), 'text-center whitespace-nowrap'));
        c.push(td(esc(r.bentuk_kontrak || r.kontrak || ''), 'text-on-surface-variant'));
        c.push(td(esc(r.nama_penyedia || r.penyedia || ''), 'text-on-surface-variant'));
        c.push(td(esc(r.dokumen_sumber || r.no_bukti || r.no_nota || ''), 'text-on-surface-variant'));
        c.push(td(esc(r.keterangan || r.ket || ''), 'text-on-surface-variant'));
        const aksiHtml = r.detail_id
          ? `<div class="inline-flex items-center gap-1"><button type="button" onclick="window.AsetSettings?.openEditPermen47Row(${leafIdx})" class="px-2 py-1 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-[10.5px] font-bold cursor-pointer">Edit</button><button type="button" onclick="window.AsetSettings?.deletePermen47Row(${leafIdx})" class="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 text-[10.5px] font-bold cursor-pointer">Hapus</button></div>`
          : '<span class="text-[10px] text-on-surface-variant">-</span>';
        c.push(`<td class="p-1.5 border border-outline-variant/40 bg-surface-container-lowest text-center whitespace-nowrap" style="position:sticky;right:0;z-index:1;box-shadow:-4px 0 8px rgba(15,23,42,0.06);">${aksiHtml}</td>`);
        return `<tr>${c.join('')}</tr>`;
      }).join('');

      return secHeader + itemRows;
    }).join('');

    const sectionPills = [
      `<button type="button" onclick="window.AsetSettings?.setPermen47Section('ALL')" class="px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${_p47ActiveSection === 'ALL' ? 'bg-primary text-on-primary shadow-xs' : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container'}">Semua Akun (${leafRowsAll.length})</button>`,
      ...sections.map((s) => {
        const act = _p47ActiveSection === s.name;
        const safeName = esc(s.name).replace(/'/g, '&#39;');
        return `<button type="button" onclick="window.AsetSettings?.setPermen47Section('${safeName}')" class="px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${act ? 'bg-primary text-on-primary shadow-xs' : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container'}">${esc(s.name)} <span class="opacity-75 font-mono">(${s.items.length})</span></button>`;
      }),
    ].join('');

    const foot = `<tr>${td('')}<td colspan="13" class="p-2 border border-outline-variant/50 text-center font-extrabold tracking-widest bg-surface-container-low text-on-surface text-xs">J U M L A H &nbsp;&nbsp; T O T A L</td>${tdNum(totalKeseluruhan, 'font-extrabold text-primary')}${tdNum(0)}${tdNum(totalKeseluruhan, 'font-extrabold text-primary')}${tdNum(0)}${Array.from({ length: 10 }, () => td('')).join('')}</tr>`;

    container.innerHTML = `
      <div class="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-outline-variant/30">
          <div class="flex-1 text-center">
            <div class="text-sm font-extrabold text-on-surface tracking-wide">LAPORAN PENGADAAN BMD BERUPA ASET LANCAR PERSEDIAAN</div>
            <div class="text-xs font-bold text-primary mt-1">Periode: ${esc(labelPeriode)} Tahun ${esc(meta.tahun)}</div>
            <div class="text-[11px] text-on-surface-variant mt-0.5">Pemerintah Kabupaten Sumba Barat • Pengguna Barang: BAPPERIDA</div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 pb-3 mb-3 border-b border-outline-variant/20">
          ${sectionPills}
        </div>
        <div class="flex items-center justify-between gap-2 mb-2 text-[11px] text-on-surface-variant">
          <span>Format 21 Kolom Permendagri No. 47 — dikelompokkan per akun belanja, kolom <strong>Aksi</strong> tetap menempel di kanan</span>
          <div class="inline-flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="document.getElementById('permen47ScrollBox')?.scrollBy({left:-420,behavior:'smooth'})" class="px-2.5 py-1 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-bold cursor-pointer">← Geser Kiri</button>
            <button type="button" onclick="document.getElementById('permen47ScrollBox')?.scrollBy({left:420,behavior:'smooth'})" class="px-2.5 py-1 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-bold cursor-pointer">Geser Kanan →</button>
          </div>
        </div>
        <div id="permen47ScrollBox" class="permen47-scroll overflow-x-auto pb-2">
          <table class="w-full border-collapse min-w-[1680px]">
            <thead>${headRow1}${headRow2}${headRow3}${headRow4}</thead>
            <tbody>${trs}</tbody>
            <tfoot>${foot}</tfoot>
          </table>
        </div>
      </div>`;
  }

  async function openEditPermen47Row(idx) {
    const row = (w._p47LastLeafRows || [])[idx];
    if (!row || !row.detail_id || !w.Swal) return;
    const { value: formVal } = await w.Swal.fire({
      title: `Edit: ${row.nama_barang || 'Item Pengadaan'}`,
      html: `
        <div class="text-left space-y-2.5 text-xs">
          <div class="grid grid-cols-2 gap-2">
            <div><label class="font-bold text-slate-600 block mb-1">Jumlah (${esc(row.satuan || 'Unit')})</label><input id="ep47Vol" type="number" min="1" value="${Number(row.jumlah || 1)}" class="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label class="font-bold text-slate-600 block mb-1">Harga Satuan (Rp)</label><input id="ep47Harga" type="number" min="0" value="${Number(row.harga_satuan || 0)}" class="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div><label class="font-bold text-slate-600 block mb-1">Tanggal Perolehan</label><input id="ep47Tgl" type="date" value="${esc(String(row.tgl_nota || '').slice(0, 10))}" class="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label class="font-bold text-slate-600 block mb-1">Bentuk Kontrak</label><input id="ep47Kontrak" type="text" value="${esc(row.bentuk_kontrak || '')}" class="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
          </div>
          <div><label class="font-bold text-slate-600 block mb-1">Nama Penyedia</label><input id="ep47Penyedia" type="text" value="${esc(row.nama_penyedia || '')}" class="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
          <div class="grid grid-cols-2 gap-2">
            <div><label class="font-bold text-slate-600 block mb-1">Kode Sub Kegiatan</label><input id="ep47SubKeg" type="text" value="${esc(row.sub_kegiatan || '')}" class="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label class="font-bold text-slate-600 block mb-1">No. Dokumen / SP2D</label><input id="ep47Dok" type="text" value="${esc(row.dokumen_sumber || '')}" class="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: 'Simpan Perubahan',
      cancelButtonText: 'Batal',
      preConfirm: () => ({
        detail_id: row.detail_id,
        penerimaan_id: row.penerimaan_id || '',
        jumlah: Number(d.getElementById('ep47Vol')?.value || 1),
        harga_satuan: Number(d.getElementById('ep47Harga')?.value || 0),
        tgl_nota: d.getElementById('ep47Tgl')?.value || '',
        bentuk_kontrak: d.getElementById('ep47Kontrak')?.value || '',
        nama_penyedia: d.getElementById('ep47Penyedia')?.value || '',
        sub_kegiatan: d.getElementById('ep47SubKeg')?.value || '',
        dokumen_sumber: d.getElementById('ep47Dok')?.value || '',
      }),
    });
    if (!formVal) return;
    try {
      const r = await fetch('/api/simapo/penerimaan-item-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formVal),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
      w.Swal.fire({ icon: 'success', title: 'Diperbarui', text: 'Item pengadaan berhasil disimpan.', timer: 1800, showConfirmButton: false });
      await loadLaporanPermen47();
    } catch (err) {
      w.Swal.fire({ icon: 'error', title: 'Gagal Memperbarui', text: err.message });
    }
  }

  async function deletePermen47Row(idx) {
    const row = (w._p47LastLeafRows || [])[idx];
    if (!row || !row.detail_id || !w.Swal) return;
    const res = await w.Swal.fire({
      title: 'Hapus Item Pengadaan?',
      text: `${row.nama_barang || 'Item'} (${row.jumlah || 1} ${row.satuan || 'Unit'}) akan dihapus dari laporan.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
    });
    if (!res.isConfirmed) return;
    try {
      const r = await fetch('/api/simapo/penerimaan-item-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ detail_id: row.detail_id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
      w.Swal.fire({ icon: 'success', title: 'Dihapus', text: 'Item pengadaan telah dihapus.', timer: 1600, showConfirmButton: false });
      await loadLaporanPermen47();
    } catch (err) {
      w.Swal.fire({ icon: 'error', title: 'Gagal Menghapus', text: err.message });
    }
  }

  async function loadLaporanPermen47() {
    const container = d.getElementById('permen47PreviewContainer');
    if (!container) return;
    const periode = d.getElementById('permen47Periode')?.value || 'TAHUNAN';
    const tahun = d.getElementById('permen47Tahun')?.value || String(new Date().getFullYear());
    const instId = (localStorage.getItem('MY_INSTANSI') || localStorage.getItem('_sess_inst') || 'bapperida').trim() || 'bapperida';

    container.innerHTML = '<div class="p-8 text-center text-xs text-on-surface-variant">Memuat data laporan Permendagri 47...</div>';
    try {
      const url = `/api/simapo/laporan-permen47?periode=${encodeURIComponent(periode)}&tahun=${encodeURIComponent(tahun)}&instansi_id=${encodeURIComponent(instId)}`;
      const res = await fetch(url);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok === false) throw new Error((json && json.message) || `HTTP ${res.status}`);
      const payload = json.data || json;
      const rows = Array.isArray(payload) ? payload : (Array.isArray(payload.rows) ? payload.rows : (Array.isArray(payload.items) ? payload.items : []));
      renderPermen47Preview(rows, Object.assign({ periode, tahun }, typeof payload === 'object' && !Array.isArray(payload) ? payload : {}));
    } catch (err) {
      container.innerHTML = `<div class="p-6 text-center text-xs text-error font-semibold">Gagal memuat laporan Permen 47: ${esc(err.message)}</div>`;
    }
  }

  async function downloadLaporanPermen47Excel() {
    const periode = d.getElementById('permen47Periode')?.value || 'TAHUNAN';
    const tahun = d.getElementById('permen47Tahun')?.value || String(new Date().getFullYear());
    const instId = (localStorage.getItem('MY_INSTANSI') || localStorage.getItem('_sess_inst') || 'bapperida').trim() || 'bapperida';
    const url = `/api/simapo/laporan-permen47/xlsx?periode=${encodeURIComponent(periode)}&tahun=${encodeURIComponent(tahun)}&instansi_id=${encodeURIComponent(instId)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = d.createElement('a');
      a.href = blobUrl;
      a.download = `Laporan_Pengadaan_Pakai_Habis_Permen47_${periode}_${tahun}.xlsx`;
      d.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch (err) {
      if (w.Swal) w.Swal.fire({ icon: 'error', title: 'Gagal Unduh Excel', text: err.message });
    }
  }

  w.AsetSettings = {
    switchTab,
    renderStickerQr,
    openTambahAsetModal,
    closeTambahAsetModal,
    submitTambahAset,
    openAssignUnitModal,
    loadPemeliharaan,
    openCatatPemeliharaanModal,
    loadPemeliharaan,
    filterKartuPemeliharaan,
    toggleFormPemeliharaan,
    onPmBarangChange,
    onKpGolonganChange,
    onPmGolonganChange,
    addPemeliharaanRow,
    duplicatePemeliharaanRow,
    copyLastPemeliharaanRow,
    removePemeliharaanRow,
    editKartuPemeliharaan,
    sortKartuPemeliharaan,
    updatePmTotalBiaya,
    savePemeliharaan,
    editPemeliharaan,
    deletePemeliharaan,
    downloadExcelKartuPemeliharaan,
    cetakKartuPemeliharaan,
    openCatatPemeliharaanModal,
    loadTiketList,
    updateTiketStatus,
    loadPinjamFullTable,
    loadPengaturanAll,
    openRuanganModal,
    savePejabatSettings,
    addKategori,
    deleteKategori,
    loadBastHistory,
    downloadPermen47Excel,
    downloadKartuPemeliharaanExcel,
    loadLaporanPermen47,
    downloadLaporanPermen47Excel,
    setPermen47Section,
    openEditPermen47Row,
    deletePermen47Row,
    toggleFormPermen47,
    onPermen47ProgramChange,
    onPermen47KegiatanChange,
    onPermen47SubKegChange,
    onPermen47TglChange,
    onPermen47ItemSearch,
    pickPermen47Suggest,
    updatePermen47ItemPreview,
    addPermen47Item,
    removePermen47Item,
    savePermen47Nota,
    switchMobileAsetTab,
    loadMobilePemeliharaan,
    loadMobilePengaturan,
    loadMobileLaporan,
    loadMobileTiket,
  };

  function boot() {
    if (!d.getElementById('asetPanelInventaris')) return;
    const initTab = resolveTab();
    switchTab(initTab, !w.location.hash);
    w.addEventListener('hashchange', () => {
      const h = String(w.location.hash || '').replace(/^#/, '').toLowerCase();
      const t = TABS.includes(h) ? h : resolveTab();
      if (t !== _activeTab) switchTab(t, false);
    });
    // Seamless auto-sync saat ada perubahan data aset (same-tab / cross-tab / kembali ke tab)
    if (w.StitchSync && typeof w.StitchSync.on === 'function') {
      w.StitchSync.on(['aset'], (ev) => {
        if (!ev || !ev.remote) return;
        if (_activeTab === 'inventaris' && typeof w.loadRealAsetData === 'function') w.loadRealAsetData();
        else if (_activeTab === 'pemeliharaan') loadPemeliharaan(true);
        else if (_activeTab === 'tiket-pinjam') { loadTiketList(true); loadPinjamFullTable(true); }
        else if (_activeTab === 'laporan-permen47') loadLaporanPermen47();
        else if (_activeTab === 'pengaturan') loadPengaturanAll();
      }, 280);
    }
    // Enhance filter selects in aset-kir.html with StitchPicker
    setTimeout(() => refreshPickers(d.getElementById('asetPanelInventaris')), 120);
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
