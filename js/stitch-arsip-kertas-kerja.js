/* Stitch Arsip Digital — Kertas Kerja PKS (peta-ekonomi full parity: Tree, CRUD PKS/Output, Generate Periode, Tautan Dokumen) */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const rupiah = (n) => 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');

  let _tahunList = [];
  let _tahun = null;
  let _tree = [];
  let _users = [];
  let _loaded = false;
  const _openNodes = new Set();

  const FREKUENSI_OPTS = ['Bulanan', 'Triwulanan', 'Semesteran', 'Tahunan', 'Insidentil'];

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
    try {
      const r = await fetch('/api/user-list?format=compact');
      const j = await r.json().catch(() => ({}));
      const arr = Array.isArray(j.users) ? j.users : Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : [];
      _users = arr.filter((u) => u && (u.nama || u.username));
    } catch (_) { _users = []; }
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
    const lbl = labels[level] || 'Item';
    const existing = editId ? findNode(level, editId) : null;
    const isSub = level === 'subkegiatan';

    const res = await w.Swal.fire({
      title: `${existing ? 'Edit' : 'Tambah'} ${lbl} (${_tahun})`,
      width: isSub ? 720 : 560,
      html: `
        <div class="text-left space-y-3 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Kode ${lbl} *</label>
              <input id="kkPksKode" type="text" value="${esc(existing?.kode || '')}" placeholder="5.01.01..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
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
                <input id="kkPksTarget" type="text" value="${esc(existing?.target || '')}" placeholder="Contoh: 12 Dokumen" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Pagu Anggaran (Rp)</label>
                <input id="kkPksPagu" type="number" value="${esc(existing?.pagu ?? '')}" placeholder="0" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
              <div>
                <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Realisasi (Rp)</label>
                <input id="kkPksRealisasi" type="number" value="${esc(existing?.realisasi ?? '')}" placeholder="0" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
              </div>
            </div>
          ` : ''}
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: existing ? 'Simpan Perubahan' : `Tambah ${lbl}`,
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      preConfirm: () => {
        const kode = (d.getElementById('kkPksKode')?.value || '').trim();
        const nama = (d.getElementById('kkPksNama')?.value || '').trim();
        if (!kode || !nama) { w.Swal.showValidationMessage('Kode dan Nama wajib diisi.'); return false; }
        const out = { kode, nama, tahun: _tahun, parent_id: parentId };
        if (isSub) {
          out.indikator = (d.getElementById('kkPksIndikator')?.value || '').trim();
          out.target = (d.getElementById('kkPksTarget')?.value || '').trim();
          out.pagu = (d.getElementById('kkPksPagu')?.value || '').trim();
          out.realisasi = (d.getElementById('kkPksRealisasi')?.value || '').trim();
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

  /* ── CRUD OUTPUT KERTAS KERJA ─────────────────────────────────────────── */
  async function openOutputModal(subId, editId = null) {
    const found = editId ? findNode('output', editId) : null;
    const existing = found?.output || null;
    const users = await ensureUsers();
    const picOpts = '<option value="">— Tanpa PIC Khusus —</option>' + users.map((u) => {
      const val = String(u.nip || u.NIP || u.nama || u.username);
      const lbl = `${u.nama || u.username}${u.bidang ? ' • ' + u.bidang : ''}`;
      const sel = existing && String(existing.pic_id || '') === val ? 'selected' : '';
      return `<option value="${esc(val)}" ${sel}>${esc(lbl)}</option>`;
    }).join('');
    const freqOpts = FREKUENSI_OPTS.map((f) => `<option value="${f}" ${(existing?.frekuensi || 'Bulanan') === f ? 'selected' : ''}>${f}</option>`).join('');

    const res = await w.Swal.fire({
      title: `${existing ? 'Edit' : 'Tambah'} Output Kertas Kerja`,
      width: 720,
      html: `
        <div class="text-left space-y-3 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Nama Output / Dokumen Bukti Dukung *</label>
              <input id="kkOutNama" type="text" value="${esc(existing?.nama || '')}" placeholder="Contoh: Laporan Bulanan Realisasi Fisik & Keuangan" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Indikator / Spesifikasi Output</label>
              <input id="kkOutIndikator" type="text" value="${esc(existing?.indikator || '')}" placeholder="Kriteria kelengkapan dokumen..." class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Frekuensi Pelaporan *</label>
              <select id="kkOutFreq" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${freqOpts}</select>
            </div>
            <div>
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Target per Tahun</label>
              <input id="kkOutTarget" type="number" min="1" max="24" value="${esc(existing?.target_per_tahun || 12)}" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Penanggung Jawab (PIC)</label>
              <select id="kkOutPic" class="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">${picOpts}</select>
            </div>
            <div class="sm:col-span-2">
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
      didOpen: (el) => enhancePickers(el),
      preConfirm: () => {
        const nama = (d.getElementById('kkOutNama')?.value || '').trim();
        if (!nama) { w.Swal.showValidationMessage('Nama output wajib diisi.'); return false; }
        return {
          subkegiatan_id: subId,
          tahun: _tahun,
          nama,
          indikator: (d.getElementById('kkOutIndikator')?.value || '').trim(),
          frekuensi: d.getElementById('kkOutFreq')?.value || 'Tahunan',
          target_per_tahun: Number(d.getElementById('kkOutTarget')?.value) || 1,
          pic_id: d.getElementById('kkOutPic')?.value || '',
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

  /* ── KELOLA PERIODE & TAUTAN DOKUMEN ARSIP ────────────────────────────── */
  async function openPeriodeModal(periodeId) {
    const found = findNode('periode', periodeId);
    if (!found) return;
    const { periode: pr, output: o } = found;
    const pst = periodStatus(pr);
    const badgeCls = pst === 'terpenuhi'
      ? 'bg-emerald-100 text-emerald-800'
      : pst === 'terlambat'
        ? 'bg-rose-100 text-rose-800'
        : 'bg-slate-100 text-slate-700';

    let candidates = [];
    if (!pr.doc_id) {
      try {
        const r = await fetch('/api/stitch/kertas-kerja/dokumen-kandidat');
        const j = await r.json().catch(() => ({}));
        if (j.ok && Array.isArray(j.data)) candidates = j.data;
      } catch (_) {}
    }

    const docOpts = '<option value="">— Pilih dokumen arsip untuk dihubungkan —</option>' + candidates.map((doc) =>
      `<option value="${doc.id}">${esc(doc.judul)} ${doc.kategori ? '(' + esc(doc.kategori) + ')' : ''}${doc.tahun ? ' • ' + doc.tahun : ''}</option>`
    ).join('');

    const docSection = pr.doc_id
      ? `<div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3 flex-wrap">
          <div class="min-w-0 flex-1">
            <div class="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Dokumen Bukti Dukung Terhubung</div>
            <div class="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5">${esc(pr.doc_judul || 'Dokumen #' + pr.doc_id)}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${pr.doc_url ? `<a href="${esc(pr.doc_url)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1">Buka<span class="material-symbols-outlined text-[13px]">open_in_new</span></a>` : ''}
            <button type="button" id="kkBtnUnlinkDoc" class="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-[11px] font-bold cursor-pointer">Lepas Tautan</button>
          </div>
        </div>`
      : `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <label class="text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300">Hubungkan Dokumen Arsip (Bukti Dukung)</label>
            <button type="button" id="kkBtnQuickUpload" class="text-[11px] font-bold text-[#2563eb] hover:underline cursor-pointer">+ Unggah Dokumen Baru</button>
          </div>
          <select id="kkPeriodeDocSel" class="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">${docOpts}</select>
          <p class="text-[10px] text-slate-500">Pilih dokumen yang sudah diunggah di tab Dokumen, atau klik "+ Unggah Dokumen Baru" terlebih dahulu.</p>
        </div>`;

    const res = await w.Swal.fire({
      title: `${esc(o.nama)} — ${esc(pr.periode_label || 'P' + pr.periode)}`,
      width: 680,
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
      confirmButtonText: 'Simpan Perubahan',
      cancelButtonText: 'Tutup',
      confirmButtonColor: '#2563eb',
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
        const upBtn = el.querySelector('#kkBtnQuickUpload');
        if (upBtn) {
          upBtn.addEventListener('click', () => {
            w.Swal.close();
            w.ArsipColumns?.openUploadModal?.();
          });
        }
      },
      preConfirm: () => ({
        docId: d.getElementById('kkPeriodeDocSel')?.value || '',
        deadline: d.getElementById('kkPeriodeDeadline')?.value || '',
        is_wajib: !!d.getElementById('kkPeriodeWajib')?.checked,
        catatan: (d.getElementById('kkPeriodeCatatan')?.value || '').trim(),
      }),
    });
    if (!res.isConfirmed || !res.value) return;

    const { docId, deadline, is_wajib, catatan } = res.value;
    if (docId) {
      const rLink = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}/tautan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc_id: Number(docId), uploaded_by: localStorage.getItem('MY_NIP') || '' }),
      });
      const jLink = await rLink.json().catch(() => ({}));
      if (!rLink.ok || jLink.ok === false) {
        w.Swal.fire('Gagal Menghubungkan', jLink.message || `HTTP ${rLink.status}`, 'error');
        return;
      }
    }
    const rPatch = await fetch(`/api/stitch/kertas-kerja/periode/${pr.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deadline: deadline || null, is_wajib, catatan }),
    });
    const jPatch = await rPatch.json().catch(() => ({}));
    if (!rPatch.ok || jPatch.ok === false) {
      w.Swal.fire('Gagal', jPatch.message || `HTTP ${rPatch.status}`, 'error');
      return;
    }
    toast('success', docId ? 'Dokumen dihubungkan & periode diperbarui' : 'Periode diperbarui');
    await loadTree(_tahun);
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
          const subText = `${p.kode} ${p.nama} ${k.kode} ${k.nama} ${s.kode} ${s.nama} ${s.indikator || ''}`;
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
                    <span class="font-mono tabular-nums text-[11px] font-bold mr-1 ${st.late > 0 ? 'text-rose-600' : (oPct === 100 && st.total > 0 ? 'text-emerald-600' : 'text-on-surface-variant')}">${st.terpenuhi}/${st.total} (${oPct}%)</span>
                    ${!(o.periods && o.periods.length) ? `<button type="button" onclick="window.ArsipKertasKerja?.generatePeriods(${o.id})" class="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-bold cursor-pointer" title="Generate jadwal periode tahun ${_tahun}">+ Periode</button>` : ''}
                    <button type="button" onclick="window.ArsipKertasKerja?.openOutputModal(${s.id}, ${o.id})" class="p-1 rounded-lg hover:bg-surface-container text-on-surface-variant cursor-pointer" title="Edit Output"><span class="material-symbols-outlined text-[15px]">edit</span></button>
                    <button type="button" onclick="window.ArsipKertasKerja?.deleteOutput(${o.id}, '${esc(o.nama).replace(/'/g, "\\'")}')" class="p-1 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer" title="Hapus Output"><span class="material-symbols-outlined text-[15px]">delete</span></button>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">${periodsHtml || '<span class="text-[11px] text-slate-400">Belum ada jadwal periode — klik "+ Periode".</span>'}</div>
              </div>
            `;
          }).join('') : '<div class="text-[11px] text-slate-400 italic px-1">Belum ada output kertas kerja pada sub kegiatan ini.</div>';

          subHtml.push(`
            <div class="border border-outline-variant/25 rounded-xl bg-surface-container-low/40 overflow-hidden">
              <div class="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-surface-container-low transition-colors">
                <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${sKey}')" class="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer">
                  <span class="material-symbols-outlined text-[17px] text-on-surface-variant shrink-0">${sOpen ? 'expand_more' : 'chevron_right'}</span>
                  <span class="font-mono text-[11px] font-bold text-primary shrink-0">${esc(s.kode)}</span>
                  <span class="text-xs font-semibold text-on-surface truncate">${esc(s.nama)}</span>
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
    openPeriodeModal,
  };
})(window, document);
