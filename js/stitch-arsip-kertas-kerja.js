/* Stitch Arsip Digital — Kertas Kerja PKS (peta-ekonomi full parity: Tree, CRUD PKS/Output, Generate Periode, Tautan Dokumen) */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const rupiah = (n) => 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');
  const PEMBATAS = ' \u2014 ';

  let _tahunList = [];
  let _tahun = null;
  let _tree = [];
  let _users = [];
  let _loaded = false;
  let _docMasters = null;
  const _openNodes = new Set();

  const FREKUENSI_OPTS = ['Bulanan', 'Triwulan', 'Semesteran', 'Tahunan', 'Lainnya'];
  const DEADLINE_PRESET = {
    Bulanan: [
      { value: 'next_month:5', label: 'Tanggal 5 bulan berikutnya' },
      { value: 'next_month:10', label: 'Tanggal 10 bulan berikutnya' },
      { value: 'next_month:15', label: 'Tanggal 15 bulan berikutnya' },
      { value: 'next_month:20', label: 'Tanggal 20 bulan berikutnya' },
      { value: 'next_month:25', label: 'Tanggal 25 bulan berikutnya' },
      { value: 'next_month:last', label: 'Hari terakhir bulan berikutnya' },
    ],
    Triwulan: [
      { value: 'quarter_end:5', label: '5 hari setelah akhir kuartal' },
      { value: 'quarter_end:10', label: '10 hari setelah akhir kuartal' },
    ],
    Semesteran: [
      { value: 'semiannual_end:5', label: '5 hari setelah akhir semester' },
      { value: 'semiannual_end:10', label: '10 hari setelah akhir semester' },
    ],
    Tahunan: [
      { value: 'year_end', label: '31 Desember tahun tersebut' },
      { value: 'next_january', label: '31 Januari tahun berikutnya' },
    ],
    Lainnya: [
      { value: 'year_end', label: '31 Desember tahun tersebut' },
      { value: 'next_january', label: '31 Januari tahun berikutnya' },
      { value: 'next_month:10', label: 'Tanggal 10 bulan berikutnya' },
    ],
  };
  const DEADLINE_DEFAULT = {
    Bulanan: 'next_month:10',
    Triwulan: 'quarter_end:10',
    Semesteran: 'semiannual_end:10',
    Tahunan: 'year_end',
    Lainnya: 'year_end',
  };
  const SUB_STATUS_OPTS = [
    { value: 'draft', label: 'Draft' },
    { value: 'menunggu', label: 'Menunggu Validasi' },
    { value: 'disetujui', label: 'Disetujui' },
    { value: 'ditolak', label: 'Ditolak' },
  ];

  function normalizeFreq(raw) {
    const f = String(raw || 'Tahunan').trim();
    if (f === 'Triwulanan') return 'Triwulan';
    if (f === 'Insidentil') return 'Lainnya';
    return DEADLINE_PRESET[f] ? f : 'Tahunan';
  }

  function freqFromTarget(target) {
    const t = parseInt(target, 10);
    if (t === 12) return 'Bulanan';
    if (t === 4) return 'Triwulan';
    if (t === 2) return 'Semesteran';
    if (t === 1) return 'Tahunan';
    return 'Lainnya';
  }

  function suggestNextCode(level, parentRow) {
    if (!parentRow) {
      if (level !== 'program') return '';
      let grup = 0; let sub = 0;
      for (const p of _tree) {
        const m = String(p.kode || '').match(/^(\d+)\.(\d+)\.(\d+)$/);
        if (!m) continue;
        const g = parseInt(m[2], 10); const s = parseInt(m[3], 10);
        if (g > grup) { grup = g; sub = s; }
        else if (g === grup && s > sub) { sub = s; }
      }
      if (grup === 0) return '5.01.01';
      if (sub >= 99) { grup += 1; sub = 1; } else { sub += 1; }
      return `5.${String(grup).padStart(2, '0')}.${String(sub).padStart(2, '0')}`;
    }
    const siblings = level === 'kegiatan'
      ? (parentRow.kegiatan || [])
      : (parentRow.subkegiatan || []);
    let max = 0;
    for (const r of siblings) {
      const m = String(r.kode || '').match(/(\d+)$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    const next = String(max + 1).padStart(level === 'kegiatan' ? 2 : 3, '0');
    return level === 'kegiatan' ? `${parentRow.kode}.2.${next}` : `${parentRow.kode}.${next}`;
  }
  const DEFAULT_CATEGORIES = ['Administrasi Umum', 'RKA', 'DPA', 'Renstra', 'Renja', 'RKPD', 'Laporan Evaluasi', 'SK & Keputusan', 'Peraturan & Regulasi', 'Kajian & Riset'];
  const DEFAULT_SECTORS = ['Umum', 'Administrasi', 'Perencanaan', 'Perekonomian & SDA', 'Pemerintahan & PM', 'Infrastruktur & Kewilayahan', 'Riset & Inovasi'];
  const DEFAULT_BIDANGS = [
    'Umum',
    'Sekretariat',
    'Bidang Perencanaan Pengendalian dan Evaluasi Pembangunan Daerah',
    'Bidang Perekonomian dan Sumber Daya Alam',
    'Bidang Pemerintahan dan Pembangunan Manusia',
    'Bidang Infrastruktur dan Kewilayahan',
    'Bidang Riset dan Inovasi Daerah',
  ];

  function judulDokumenPeriode(namaOutput, labelPeriode) {
    const a = String(namaOutput ?? '').trim();
    const b = String(labelPeriode ?? '').trim();
    if (!a || !b) return a || b || '';
    return `${a}${PEMBATAS}${b}`;
  }

  function idDokumenValid(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!/^[0-9]+$/.test(s)) return null;
    const n = parseInt(s, 10);
    if (!Number.isSafeInteger(n) || n <= 0) return null;
    return n;
  }

  function detectFileType(filename) {
    const ext = String(filename || '').split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf') return 'PDF';
    if (ext === 'doc' || ext === 'docx') return 'Word';
    if (ext === 'xls' || ext === 'xlsx') return 'Excel';
    if (ext === 'ppt' || ext === 'pptx') return 'PowerPoint';
    return 'Lainnya';
  }

  function formatFileSize(bytes) {
    const b = Number(bytes) || 0;
    if (b > 1048576) return (b / 1048576).toFixed(1) + ' MB';
    if (b > 1024) return (b / 1024).toFixed(0) + ' KB';
    return b + ' B';
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf('base64,');
        resolve(idx >= 0 ? res.slice(idx + 7) : res);
      };
      reader.onerror = () => reject(new Error('Gagal membaca berkas dokumen.'));
      reader.readAsDataURL(file);
    });
  }

  async function ensureDocMasters() {
    if (_docMasters) return _docMasters;
    const fetchNames = async (url, fallback) => {
      try {
        const r = await fetch(url);
        if (!r.ok) return fallback;
        const j = await r.json().catch(() => []);
        const arr = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
        const names = arr.map((x) => (typeof x === 'string' ? x : (x?.nama || x?.nama_bidang || x?.name || ''))).filter(Boolean);
        return names.length ? names : fallback;
      } catch (_) {
        return fallback;
      }
    };
    const [categories, sectors, bidangsRaw] = await Promise.all([
      fetchNames('/api/arsip/p/api/kategori-dokumen', DEFAULT_CATEGORIES),
      fetchNames('/api/arsip/p/api/sektor', DEFAULT_SECTORS),
      fetchNames('/api/arsip/p/api/bidang', DEFAULT_BIDANGS),
    ]);
    const bidangs = ['Umum', ...bidangsRaw.filter((b) => b.toLowerCase() !== 'umum')];
    _docMasters = { categories, sectors, bidangs };
    return _docMasters;
  }

  function todayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function toast(icon, title) {
    if (w.Swal) w.Swal.fire({ toast: true, position: 'top-end', icon, title, showConfirmButton: false, timer: 2400 });
  }

  function enhancePickers(root) {
    if (!root || !w.StitchPicker) return;
    root.querySelectorAll('select').forEach((s) => {
      w.StitchPicker.enhanceSelect?.(s);
      w.StitchPicker.refresh?.(s);
    });
    root.querySelectorAll('input[type="date"]').forEach((i) => w.StitchPicker.enhanceDate?.(i));
  }

  async function ensureUsers() {
    if (_users.length) return _users;
    const normalizeList = (arr) => arr
      .filter((u) => u && (u.nama || u.username))
      .map((u) => ({
        nip: String(u.nip || u.NIP || '').trim(),
        nama: String(u.nama || u.username || '').trim(),
        bidang: String(u.bidang || u.unit || '').trim(),
        jabatan: String(u.jabatan || u.Jabatan || '').trim(),
      }));
    try {
      const r = await fetch('/api/user-list?format=compact');
      const j = await r.json().catch(() => ({}));
      const arr = Array.isArray(j.users) ? j.users : Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : [];
      _users = normalizeList(arr);
    } catch (_) { _users = []; }
    if (_users.length <= 1) {
      try {
        const rb = await fetch('/api/stitch/bootstrap');
        const jb = await rb.json().catch(() => ({}));
        if (Array.isArray(jb?.users) && jb.users.length > _users.length) {
          _users = normalizeList(jb.users);
        }
      } catch (_) {}
    }
    return _users;
  }

  function periodStatus(p) {
    if (p.doc_id) return 'terpenuhi';
    if (p.is_wajib === false) return 'opsional';
    if (p.deadline && p.deadline < todayIso()) return 'terlambat';
    return 'menunggu';
  }

  function outputStats(o) {
    const wajib = (o.periods || []).filter((p) => p.is_wajib !== false);
    const terpenuhi = wajib.filter((p) => !!p.doc_id).length;
    const terlambat = wajib.filter((p) => periodStatus(p) === 'terlambat').length;
    return { total: wajib.length, terpenuhi, terlambat };
  }

  function findNode(level, id) {
    const sid = String(id);
    for (const p of _tree) {
      if (level === 'program' && String(p.id) === sid) return p;
      for (const k of p.kegiatan || []) {
        if (level === 'kegiatan' && String(k.id) === sid) return k;
        for (const s of k.subkegiatan || []) {
          if (level === 'subkegiatan' && String(s.id) === sid) return s;
          for (const o of s.outputs || []) {
            if (level === 'output' && String(o.id) === sid) return { output: o, sub: s };
            for (const pr of o.periods || []) {
              if (level === 'periode' && String(pr.id) === sid) return { periode: pr, output: o, sub: s };
            }
          }
        }
      }
    }
    return null;
  }

  async function init(force = false) {
    if (_loaded && !force) return;
    const body = d.getElementById('kkTreeContainer');
    if (body) body.innerHTML = '<div class="py-10 text-center text-xs text-on-surface-variant">Memuat Kertas Kerja PKS dari database...</div>';
    try {
      const r = await fetch('/api/stitch/pks/tahun');
      const j = await r.json().catch(() => ({}));
      _tahunList = Array.isArray(j.tahun) && j.tahun.length ? j.tahun : [new Date().getFullYear()];
      if (!_tahun || !_tahunList.includes(_tahun)) _tahun = _tahunList[0];

      const sel = d.getElementById('kkTahunSelect');
      if (sel) {
        const sorted = [..._tahunList].sort((a, b) => b - a);
        sel.innerHTML = sorted.map((y) => `<option value="${y}" ${y === _tahun ? 'selected' : ''}>Tahun ${y}</option>`).join('');
        enhancePickers(sel.parentElement);
      }
      await loadTree(_tahun);
      _loaded = true;
    } catch (err) {
      if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-rose-600 font-semibold">Gagal memuat Kertas Kerja: ${esc(err.message)}</div>`;
    }
  }

  async function loadTree(tahun) {
    _tahun = Number(tahun) || new Date().getFullYear();
    const body = d.getElementById('kkTreeContainer');
    if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-on-surface-variant">Memuat Kertas Kerja tahun ${_tahun}...</div>`;
    try {
      const r = await fetch(`/api/stitch/pks/tree?tahun=${encodeURIComponent(_tahun)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
      _tree = Array.isArray(j.tree) ? j.tree : [];
      if (_openNodes.size === 0 && _tree.length) {
        _tree.forEach((p) => {
          _openNodes.add(`p-${p.id}`);
          (p.kegiatan || []).slice(0, 2).forEach((k) => _openNodes.add(`k-${k.id}`));
        });
      }
      render();
    } catch (err) {
      if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-rose-600 font-semibold">${esc(err.message)}</div>`;
    }
  }

  function toggleNode(key) {
    if (_openNodes.has(key)) _openNodes.delete(key);
    else _openNodes.add(key);
    render();
  }

  function expandAll(expand) {
    _openNodes.clear();
    if (expand) {
      _tree.forEach((p) => {
        _openNodes.add(`p-${p.id}`);
        (p.kegiatan || []).forEach((k) => {
          _openNodes.add(`k-${k.id}`);
          (k.subkegiatan || []).forEach((s) => _openNodes.add(`s-${s.id}`));
        });
      });
    }
    render();
  }

  /* ── CRUD STRUKTUR PKS (PROGRAM / KEGIATAN / SUB KEGIATAN) ────────────── */
  async function openPksModal(level, parentId = null, editId = null) {
    const labels = { program: 'Program', kegiatan: 'Kegiatan', subkegiatan: 'Sub Kegiatan' };
    const parentLabels = { kegiatan: 'Program induk', subkegiatan: 'Kegiatan induk' };
    const lbl = labels[level] || 'Item';
    const existing = editId ? findNode(level, editId) : null;
    const isSub = level === 'subkegiatan';
    const parentRow = level === 'kegiatan' && parentId
      ? findNode('program', parentId)
      : (level === 'subkegiatan' && parentId ? findNode('kegiatan', parentId) : null);
    const defaultKode = existing?.kode || suggestNextCode(level, parentRow);

    let users = [];
    let masters = { bidangs: DEFAULT_BIDANGS };
    if (isSub) {
      const [uList, mData] = await Promise.all([ensureUsers(), ensureDocMasters()]);
      users = uList || [];
      if (mData) masters = mData;
    }

    const existingPic = String(existing?.pic_id || '').trim();
    const matchedUser = users.find((u) => (u.nip && u.nip === existingPic) || u.nama === existingPic);
    const customPicVal = existingPic && !matchedUser ? existingPic : '';
    const picSelectVal = matchedUser ? (matchedUser.nip || matchedUser.nama) : '';

    const picOpts = '<option value="">— Pilih Penanggung Jawab (PIC) —</option>' + users.map((u) => {
      const val = u.nip || u.nama;
      const labelTxt = `${u.nama}${u.bidang ? ' • ' + u.bidang : ''}${u.nip ? ' (' + u.nip + ')' : ''}`;
      return `<option value="${esc(val)}" data-bidang="${esc(u.bidang || '')}" ${val === picSelectVal ? 'selected' : ''}>${esc(labelTxt)}</option>`;
    }).join('');

    const existingBidang = String(existing?.pic_bidang || '').trim();
    const bidangList = Array.from(new Set([...(masters.bidangs || DEFAULT_BIDANGS), existingBidang].filter(Boolean)));
    const bidangOpts = '<option value="">— Pilih Bidang Penanggung Jawab —</option>' + bidangList.map((b) =>
      `<option value="${esc(b)}" ${b === existingBidang ? 'selected' : ''}>${esc(b)}</option>`
    ).join('');

    const existingRek = Array.isArray(existing?.kode_rekening)
      ? existing.kode_rekening.join(', ')
      : String(existing?.kode_rekening || '');
    const existingStatus = String(existing?.status_validasi || 'draft').toLowerCase();
    const statusOpts = SUB_STATUS_OPTS.map((st) =>
      `<option value="${st.value}" ${st.value === existingStatus ? 'selected' : ''}>${esc(st.label)}</option>`
    ).join('');

    const res = await w.Swal.fire({
      title: `${existing ? 'Edit' : 'Tambah'} ${lbl} (${_tahun})`,
      width: isSub ? 760 : 560,
      html: `
        <div class="text-left space-y-3 text-xs">
          ${parentRow ? `
            <div class="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
              <span class="font-semibold text-slate-400">${parentLabels[level] || 'Induk'}:</span>
              <span class="font-mono font-bold text-[#2563eb] dark:text-blue-400 ml-1">${esc(parentRow.kode)}</span>
              <span class="ml-1 font-semibold text-slate-800 dark:text-slate-100">${esc(parentRow.nama)}</span>
            </div>
          ` : ''}
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Kode ${lbl} *</label>
              <input id="kkPksKode" type="text" value="${esc(defaultKode)}" placeholder="5.01.01..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nama ${lbl} *</label>
              <input id="kkPksNama" type="text" value="${esc(existing?.nama || '')}" placeholder="Nama resmi sesuai DPA..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
          </div>
          ${isSub ? `
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-700">
              <div class="sm:col-span-2">
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Indikator Sub Kegiatan</label>
                <input id="kkPksIndikator" type="text" value="${esc(existing?.indikator || '')}" placeholder="Contoh: Jumlah dokumen perencanaan yang disusun" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Target</label>
                <input id="kkPksTarget" type="text" value="${esc(existing?.target || '')}" placeholder="Contoh: 12 Laporan / 4 Triwulan" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Status Validasi</label>
                <select id="kkPksStatus" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${statusOpts}</select>
              </div>
            </div>

            <!-- Penanggung Jawab (PIC) & Bidang -->
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-2.5">
              <div class="text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300">Penanggung Jawab &amp; Bidang Pelaksana</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Penanggung Jawab (PIC)</label>
                  <select id="kkPksPic" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${picOpts}</select>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Bidang Penanggung Jawab</label>
                  <select id="kkPksBidang" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${bidangOpts}</select>
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Atau ketik nama PIC bebas (bila tidak ada di daftar pegawai)</label>
                  <input id="kkPksPicCustom" type="text" value="${esc(customPicVal)}" placeholder="Opsional — dikosongkan bila sudah memilih dari daftar di atas" class="w-full h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">
                </div>
              </div>
              ${existing ? `
                <label class="inline-flex items-center gap-2 cursor-pointer font-semibold text-[11px] text-slate-700 dark:text-slate-300 pt-0.5">
                  <input id="kkPksApplyPic" type="checkbox" class="w-4 h-4 rounded accent-[#2563eb]">
                  <span>Terapkan PIC ini ke output di bawahnya yang belum memiliki PIC</span>
                </label>
              ` : ''}
            </div>

            <!-- Anggaran, Rekening & Catatan -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Pagu Anggaran (Rp)</label>
                <input id="kkPksPagu" type="number" value="${esc(existing?.pagu ?? '')}" placeholder="0" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Realisasi (Rp)</label>
                <input id="kkPksRealisasi" type="number" value="${esc(existing?.realisasi ?? '')}" placeholder="0" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div class="sm:col-span-2">
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Kode Rekening Belanja (pisah koma)</label>
                <input id="kkPksRekening" type="text" value="${esc(existingRek)}" placeholder="Contoh: 5.1.02.01.01.0024, 5.1.02.04.01.0001" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div class="sm:col-span-2">
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Catatan Validasi / Keterangan</label>
                <input id="kkPksCatatanVal" type="text" value="${esc(existing?.catatan_validasi || '')}" placeholder="Catatan screening / validasi sub kegiatan (opsional)" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              </div>
            </div>
          ` : ''}
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: existing ? 'Simpan Perubahan' : `Tambah ${lbl}`,
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      didOpen: (el) => {
        enhancePickers(el);
        const picSel = el.querySelector('#kkPksPic');
        const bidSel = el.querySelector('#kkPksBidang');
        const picCust = el.querySelector('#kkPksPicCustom');
        if (picSel) {
          picSel.addEventListener('change', () => {
            if (picSel.value && picCust) picCust.value = '';
            const opt = picSel.options[picSel.selectedIndex];
            const autoBid = opt?.getAttribute('data-bidang') || '';
            if (autoBid && bidSel && !bidSel.value) {
              const hasOpt = Array.from(bidSel.options).some((o) => o.value === autoBid);
              if (!hasOpt) {
                const nOpt = d.createElement('option');
                nOpt.value = autoBid;
                nOpt.textContent = autoBid;
                bidSel.appendChild(nOpt);
              }
              bidSel.value = autoBid;
              w.StitchPicker?.refresh?.(bidSel);
            }
          });
        }
      },
      preConfirm: () => {
        const kode = (d.getElementById('kkPksKode')?.value || '').trim();
        const nama = (d.getElementById('kkPksNama')?.value || '').trim();
        if (!kode || !nama) { w.Swal.showValidationMessage('Kode dan Nama wajib diisi.'); return false; }
        const out = { kode, nama, tahun: _tahun, parent_id: parentId };
        if (isSub) {
          const picPick = (d.getElementById('kkPksPic')?.value || '').trim();
          const picFree = (d.getElementById('kkPksPicCustom')?.value || '').trim();
          const rekRaw = (d.getElementById('kkPksRekening')?.value || '').trim();
          out.indikator = (d.getElementById('kkPksIndikator')?.value || '').trim();
          out.target = (d.getElementById('kkPksTarget')?.value || '').trim();
          out.pagu = (d.getElementById('kkPksPagu')?.value || '').trim();
          out.realisasi = (d.getElementById('kkPksRealisasi')?.value || '').trim();
          out.pic_id = picFree || picPick || '';
          out.pic_bidang = (d.getElementById('kkPksBidang')?.value || '').trim();
          out.kode_rekening = rekRaw ? rekRaw.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean) : [];
          out.status_validasi = (d.getElementById('kkPksStatus')?.value || 'draft').trim();
          out.catatan_validasi = (d.getElementById('kkPksCatatanVal')?.value || '').trim();
          out.apply_pic_to_outputs = !!d.getElementById('kkPksApplyPic')?.checked;
        }
        return out;
      },
    });
    if (!res.isConfirmed || !res.value) return;

    const url = existing ? `/api/stitch/pks/${level}/${existing.id}` : `/api/stitch/pks/${level}`;
    const r = await fetch(url, {
      method: existing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(res.value),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Gagal', j.message || `HTTP ${r.status}`, 'error');
      return;
    }
    toast('success', j.message || `${lbl} tersimpan`);
    if (level === 'kegiatan' && parentId) _openNodes.add(`p-${parentId}`);
    if (level === 'subkegiatan' && parentId) _openNodes.add(`k-${parentId}`);
    await loadTree(_tahun);
  }

  async function deletePks(level, id, nama) {
    const cf = await w.Swal.fire({
      icon: 'warning',
      title: 'Hapus Struktur PKS?',
      text: `Hapus "${nama}"? (Penghapusan ditolak jika masih ada data di bawahnya.)`,
      showCancelButton: true,
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#dc2626',
    });
    if (!cf.isConfirmed) return;
    const r = await fetch(`/api/stitch/pks/${level}/${id}`, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Tidak Dapat Dihapus', j.message || `HTTP ${r.status}`, 'warning');
      return;
    }
    toast('success', j.message || 'Berhasil dihapus');
    await loadTree(_tahun);
  }

  /* ── CRUD OUTPUT KERTAS KERJA (peta-ekonomi FormOutput parity) ──────────── */
  async function openOutputModal(subId, editId = null) {
    const found = editId ? findNode('output', editId) : null;
    const existing = found?.output || null;
    const parentSub = found?.sub || findNode('subkegiatan', subId);
    const users = await ensureUsers();

    const initPic = String(existing?.pic_id ?? parentSub?.pic_id ?? '').trim();
    const matchedUser = users.find((u) => (u.nip && u.nip === initPic) || u.nama === initPic);
    const picSelectVal = matchedUser ? (matchedUser.nip || matchedUser.nama) : '';
    const customPicVal = initPic && !matchedUser ? initPic : '';

    const picOpts = '<option value="">— Tanpa PIC Khusus —</option>' + users.map((u) => {
      const val = u.nip || u.nama;
      const lbl = `${u.nama}${u.bidang ? ' • ' + u.bidang : ''}${u.nip ? ' (' + u.nip + ')' : ''}`;
      return `<option value="${esc(val)}" ${val === picSelectVal ? 'selected' : ''}>${esc(lbl)}</option>`;
    }).join('');

    const initFreq = normalizeFreq(existing?.frekuensi || 'Bulanan');
    const initTarget = existing?.target_per_tahun || (initFreq === 'Bulanan' ? 12 : initFreq === 'Triwulan' ? 4 : initFreq === 'Semesteran' ? 2 : 1);
    const initRule = existing?.deadline_rule || DEADLINE_DEFAULT[initFreq] || 'year_end';
    const initBulanWajib = existing?.bulan_wajib || '*';

    const freqOpts = FREKUENSI_OPTS.map((f) => `<option value="${f}" ${initFreq === f ? 'selected' : ''}>${f}</option>`).join('');
    const buildDeadlineOpts = (freq, selVal) => (DEADLINE_PRESET[freq] || DEADLINE_PRESET.Tahunan)
      .map((dOpt) => `<option value="${esc(dOpt.value)}" ${dOpt.value === selVal ? 'selected' : ''}>${esc(dOpt.label)}</option>`)
      .join('');

    const res = await w.Swal.fire({
      title: `${existing ? 'Edit' : 'Tambah'} Output Kertas Kerja`,
      width: 760,
      html: `
        <div class="text-left space-y-3 text-xs">
          ${parentSub ? `
            <div class="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
              <span class="font-semibold text-slate-400">Sub Kegiatan:</span>
              <span class="font-mono font-bold text-[#2563eb] dark:text-blue-400 ml-1">${esc(parentSub.kode)}</span>
              <span class="ml-1 font-semibold text-slate-800 dark:text-slate-100">${esc(parentSub.nama)}</span>
            </div>
          ` : ''}
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="sm:col-span-3">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nama Output / Dokumen Bukti Dukung *</label>
              <input id="kkOutNama" type="text" value="${esc(existing?.nama || '')}" placeholder="Contoh: Laporan Bulanan Realisasi Fisik & Keuangan" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Frekuensi Pelaporan *</label>
              <select id="kkOutFreq" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${freqOpts}</select>
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Target per Tahun</label>
              <input id="kkOutTarget" type="number" min="1" max="24" value="${esc(initTarget)}" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Aturan Deadline</label>
              <select id="kkOutDeadlineRule" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${buildDeadlineOpts(initFreq, initRule)}</select>
            </div>
            <div class="sm:col-span-3">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Indikator / Spesifikasi Output</label>
              <input id="kkOutIndikator" type="text" value="${esc(existing?.indikator || '')}" placeholder="Kriteria kelengkapan dokumen..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Periode Wajib</label>
              <input id="kkOutBulanWajib" type="text" value="${esc(initBulanWajib)}" placeholder="* atau 1,3,5,7,9,11" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              <span class="text-[10px] text-slate-400 block mt-0.5">* = semua periode wajib</span>
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Penanggung Jawab (PIC)</label>
              <select id="kkOutPic" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${picOpts}</select>
            </div>
            <div class="sm:col-span-3">
              <label class="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Atau ketik nama PIC bebas (bila tidak ada di daftar pegawai)</label>
              <input id="kkOutPicCustom" type="text" value="${esc(customPicVal)}" placeholder="Opsional — dikosongkan bila sudah memilih dari daftar di atas" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div class="sm:col-span-3">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Keterangan</label>
              <input id="kkOutKet" type="text" value="${esc(existing?.keterangan || '')}" placeholder="Catatan tambahan (opsional)" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: existing ? 'Simpan Output' : 'Tambah Output & Buat Periode',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      didOpen: (el) => {
        enhancePickers(el);
        const freqSel = el.querySelector('#kkOutFreq');
        const targetInp = el.querySelector('#kkOutTarget');
        const ruleSel = el.querySelector('#kkOutDeadlineRule');
        const picSel = el.querySelector('#kkOutPic');
        const picCust = el.querySelector('#kkOutPicCustom');

        const syncRuleForFreq = (nextFreq) => {
          if (!ruleSel) return;
          const opts = DEADLINE_PRESET[nextFreq] || DEADLINE_PRESET.Tahunan;
          const keep = opts.some((x) => x.value === ruleSel.value) ? ruleSel.value : (DEADLINE_DEFAULT[nextFreq] || 'year_end');
          ruleSel.innerHTML = buildDeadlineOpts(nextFreq, keep);
          ruleSel.value = keep;
          w.StitchPicker?.refresh?.(ruleSel);
        };

        if (freqSel) {
          freqSel.addEventListener('change', () => {
            const nf = normalizeFreq(freqSel.value);
            syncRuleForFreq(nf);
            if (targetInp) {
              if (nf === 'Bulanan') targetInp.value = '12';
              else if (nf === 'Triwulan') targetInp.value = '4';
              else if (nf === 'Semesteran') targetInp.value = '2';
              else if (nf === 'Tahunan') targetInp.value = '1';
            }
          });
        }
        if (targetInp && freqSel) {
          targetInp.addEventListener('change', () => {
            const nf = freqFromTarget(targetInp.value);
            if (freqSel.value !== nf) {
              freqSel.value = nf;
              w.StitchPicker?.refresh?.(freqSel);
              syncRuleForFreq(nf);
            }
          });
        }
        if (picSel && picCust) {
          picSel.addEventListener('change', () => {
            if (picSel.value) picCust.value = '';
          });
        }
      },
      preConfirm: () => {
        const nama = (d.getElementById('kkOutNama')?.value || '').trim();
        if (!nama) { w.Swal.showValidationMessage('Nama output wajib diisi.'); return false; }
        const picPick = (d.getElementById('kkOutPic')?.value || '').trim();
        const picFree = (d.getElementById('kkOutPicCustom')?.value || '').trim();
        return {
          subkegiatan_id: subId,
          tahun: _tahun,
          nama,
          indikator: (d.getElementById('kkOutIndikator')?.value || '').trim(),
          frekuensi: d.getElementById('kkOutFreq')?.value || 'Tahunan',
          target_per_tahun: Math.max(1, Math.min(24, Number(d.getElementById('kkOutTarget')?.value) || 1)),
          bulan_wajib: (d.getElementById('kkOutBulanWajib')?.value || '*').trim() || '*',
          deadline_rule: (d.getElementById('kkOutDeadlineRule')?.value || 'year_end').trim(),
          pic_id: picFree || picPick || '',
          keterangan: (d.getElementById('kkOutKet')?.value || '').trim(),
        };
      },
    });
    if (!res.isConfirmed || !res.value) return;

    const url = existing ? `/api/stitch/kertas-kerja/${existing.id}` : '/api/stitch/kertas-kerja';
    const r = await fetch(url, {
      method: existing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(res.value),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Gagal', j.message || `HTTP ${r.status}`, 'error');
      return;
    }
    toast('success', j.message || 'Output tersimpan');
    _openNodes.add(`s-${subId}`);
    await loadTree(_tahun);
  }

  async function syncOutputWajib(outputId) {
    const r = await fetch(`/api/stitch/kertas-kerja/${outputId}/sinkron-wajib`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tahun: _tahun }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Gagal', j.message || `HTTP ${r.status}`, 'error');
      return;
    }
    toast('success', j.message || 'Periode wajib disinkronkan');
    await loadTree(_tahun);
  }

  async function deleteOutput(id, nama) {
    const cf = await w.Swal.fire({
      icon: 'warning',
      title: 'Hapus Output Kertas Kerja?',
      text: `Hapus "${nama}" beserta periode kosongnya?`,
      showCancelButton: true,
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#dc2626',
    });
    if (!cf.isConfirmed) return;
    const r = await fetch(`/api/stitch/kertas-kerja/${id}`, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Gagal Menghapus', j.message || `HTTP ${r.status}`, 'warning');
      return;
    }
    toast('success', j.message || 'Output dihapus');
    await loadTree(_tahun);
  }

  async function generatePeriods(outputId) {
    const r = await fetch(`/api/stitch/kertas-kerja/${outputId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tahun: _tahun }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      w.Swal.fire('Gagal', j.message || `HTTP ${r.status}`, 'error');
      return;
    }
    toast('success', j.message || 'Periode dibuat');
    await loadTree(_tahun);
  }

  async function uploadOutput(outputId) {
    const found = findNode('output', outputId);
    if (!found) return;
    let { output: o } = found;
    let target = (o.periods || []).find((p) => !p.doc_id) || (o.periods || [])[0];
    if (!target) {
      const r = await fetch(`/api/stitch/kertas-kerja/${outputId}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tahun: _tahun }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) {
        w.Swal.fire('Gagal', j.message || `HTTP ${r.status}`, 'error');
        return;
      }
      await loadTree(_tahun);
      const reloaded = findNode('output', outputId);
      o = reloaded ? reloaded.output : o;
      target = (o.periods || []).find((p) => !p.doc_id) || (o.periods || [])[0];
      if (!target) {
        toast('info', `Periode tahun ${_tahun} belum tersedia.`);
        return;
      }
    }
    await openPeriodeModal(target.id, { initialTab: 'upload' });
  }

  /* ── KELOLA PERIODE, UNGGAH INLINE & TAUTAN DOKUMEN ARSIP (peta-ekonomi parity) ── */
  async function openPeriodeModal(periodeId, opts = {}) {
    const found = findNode('periode', periodeId);
    if (!found) return;
    const { periode: pr, output: o } = found;
    const pst = periodStatus(pr);
    const badgeCls = pst === 'terpenuhi'
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
      : pst === 'terlambat'
        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';

    let candidates = [];
    let masters = { categories: DEFAULT_CATEGORIES, sectors: DEFAULT_SECTORS, bidangs: DEFAULT_BIDANGS };
    if (!pr.doc_id) {
      const [candRes, loadedMasters] = await Promise.all([
        fetch('/api/stitch/kertas-kerja/dokumen-kandidat')
          .then((r) => r.json().catch(() => ({})))
          .catch(() => ({})),
        ensureDocMasters(),
      ]);
      if (candRes && candRes.ok && Array.isArray(candRes.data)) candidates = candRes.data;
      if (loadedMasters) masters = loadedMasters;
    }

    const defaultJudul = judulDokumenPeriode(o.nama, pr.periode_label || 'P' + pr.periode) || o.nama;
    const curYear = new Date().getFullYear();
    const defaultYear = String(_tahun || curYear);
    const yearList = [];
    for (let y = Math.max(curYear + 1, Number(defaultYear) || curYear); y >= 2019; y--) yearList.push(String(y));
    if (!yearList.includes(defaultYear)) yearList.unshift(defaultYear);

    const makeOpts = (items, placeholder, selectedVal = '') =>
      (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') +
      Array.from(new Set(items.map((x) => String(x || '').trim()).filter(Boolean)))
        .map((v) => `<option value="${esc(v)}" ${v === selectedVal ? 'selected' : ''}>${esc(v)}</option>`)
        .join('');

    const docOpts = '<option value="">— Pilih dokumen arsip untuk dihubungkan —</option>' + candidates.map((doc) =>
      `<option value="${doc.id}">${esc(doc.judul)} ${doc.kategori ? '(' + esc(doc.kategori) + ')' : ''}${doc.tahun ? ' • ' + doc.tahun : ''}</option>`
    ).join('');

    let activeTab = pr.doc_id ? 'linked' : (opts.initialTab === 'link' ? 'link' : 'upload');
    let uploadInputMode = 'file';
    let selectedFile = null;

    const docSection = pr.doc_id
      ? `<div class="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3 flex-wrap">
          <div class="min-w-0 flex-1">
            <div class="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Dokumen Bukti Dukung Terhubung</div>
            <div class="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5">${esc(pr.doc_judul || 'Dokumen #' + pr.doc_id)}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${pr.doc_url ? `<a href="${esc(pr.doc_url)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1">Buka<span class="material-symbols-outlined text-[13px]">open_in_new</span></a>` : ''}
            <button type="button" id="kkBtnUnlinkDoc" class="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-[11px] font-bold cursor-pointer">Lepas Tautan</button>
          </div>
        </div>`
      : `<div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300">Bukti Dukung Dokumen</span>
            <div class="inline-flex p-0.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 gap-0.5">
              <button type="button" data-kk-doc-tab="upload" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer">
                <span class="material-symbols-outlined text-[14px]">upload_file</span>
                <span>Unggah Baru</span>
              </button>
              <button type="button" data-kk-doc-tab="link" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer">
                <span class="material-symbols-outlined text-[14px]">link</span>
                <span>Pilih dari Arsip</span>
              </button>
            </div>
          </div>

          <!-- PANE A: UNGGAH DOKUMEN BARU (peta-ekonomi UploadForm dalamModal + satuFile parity) -->
          <div id="kkPaneUpload" class="space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div class="sm:col-span-2">
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Judul Dokumen <span class="text-rose-500">*</span></label>
                <input id="kkUpTitle" type="text" value="${esc(defaultJudul)}" placeholder="Contoh: Laporan Keuangan Tahunan — Tahun ${_tahun}" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-[#2563eb]">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Jenis Dokumen <span class="text-rose-500">*</span></label>
                <select id="kkUpType" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${makeOpts(masters.categories, '— Pilih Jenis Dokumen —')}</select>
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Sektor <span class="text-rose-500">*</span></label>
                <select id="kkUpSector" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${makeOpts(masters.sectors, '— Pilih Sektor —')}</select>
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Bidang</label>
                <select id="kkUpBidang" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${makeOpts(masters.bidangs, '— Pilih Bidang —', o.pic_unit || '')}</select>
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Tahun Dokumen</label>
                <select id="kkUpYear" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold">${makeOpts(yearList, '', defaultYear)}</select>
              </div>
            </div>

            <details class="rounded-xl bg-white/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700/80 px-3 py-2">
              <summary class="text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none">Metadata Tambahan (Nomor, Tanggal, Tag, Deskripsi)</summary>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2.5">
                <div>
                  <label class="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Nomor Dokumen</label>
                  <input id="kkUpNomor" type="text" placeholder="005/XXXX/${defaultYear}" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
                </div>
                <div>
                  <label class="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Tanggal Dokumen</label>
                  <input id="kkUpTanggal" type="date" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Tag / Kata Kunci (pisah koma)</label>
                  <input id="kkUpTags" type="text" placeholder="kertas-kerja, bukti-dukung, ${defaultYear}" class="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Deskripsi Dokumen</label>
                  <textarea id="kkUpDesc" rows="2" placeholder="Ringkasan isi dan tujuan dokumen..." class="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs resize-y"></textarea>
                </div>
              </div>
            </details>

            <!-- Metode Unggah: Upload File (1 file) vs Link Google Drive -->
            <div class="space-y-2">
              <div class="flex items-center gap-1.5">
                <button type="button" data-kk-up-mode="file" class="flex-1 py-2 px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer">
                  <span class="material-symbols-outlined text-[15px]">upload</span>
                  <span>Upload File</span>
                </button>
                <button type="button" data-kk-up-mode="gdrive" class="flex-1 py-2 px-2.5 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer">
                  <span class="material-symbols-outlined text-[15px]">add_link</span>
                  <span>Link Google Drive</span>
                </button>
              </div>

              <div id="kkUpFileWrap">
                <input id="kkUpFileInput" type="file" accept=".pdf,.doc,.docx,.xlsx,.jpg,.jpeg,.png,.gif,.webp" class="hidden">
                <div id="kkUpDropzone" class="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900/70 p-4 text-center cursor-pointer transition-colors hover:border-[#2563eb]">
                  <div id="kkUpDropEmpty" class="flex flex-col items-center gap-1.5">
                    <span class="material-symbols-outlined text-[26px] text-[#2563eb]">cloud_upload</span>
                    <span class="text-xs font-bold text-slate-800 dark:text-slate-100">Klik pilih file atau seret ke sini</span>
                    <span class="text-[10px] text-slate-500">PDF, DOCX, XLSX, JPG, PNG, WEBP · Satu file untuk satu periode</span>
                  </div>
                  <div id="kkUpDropPicked" class="hidden items-center justify-between gap-2.5 text-left">
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                      <div class="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-[#2563eb] flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-[19px]">description</span>
                      </div>
                      <div class="min-w-0 flex-1">
                        <div id="kkUpPickedName" class="text-xs font-bold text-slate-900 dark:text-white truncate"></div>
                        <div id="kkUpPickedMeta" class="text-[10px] text-slate-500 font-mono"></div>
                      </div>
                    </div>
                    <button type="button" id="kkUpBtnClearFile" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold shrink-0 cursor-pointer">Hapus</button>
                  </div>
                </div>
              </div>

              <div id="kkUpGdriveWrap" class="hidden space-y-1.5">
                <label class="block font-bold text-slate-700 dark:text-slate-300">URL Google Drive <span class="text-rose-500">*</span></label>
                <input id="kkUpGdriveUrl" type="url" placeholder="https://drive.google.com/file/d/xxxxx/view?usp=sharing" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono">
                <p class="text-[10px] text-slate-500">Dokumen akan tersimpan ke Arsip Digital dan langsung terhubung ke periode ini.</p>
              </div>

              <div id="kkUpProgressWrap" class="hidden space-y-1 pt-1">
                <div class="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <span id="kkUpProgressLabel">Mengunggah dokumen...</span>
                  <span id="kkUpProgressPct" class="font-mono">0%</span>
                </div>
                <div class="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div id="kkUpProgressBar" class="h-full rounded-full bg-[#2563eb] transition-all duration-300" style="width:0%"></div>
                </div>
              </div>
            </div>
          </div>

          <!-- PANE B: PILIH DOKUMEN ARSIP YANG SUDAH ADA -->
          <div id="kkPaneLink" class="hidden space-y-2">
            <select id="kkPeriodeDocSel" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${docOpts}</select>
            <p class="text-[10px] text-slate-500">Pilih dokumen arsip yang belum terhubung ke periode lain, atau biarkan kosong bila hanya mengubah deadline/catatan.</p>
          </div>
        </div>`;

    const res = await w.Swal.fire({
      title: `${esc(o.nama)} — ${esc(pr.periode_label || 'P' + pr.periode)}`,
      width: 720,
      html: `
        <div class="text-left space-y-3.5 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500 font-mono">Tahun ${_tahun}</span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${badgeCls}">${pst}</span>
          </div>
          ${docSection}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-700">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Batas Waktu (Deadline)</label>
              <input id="kkPeriodeDeadline" type="date" value="${esc(pr.deadline || '')}" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="flex items-end pb-2">
              <label class="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                <input id="kkPeriodeWajib" type="checkbox" ${pr.is_wajib !== false ? 'checked' : ''} class="w-4 h-4 rounded accent-[#2563eb]">
                <span>Periode Wajib Dipenuhi</span>
              </label>
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Catatan Periode</label>
              <input id="kkPeriodeCatatan" type="text" value="${esc(pr.catatan || '')}" placeholder="Catatan progres / kendala..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: activeTab === 'upload' ? 'Unggah & Hubungkan' : 'Simpan Perubahan',
      cancelButtonText: 'Tutup',
      confirmButtonColor: '#2563eb',
      showLoaderOnConfirm: true,
      allowOutsideClick: () => !w.Swal.isLoading(),
      didOpen: (el) => {
        enhancePickers(el);

        const unlinkBtn = el.querySelector('#kkBtnUnlinkDoc');
        if (unlinkBtn) {
          unlinkBtn.addEventListener('click', async () => {
            const r = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ doc_id: null }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || j.ok === false) { w.Swal.fire('Gagal', j.message || 'Gagal melepas tautan', 'error'); return; }
            w.Swal.close();
            toast('success', 'Tautan dokumen dilepas');
            await loadTree(_tahun);
          });
        }

        const paneUpload = el.querySelector('#kkPaneUpload');
        const paneLink = el.querySelector('#kkPaneLink');
        const confirmBtn = w.Swal.getConfirmButton?.();

        const syncDocTab = (tab) => {
          activeTab = tab;
          if (paneUpload) paneUpload.classList.toggle('hidden', tab !== 'upload');
          if (paneLink) paneLink.classList.toggle('hidden', tab !== 'link');
          el.querySelectorAll('[data-kk-doc-tab]').forEach((btn) => {
            const act = btn.dataset.kkDocTab === tab;
            btn.className = act
              ? 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer bg-[#2563eb] text-white shadow-xs'
              : 'px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';
          });
          if (confirmBtn) {
            confirmBtn.textContent = tab === 'upload' ? 'Unggah & Hubungkan' : 'Simpan Perubahan';
          }
          w.Swal.resetValidationMessage?.();
          enhancePickers(tab === 'upload' ? paneUpload : paneLink);
        };

        const syncUploadMode = (mode) => {
          uploadInputMode = mode === 'gdrive' ? 'gdrive' : 'file';
          const fileWrap = el.querySelector('#kkUpFileWrap');
          const gdriveWrap = el.querySelector('#kkUpGdriveWrap');
          if (fileWrap) fileWrap.classList.toggle('hidden', uploadInputMode !== 'file');
          if (gdriveWrap) gdriveWrap.classList.toggle('hidden', uploadInputMode !== 'gdrive');
          el.querySelectorAll('[data-kk-up-mode]').forEach((btn) => {
            const act = btn.dataset.kkUpMode === uploadInputMode;
            btn.className = act
              ? 'flex-1 py-2 px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer bg-blue-50 dark:bg-blue-950/50 text-[#2563eb] dark:text-blue-300 border-[#2563eb]'
              : 'flex-1 py-2 px-2.5 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300';
          });
          w.Swal.resetValidationMessage?.();
        };

        const renderPickedFile = (file) => {
          selectedFile = file || null;
          const emptyBox = el.querySelector('#kkUpDropEmpty');
          const pickedBox = el.querySelector('#kkUpDropPicked');
          const nameEl = el.querySelector('#kkUpPickedName');
          const metaEl = el.querySelector('#kkUpPickedMeta');
          if (emptyBox) emptyBox.classList.toggle('hidden', !!selectedFile);
          if (pickedBox) {
            pickedBox.classList.toggle('hidden', !selectedFile);
            pickedBox.classList.toggle('flex', !!selectedFile);
          }
          if (selectedFile) {
            if (nameEl) nameEl.textContent = selectedFile.name;
            if (metaEl) metaEl.textContent = `${formatFileSize(selectedFile.size)} · ${detectFileType(selectedFile.name)}`;
          }
        };

        el.querySelectorAll('[data-kk-doc-tab]').forEach((btn) => {
          btn.addEventListener('click', () => syncDocTab(btn.dataset.kkDocTab));
        });
        el.querySelectorAll('[data-kk-up-mode]').forEach((btn) => {
          btn.addEventListener('click', () => syncUploadMode(btn.dataset.kkUpMode));
        });

        const fileInput = el.querySelector('#kkUpFileInput');
        const dropzone = el.querySelector('#kkUpDropzone');
        const clearBtn = el.querySelector('#kkUpBtnClearFile');
        if (dropzone && fileInput) {
          dropzone.addEventListener('click', (ev) => {
            if (ev.target.closest('#kkUpBtnClearFile')) return;
            fileInput.click();
          });
          dropzone.addEventListener('dragover', (ev) => {
            ev.preventDefault();
            dropzone.classList.add('border-[#2563eb]', 'bg-blue-50/60', 'dark:bg-blue-950/30');
          });
          dropzone.addEventListener('dragleave', () => {
            dropzone.classList.remove('border-[#2563eb]', 'bg-blue-50/60', 'dark:bg-blue-950/30');
          });
          dropzone.addEventListener('drop', (ev) => {
            ev.preventDefault();
            dropzone.classList.remove('border-[#2563eb]', 'bg-blue-50/60', 'dark:bg-blue-950/30');
            const f = ev.dataTransfer?.files?.[0] || null;
            if (f) renderPickedFile(f);
          });
          fileInput.addEventListener('change', () => {
            const f = fileInput.files?.[0] || null;
            if (f) renderPickedFile(f);
          });
        }
        if (clearBtn && fileInput) {
          clearBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            fileInput.value = '';
            renderPickedFile(null);
          });
        }

        if (!pr.doc_id) {
          syncUploadMode('file');
          syncDocTab(activeTab);
        }
      },
      preConfirm: async () => {
        const deadline = d.getElementById('kkPeriodeDeadline')?.value || '';
        const is_wajib = !!d.getElementById('kkPeriodeWajib')?.checked;
        const catatan = (d.getElementById('kkPeriodeCatatan')?.value || '').trim();
        const uploaderNip = localStorage.getItem('MY_NIP') || localStorage.getItem('stitch_active_nip') || '';
        const uploaderName = localStorage.getItem('MY_NAME') || uploaderNip || 'Pegawai';

        const setProg = (pct, label) => {
          const wrap = d.getElementById('kkUpProgressWrap');
          const bar = d.getElementById('kkUpProgressBar');
          const lbl = d.getElementById('kkUpProgressLabel');
          const pEl = d.getElementById('kkUpProgressPct');
          if (wrap) wrap.classList.remove('hidden');
          if (bar) bar.style.width = `${pct}%`;
          if (lbl && label) lbl.textContent = label;
          if (pEl) pEl.textContent = `${pct}%`;
        };

        try {
          let linkedMessage = '';
          if (!pr.doc_id && activeTab === 'upload') {
            const title = (d.getElementById('kkUpTitle')?.value || '').trim();
            const type = (d.getElementById('kkUpType')?.value || '').trim();
            const sector = (d.getElementById('kkUpSector')?.value || '').trim();
            const bidang = (d.getElementById('kkUpBidang')?.value || '').trim() || 'Umum';
            const year = (d.getElementById('kkUpYear')?.value || defaultYear).trim();
            const nomor = (d.getElementById('kkUpNomor')?.value || '').trim();
            const tanggalDokumen = (d.getElementById('kkUpTanggal')?.value || '').trim();
            const tags = (d.getElementById('kkUpTags')?.value || '').trim();
            const desc = (d.getElementById('kkUpDesc')?.value || '').trim();
            const gdriveUrl = (d.getElementById('kkUpGdriveUrl')?.value || '').trim();

            if (!title) { w.Swal.showValidationMessage('Judul dokumen wajib diisi.'); return false; }
            if (!type) { w.Swal.showValidationMessage('Jenis dokumen wajib dipilih.'); return false; }
            if (!sector) { w.Swal.showValidationMessage('Sektor dokumen wajib dipilih.'); return false; }
            if (uploadInputMode === 'file' && !selectedFile) {
              w.Swal.showValidationMessage('Pilih satu berkas dokumen terlebih dahulu.');
              return false;
            }
            if (uploadInputMode === 'gdrive') {
              if (!gdriveUrl) { w.Swal.showValidationMessage('Masukkan URL Google Drive.'); return false; }
              if (!/drive\.google\.com/i.test(gdriveUrl)) {
                w.Swal.showValidationMessage('URL harus berasal dari Google Drive (drive.google.com).');
                return false;
              }
            }

            let finalUrl = gdriveUrl;
            let fileType = 'PDF';
            let ukuran = '0 MB';

            if (uploadInputMode === 'file' && selectedFile) {
              fileType = detectFileType(selectedFile.name);
              ukuran = formatFileSize(selectedFile.size);
              setProg(25, 'Membaca berkas dokumen...');
              const dataBase64 = await readFileAsBase64(selectedFile);
              setProg(55, 'Mengunggah berkas ke Google Drive...');
              const upRes = await fetch('/api/arsip/docs/upload-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  filename: selectedFile.name,
                  mimeType: selectedFile.type || 'application/pdf',
                  dataBase64,
                }),
              });
              const upJson = await upRes.json().catch(() => ({}));
              if (!upRes.ok || upJson.ok === false) {
                throw new Error(upJson.message || upJson.error || `Gagal mengunggah berkas (HTTP ${upRes.status})`);
              }
              finalUrl = upJson.url || (upJson.fileId ? `https://drive.google.com/file/d/${upJson.fileId}/view` : '');
              if (!finalUrl) throw new Error('Server tidak mengembalikan URL dokumen hasil unggah.');
            }

            setProg(80, 'Menyimpan ke Arsip & menautkan ke periode...');
            const saveRes = await fetch('/api/arsip/docs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title,
                judul: title,
                type,
                kategori: type,
                sector,
                sektor: sector,
                bidang,
                year,
                tahun: Number(year) || _tahun || curYear,
                tags,
                nomor_dokumen: nomor,
                tanggal_dokumen: tanggalDokumen || null,
                desc,
                deskripsi: desc,
                fileType,
                file_type: fileType,
                ukuran,
                url: finalUrl,
                file_url: finalUrl,
                uploader: uploaderName,
                uploader_id: uploaderNip,
                publik: true,
                kertas_kerja_periode_id: pr.id,
              }),
            });
            const saveJson = await saveRes.json().catch(() => ({}));
            if (!saveRes.ok || saveJson.ok === false) {
              throw new Error(saveJson.message || saveJson.error || `Gagal menyimpan dokumen (HTTP ${saveRes.status})`);
            }

            if (saveJson.tertaut) {
              linkedMessage = 'Dokumen diunggah & otomatis terhubung ke periode';
            } else {
              const createdDocId = idDokumenValid(saveJson?.doc?.id ?? saveJson?.id);
              if (createdDocId != null) {
                const rLink = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}/tautan`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ doc_id: createdDocId, uploaded_by: uploaderNip }),
                });
                const jLink = await rLink.json().catch(() => ({}));
                if (!rLink.ok || jLink.ok === false) {
                  throw new Error(jLink.message || `Dokumen tersimpan, tetapi gagal ditautkan (HTTP ${rLink.status})`);
                }
                linkedMessage = 'Dokumen diunggah & terhubung ke periode';
              } else {
                linkedMessage = 'Dokumen tersimpan di arsip (tautkan manual di tab Pilih dari Arsip)';
              }
            }
            setProg(100, 'Selesai!');
          } else if (!pr.doc_id && activeTab === 'link') {
            const docId = d.getElementById('kkPeriodeDocSel')?.value || '';
            if (docId) {
              const validId = idDokumenValid(docId);
              if (!validId) { w.Swal.showValidationMessage('ID dokumen arsip tidak valid.'); return false; }
              const rLink = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}/tautan`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ doc_id: validId, uploaded_by: uploaderNip }),
              });
              const jLink = await rLink.json().catch(() => ({}));
              if (!rLink.ok || jLink.ok === false) {
                throw new Error(jLink.message || `Gagal menghubungkan dokumen (HTTP ${rLink.status})`);
              }
              linkedMessage = 'Dokumen dihubungkan & periode diperbarui';
            }
          }

          const rPatch = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deadline: deadline || null, is_wajib, catatan }),
          });
          const jPatch = await rPatch.json().catch(() => ({}));
          if (!rPatch.ok || jPatch.ok === false) {
            throw new Error(jPatch.message || `Gagal memperbarui periode (HTTP ${rPatch.status})`);
          }
          return { message: linkedMessage || 'Periode diperbarui', didUpload: !pr.doc_id && activeTab === 'upload' };
        } catch (err) {
          w.Swal.showValidationMessage(err?.message || 'Gagal memproses permintaan.');
          return false;
        }
      },
    });
    if (!res.isConfirmed || !res.value) return;

    toast('success', res.value.message || 'Periode diperbarui');
    await loadTree(_tahun);
    if (res.value.didUpload) {
      if (typeof w.ArsipColumns?.loadArsipDocs === 'function') w.ArsipColumns.loadArsipDocs();
      if (typeof w.loadRealMobileArsipData === 'function') w.loadRealMobileArsipData();
    }
  }

  /* ── RENDER ───────────────────────────────────────────────────────────── */
  function render() {
    const container = d.getElementById('kkTreeContainer');
    if (!container) return;

    const q = (d.getElementById('kkSearchInput')?.value || '').toLowerCase().trim();
    const filter = (d.getElementById('kkStatusFilter')?.value || '').trim();

    let totalOutput = 0, totalWajib = 0, totalTerpenuhi = 0, totalTerlambat = 0;
    const urgentList = [];

    _tree.forEach((p) => (p.kegiatan || []).forEach((k) => (k.subkegiatan || []).forEach((s) => (s.outputs || []).forEach((o) => {
      totalOutput++;
      const st = outputStats(o);
      totalWajib += st.total;
      totalTerpenuhi += st.terpenuhi;
      totalTerlambat += st.terlambat;
      (o.periods || []).forEach((pr) => {
        const pst = periodStatus(pr);
        if ((pst === 'terlambat' || pst === 'menunggu') && pr.deadline) {
          urgentList.push({ pr, o, pst });
        }
      });
    }))));

    const pct = totalWajib > 0 ? Math.round((totalTerpenuhi / totalWajib) * 100) : 0;
    const setTxt = (id, v) => { const el = d.getElementById(id); if (el) el.textContent = v; };
    setTxt('kkStatOutput', String(totalOutput));
    setTxt('kkStatTerpenuhi', `${totalTerpenuhi} / ${totalWajib}`);
    setTxt('kkStatTerlambat', String(totalTerlambat));
    setTxt('kkStatPersen', `${pct}%`);

    // Deadline Terdekat strip
    const dlBox = d.getElementById('kkDeadlineStrip');
    if (dlBox) {
      urgentList.sort((a, b) => String(a.pr.deadline).localeCompare(String(b.pr.deadline)));
      const top5 = urgentList.slice(0, 5);
      if (top5.length) {
        dlBox.classList.remove('hidden');
        dlBox.innerHTML = `<div class="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant mb-1.5">Deadline Terdekat &amp; Terlambat</div>
          <div class="flex flex-wrap gap-2">` + top5.map(({ pr, o, pst }) => `
            <button type="button" onclick="window.ArsipKertasKerja?.openPeriodeModal(${pr.id})" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] cursor-pointer transition-opacity hover:opacity-85 ${pst === 'terlambat' ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300' : 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300'}">
              <span class="material-symbols-outlined text-[14px]">${pst === 'terlambat' ? 'warning' : 'schedule'}</span>
              <span class="font-bold truncate max-w-[180px]">${esc(o.nama)}</span>
              <span class="opacity-80">${esc(pr.periode_label || 'P' + pr.periode)}</span>
              <span class="font-mono font-bold">${esc(pr.deadline)}</span>
            </button>`).join('') + '</div>';
      } else {
        dlBox.classList.add('hidden');
      }
    }

    if (!_tree.length) {
      container.innerHTML = `<div class="py-12 text-center text-xs text-on-surface-variant">Belum ada struktur Program / Kertas Kerja untuk tahun <b>${_tahun}</b>. Klik <b>+ Program</b> untuk mulai menyusun.</div>`;
      return;
    }

    const matchOutput = (o, subText) => {
      const st = outputStats(o);
      if (filter === 'terlambat' && st.terlambat === 0) return false;
      if (filter === 'belum' && st.total > 0 && st.terpenuhi >= st.total) return false;
      if (filter === 'lengkap' && !(st.total > 0 && st.terpenuhi >= st.total)) return false;
      if (q) {
        const hay = `${subText} ${o.nama || ''} ${o.indikator || ''} ${o.pic_nama || ''} ${o.pic_unit || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const htmlParts = [];
    _tree.forEach((p) => {
      const pKey = `p-${p.id}`;
      const pOpen = _openNodes.has(pKey) || !!q || !!filter;
      const kegHtml = [];

      (p.kegiatan || []).forEach((k) => {
        const kKey = `k-${k.id}`;
        const kOpen = _openNodes.has(kKey) || !!q || !!filter;
        const subHtml = [];

        (k.subkegiatan || []).forEach((s) => {
          const rekList = Array.isArray(s.kode_rekening) ? s.kode_rekening : [];
          const subText = `${p.kode} ${p.nama} ${k.kode} ${k.nama} ${s.kode} ${s.nama} ${s.indikator || ''} ${s.pic_nama || ''} ${s.pic_bidang || ''} ${rekList.join(' ')}`;
          const outs = (s.outputs || []).filter((o) => matchOutput(o, subText));
          const subMatchesDirectly = q && subText.toLowerCase().includes(q) && !filter;
          if (!outs.length && (q || filter) && !subMatchesDirectly) return;

          const sKey = `s-${s.id}`;
          const sOpen = _openNodes.has(sKey) || !!q || !!filter;
          const sStats = outs.reduce((acc, o) => {
            const st = outputStats(o);
            acc.t += st.total; acc.ok += st.terpenuhi; acc.late += st.terlambat;
            return acc;
          }, { t: 0, ok: 0, late: 0 });

          const outputsHtml = outs.length ? outs.map((o) => {
            const st = outputStats(o);
            const oPct = st.total > 0 ? Math.round((st.terpenuhi / st.total) * 100) : 0;
            const periodsHtml = (o.periods || []).map((pr) => {
              const pst = periodStatus(pr);
              const chipCls = pst === 'terpenuhi'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                : pst === 'terlambat'
                  ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                  : 'bg-surface-container-low border-outline-variant/30 text-on-surface-variant';
              const icon = pst === 'terpenuhi' ? 'check_circle' : pst === 'terlambat' ? 'warning' : 'schedule';
              return `
                <button type="button" onclick="window.ArsipKertasKerja?.openPeriodeModal(${pr.id})" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] ${chipCls} hover:opacity-80 cursor-pointer transition-opacity" title="${esc(pr.doc_judul || (pr.deadline ? 'Batas: ' + pr.deadline : 'Klik untuk kelola/hubungkan bukti dukung'))}">
                  <span class="material-symbols-outlined text-[14px]">${icon}</span>
                  <span class="font-semibold">${esc(pr.periode_label || 'P' + pr.periode)}</span>
                  ${pr.deadline && !pr.doc_id ? `<span class="font-mono text-[10px] opacity-75">${esc(pr.deadline)}</span>` : ''}
                  ${pr.doc_id ? '<span class="material-symbols-outlined text-[13px]">link</span>' : ''}
                </button>
              `;
            }).join('');

            return `
              <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25 flex flex-col gap-2">
                <div class="flex items-start justify-between gap-3 flex-wrap">
                  <div class="min-w-0 flex-1">
                    <div class="text-xs font-bold text-on-surface">${esc(o.nama)}</div>
                    ${o.indikator ? `<div class="text-[11px] text-on-surface-variant mt-0.5">${esc(o.indikator)}</div>` : ''}
                    <div class="flex items-center gap-2 flex-wrap mt-1 text-[11px] text-on-surface-variant">
                      ${o.pic_nama ? `<span class="inline-flex items-center gap-1 font-medium text-on-surface"><span class="material-symbols-outlined text-[13px] text-primary">person</span>${esc(o.pic_nama)}</span>` : ''}
                      ${o.pic_unit ? `<span>• ${esc(o.pic_unit)}</span>` : ''}
                      ${o.frekuensi ? `<span class="font-mono uppercase text-[10px] px-1.5 py-0.5 rounded bg-surface-container">${esc(o.frekuensi)}</span>` : ''}
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <span class="font-mono tabular-nums text-[11px] font-bold mr-1 ${st.terlambat > 0 ? 'text-rose-600' : (oPct === 100 && st.total > 0 ? 'text-emerald-600' : 'text-on-surface-variant')}">${st.terpenuhi}/${st.total} (${oPct}%)</span>
                    <button type="button" onclick="window.ArsipKertasKerja?.uploadOutput(${o.id})" class="px-2 py-1 rounded-lg bg-[#2563eb]/10 hover:bg-[#2563eb]/20 text-[#2563eb] dark:text-blue-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer" title="Unggah bukti dukung untuk output ini"><span class="material-symbols-outlined text-[13px]">upload</span><span>Unggah</span></button>
                    ${!(o.periods && o.periods.length) ? `<button type="button" onclick="window.ArsipKertasKerja?.generatePeriods(${o.id})" class="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-bold cursor-pointer" title="Generate jadwal periode tahun ${_tahun}">+ Periode</button>` : `<button type="button" onclick="window.ArsipKertasKerja?.syncOutputWajib(${o.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Sinkronkan periode wajib berdasarkan bulan wajib"><span class="material-symbols-outlined text-[15px]">sync</span></button>`}
                    <button type="button" onclick="window.ArsipKertasKerja?.openOutputModal(${s.id}, ${o.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Edit Output"><span class="material-symbols-outlined text-[15px]">edit</span></button>
                    <button type="button" onclick="window.ArsipKertasKerja?.deleteOutput(${o.id}, '${esc(o.nama).replace(/'/g, "\\'")}')" class="p-1 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Hapus Output"><span class="material-symbols-outlined text-[15px]">delete</span></button>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">${periodsHtml || '<span class="text-[11px] text-slate-400">Belum ada jadwal periode — klik "+ Periode".</span>'}</div>
              </div>
            `;
          }).join('') : '<div class="text-[11px] text-slate-400 italic px-1">Belum ada output kertas kerja pada sub kegiatan ini.</div>';

          const subStatus = String(s.status_validasi || 'draft').toLowerCase();
          const subStatusBadge = subStatus === 'disetujui'
            ? '<span class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase">Disetujui</span>'
            : subStatus === 'menunggu'
              ? '<span class="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase">Menunggu</span>'
              : subStatus === 'ditolak'
                ? '<span class="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[10px] font-bold uppercase">Ditolak</span>'
                : '';
          const subMetaBits = [];
          if (s.pic_nama) {
            subMetaBits.push(`<span class="inline-flex items-center gap-1 font-semibold text-on-surface"><span class="material-symbols-outlined text-[13px] text-primary">person</span>${esc(s.pic_nama)}</span>`);
          }
          if (s.pic_bidang) {
            subMetaBits.push(`<span class="inline-flex items-center gap-1 text-on-surface-variant"><span class="material-symbols-outlined text-[13px]">domain</span>${esc(s.pic_bidang)}</span>`);
          }
          if (subStatusBadge) subMetaBits.push(subStatusBadge);
          if (rekList.length) {
            const shown = rekList.slice(0, 2).map((r) => `<span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface-container text-on-surface-variant">${esc(r)}</span>`).join('');
            const extra = rekList.length > 2 ? `<span class="font-mono text-[10px] text-on-surface-variant">+${rekList.length - 2}</span>` : '';
            subMetaBits.push(`<span class="inline-flex items-center gap-1">${shown}${extra}</span>`);
          }

          subHtml.push(`
            <div class="border border-outline-variant/25 rounded-xl bg-surface-container-low/40 overflow-hidden">
              <div class="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-surface-container-low transition-colors">
                <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${sKey}')" class="flex flex-col gap-1 min-w-0 flex-1 text-left cursor-pointer">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="material-symbols-outlined text-[17px] text-on-surface-variant shrink-0">${sOpen ? 'expand_more' : 'chevron_right'}</span>
                    <span class="font-mono text-[11px] font-bold text-primary shrink-0">${esc(s.kode)}</span>
                    <span class="text-xs font-semibold text-on-surface truncate">${esc(s.nama)}</span>
                  </div>
                  ${subMetaBits.length ? `<div class="pl-6 flex items-center gap-2 flex-wrap text-[10.5px]">${subMetaBits.join('')}</div>` : ''}
                </button>
                <div class="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[11px]">
                  ${Number(s.pagu) > 0 ? `<span class="hidden md:inline text-on-surface-variant mr-1">${rupiah(s.pagu)}</span>` : ''}
                  <span class="px-2 py-0.5 rounded-md font-bold ${sStats.late > 0 ? 'bg-rose-100 text-rose-700' : 'bg-surface-container text-on-surface'}">${sStats.ok}/${sStats.t}</span>
                  <button type="button" onclick="window.ArsipKertasKerja?.openOutputModal(${s.id})" class="px-2 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary font-sans text-[10px] font-bold cursor-pointer" title="Tambah Output Kertas Kerja">+ Output</button>
                  <button type="button" onclick="window.ArsipKertasKerja?.openPksModal('subkegiatan', ${k.id}, ${s.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Edit Sub Kegiatan"><span class="material-symbols-outlined text-[15px]">edit</span></button>
                  <button type="button" onclick="window.ArsipKertasKerja?.deletePks('subkegiatan', ${s.id}, '${esc(s.nama).replace(/'/g, "\\'")}')" class="p-1 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Hapus Sub Kegiatan"><span class="material-symbols-outlined text-[15px]">delete</span></button>
                </div>
              </div>
              ${sOpen ? `<div class="px-3.5 pb-3 pt-1 flex flex-col gap-2 border-t border-outline-variant/20">${outputsHtml}</div>` : ''}
            </div>
          `);
        });

        if (!subHtml.length && (q || filter)) return;
        kegHtml.push(`
          <div class="border-l-2 border-primary/25 pl-3 flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2 py-1">
              <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${kKey}')" class="flex items-center gap-2 text-left min-w-0 flex-1 hover:text-primary transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0">${kOpen ? 'expand_more' : 'chevron_right'}</span>
                <span class="font-mono text-[11px] font-bold text-on-surface-variant shrink-0">${esc(k.kode)}</span>
                <span class="text-xs font-bold text-on-surface truncate">${esc(k.nama)}</span>
              </button>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="window.ArsipKertasKerja?.openPksModal('subkegiatan', ${k.id})" class="px-2 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-[10px] font-bold cursor-pointer">+ Sub</button>
                <button type="button" onclick="window.ArsipKertasKerja?.openPksModal('kegiatan', ${p.id}, ${k.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Edit Kegiatan"><span class="material-symbols-outlined text-[15px]">edit</span></button>
                <button type="button" onclick="window.ArsipKertasKerja?.deletePks('kegiatan', ${k.id}, '${esc(k.nama).replace(/'/g, "\\'")}')" class="p-1 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Hapus Kegiatan"><span class="material-symbols-outlined text-[15px]">delete</span></button>
              </div>
            </div>
            ${kOpen ? `<div class="flex flex-col gap-2">${subHtml.join('') || '<div class="text-[11px] text-slate-400 italic">Belum ada sub kegiatan.</div>'}</div>` : ''}
          </div>
        `);
      });

      if (!kegHtml.length && (q || filter)) return;
      htmlParts.push(`
        <div class="rounded-2xl bg-surface-container-lowest border border-outline-variant/30 shadow-xs overflow-hidden">
          <div class="px-4 py-3 bg-surface-container-low/60 flex items-center justify-between gap-2 hover:bg-surface-container-low transition-colors">
            <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${pKey}')" class="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer">
              <span class="material-symbols-outlined text-[20px] text-primary shrink-0">${pOpen ? 'folder_open' : 'folder'}</span>
              <span class="font-mono text-xs font-bold text-primary shrink-0">${esc(p.kode)}</span>
              <span class="text-xs sm:text-sm font-bold text-on-surface truncate">${esc(p.nama)}</span>
            </button>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" onclick="window.ArsipKertasKerja?.openPksModal('kegiatan', ${p.id})" class="px-2.5 py-1 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/30 text-on-surface text-[10px] font-bold cursor-pointer">+ Kegiatan</button>
              <button type="button" onclick="window.ArsipKertasKerja?.openPksModal('program', null, ${p.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Edit Program"><span class="material-symbols-outlined text-[16px]">edit</span></button>
              <button type="button" onclick="window.ArsipKertasKerja?.deletePks('program', ${p.id}, '${esc(p.nama).replace(/'/g, "\\'")}')" class="p-1 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Hapus Program"><span class="material-symbols-outlined text-[16px]">delete</span></button>
            </div>
          </div>
          ${pOpen ? `<div class="p-4 flex flex-col gap-3">${kegHtml.join('') || '<div class="text-xs text-slate-400">Belum ada kegiatan. Klik "+ Kegiatan" untuk menambahkan.</div>'}</div>` : ''}
        </div>
      `);
    });

    container.innerHTML = htmlParts.length
      ? htmlParts.join('')
      : '<div class="py-12 text-center text-xs text-on-surface-variant">Tidak ada Kertas Kerja yang cocok dengan pencarian atau filter.</div>';
  }

  w.ArsipKertasKerja = {
    init,
    loadTree,
    render,
    toggleNode,
    expandAll,
    openPksModal,
    deletePks,
    openOutputModal,
    deleteOutput,
    generatePeriods,
    syncOutputWajib,
    uploadOutput,
    openPeriodeModal,
  };
})(window, document);
