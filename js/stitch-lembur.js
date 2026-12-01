/* Stitch Rekap & Cetak Daftar Hadir Lembur (terhubung ke /api/lembur & /api/lembur/archive) */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  let _rows = [];
  let _archives = [];

  function toMinutes(jam) {
    const m = String(jam || '').match(/(\d{1,2}):(\d{2})/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function calcDurasiMenit(mulai, selesai) {
    const a = toMinutes(mulai);
    const b = toMinutes(selesai);
    if (a === null || b === null) return 0;
    return b >= a ? (b - a) : ((24 * 60 - a) + b);
  }

  function formatDurasi(menit) {
    if (!menit || menit <= 0) return '-';
    const h = Math.floor(menit / 60);
    const m = menit % 60;
    if (h > 0 && m > 0) return `${h}j ${m}m`;
    if (h > 0) return `${h} jam`;
    return `${m} mnt`;
  }

  function defaultRange() {
    const now = new Date(Date.now() + 8 * 3600000);
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const today = now.toISOString().slice(0, 10);
    return { dari: `${y}-${m}-01`, sampai: today };
  }

  function initInputs() {
    const { dari, sampai } = defaultRange();
    const elD = d.getElementById('lemburDari');
    const elS = d.getElementById('lemburSampai');
    if (elD && !elD.value) elD.value = dari;
    if (elS && !elS.value) elS.value = sampai;
  }

  function renderTable() {
    const tbody = d.getElementById('lemburTableBody');
    const summaryEl = d.getElementById('lemburSummaryBadge');
    if (!tbody) return;
    if (!_rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="py-8 text-center text-xs text-slate-400">Belum ada data presensi lembur pada rentang tanggal terpilih.</td></tr>';
      if (summaryEl) summaryEl.textContent = '0 catatan • 0 jam';
      return;
    }

    let totalMenit = 0;
    tbody.innerHTML = _rows.map((r, i) => {
      const mulai = r.jam_lembur_masuk || '-';
      const selesai = r.jam_lembur_pulang || '-';
      const dur = calcDurasiMenit(r.jam_lembur_masuk, r.jam_lembur_pulang);
      totalMenit += dur;
      const uraian = r.ket_lembur || r.tugas_detail || 'Kerja Lembur';
      return `
        <tr class="border-b border-slate-100 dark:border-slate-800/80 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
          <td class="px-3 py-2.5 text-center font-mono tabular-nums text-xs text-slate-500">${i + 1}</td>
          <td class="px-3 py-2.5">
            <div class="text-xs font-bold text-slate-900 dark:text-white">${esc(r.nama || '-')}</div>
            <div class="text-[11px] font-mono text-slate-400">${esc(r.nip || '-')}</div>
          </td>
          <td class="px-3 py-2.5 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">${esc(String(r.tanggal || '').slice(0, 10))}</td>
          <td class="px-3 py-2.5 font-mono tabular-nums text-xs whitespace-nowrap">
            <span class="font-bold text-indigo-600 dark:text-indigo-400">${esc(mulai)}</span>
            <span class="text-slate-400 mx-1">–</span>
            <span class="font-bold text-violet-600 dark:text-violet-400">${esc(selesai)}</span>
          </td>
          <td class="px-3 py-2.5 font-mono tabular-nums text-xs font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">${esc(formatDurasi(dur))}</td>
          <td class="px-3 py-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs truncate" title="${esc(uraian)}">${esc(uraian)}</td>
        </tr>
      `;
    }).join('');

    if (summaryEl) {
      summaryEl.textContent = `${_rows.length} catatan • Total ${formatDurasi(totalMenit)}`;
    }
  }

  function renderArchives() {
    const wrap = d.getElementById('lemburArchiveList');
    if (!wrap) return;
    if (!_archives.length) {
      wrap.innerHTML = '<p class="text-xs text-slate-400">Belum ada arsip rekap lembur tersimpan.</p>';
      return;
    }
    wrap.innerHTML = _archives.slice(0, 8).map((a) => `
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 text-xs">
        <div class="min-w-0">
          <div class="font-bold text-slate-900 dark:text-white truncate">${esc(a.judul || 'Rekap Lembur')}</div>
          <div class="text-[11px] font-mono text-slate-500">${esc(String(a.tanggal_dari || '').slice(0, 10))} s.d. ${esc(String(a.tanggal_sampai || '').slice(0, 10))}${a.nomor_surat ? ' • ' + esc(a.nomor_surat) : ''}</div>
        </div>
        <button type="button" onclick="window.StitchLembur?.deleteArchive(${Number(a.id)})" class="px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[11px] font-bold cursor-pointer shrink-0">Hapus</button>
      </div>
    `).join('');
  }

  async function load() {
    initInputs();
    const dari = d.getElementById('lemburDari')?.value || defaultRange().dari;
    const sampai = d.getElementById('lemburSampai')?.value || defaultRange().sampai;
    const tbody = d.getElementById('lemburTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">Memuat data lembur...</td></tr>';

    try {
      const [res, archRes] = await Promise.all([
        fetch(`/api/lembur?nips=ALL&only_lembur=1&dari=${encodeURIComponent(dari)}&sampai=${encodeURIComponent(sampai)}`),
        fetch('/api/lembur/archive?limit=10').catch(() => null),
      ]);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.message || `HTTP ${res.status}`);
      _rows = Array.isArray(json.data) ? json.data : [];
      if (archRes && archRes.ok) {
        const aj = await archRes.json().catch(() => ({}));
        _archives = Array.isArray(aj.data) ? aj.data : [];
      }
      renderTable();
      renderArchives();
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-xs text-rose-600">${esc(err.message)}</td></tr>`;
    }
  }

  async function saveArchive() {
    if (!_rows.length) {
      w.Swal?.fire('Data Kosong', 'Tarik data lembur terlebih dahulu sebelum mengarsipkan.', 'info');
      return;
    }
    const dari = d.getElementById('lemburDari')?.value || '';
    const sampai = d.getElementById('lemburSampai')?.value || '';
    const judul = (d.getElementById('lemburJudul')?.value || '').trim() || `Rekap Lembur ${dari} s.d. ${sampai}`;
    const nomor = (d.getElementById('lemburNomorSurat')?.value || '').trim();
    const nips = [...new Set(_rows.map((r) => r.nip).filter(Boolean))];
    const names = [...new Set(_rows.map((r) => r.nama).filter(Boolean))];
    const dates = [...new Set(_rows.map((r) => String(r.tanggal || '').slice(0, 10)).filter(Boolean))].sort();

    try {
      const res = await fetch('/api/lembur/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          judul,
          nomor_surat: nomor,
          tanggal_dari: dari,
          tanggal_sampai: sampai,
          tanggal_list: dates,
          pegawai_nips: nips.join(','),
          pegawai_names: names.join(', '),
          data_json: _rows,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.message || `HTTP ${res.status}`);
      w.Swal?.fire({ icon: 'success', title: 'Diarsipkan', text: 'Rekap lembur berhasil disimpan.', timer: 1800, showConfirmButton: false });
      await load();
    } catch (err) {
      w.Swal?.fire('Gagal', err?.message || 'Tidak dapat mengarsipkan lembur.', 'error');
    }
  }

  async function deleteArchive(id) {
    if (!id) return;
    const cf = await w.Swal?.fire({ icon: 'warning', title: 'Hapus Arsip Lembur?', showCancelButton: true, confirmButtonText: 'Hapus', cancelButtonText: 'Batal', confirmButtonColor: '#dc2626' });
    if (cf && !cf.isConfirmed) return;
    try {
      const res = await fetch('/api/lembur/archive/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.message || `HTTP ${res.status}`);
      await load();
    } catch (err) {
      w.Swal?.fire('Gagal', err?.message || 'Gagal menghapus arsip.', 'error');
    }
  }

  function printDaftarHadir() {
    if (!_rows.length) {
      w.Swal?.fire('Data Kosong', 'Belum ada data lembur untuk dicetak.', 'info');
      return;
    }
    const dari = d.getElementById('lemburDari')?.value || '';
    const sampai = d.getElementById('lemburSampai')?.value || '';
    const judul = (d.getElementById('lemburJudul')?.value || '').trim() || 'DAFTAR HADIR KERJA LEMBUR PEGAWAI';
    const nomor = (d.getElementById('lemburNomorSurat')?.value || '').trim();
    const logoSrc = (w.SppdGenerator && w.SppdGenerator.LOGO_SUMBA_BARAT_B64) || '';

    let totalMenit = 0;
    const trHtml = _rows.map((r, i) => {
      const dur = calcDurasiMenit(r.jam_lembur_masuk, r.jam_lembur_pulang);
      totalMenit += dur;
      return `<tr>
        <td class="c">${i + 1}</td>
        <td><b>${esc(r.nama || '-')}</b><br><span class="mono">${esc(r.nip || '-')}</span></td>
        <td class="c mono">${esc(String(r.tanggal || '').slice(0, 10))}</td>
        <td class="c mono">${esc(r.jam_lembur_masuk || '-')}</td>
        <td class="c mono">${esc(r.jam_lembur_pulang || '-')}</td>
        <td class="c mono"><b>${esc(formatDurasi(dur))}</b></td>
        <td>${esc(r.ket_lembur || r.tugas_detail || 'Kerja Lembur')}</td>
        <td class="c" style="height:28px"></td>
      </tr>`;
    }).join('');

    const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${esc(judul)}</title>
      <style>
        @page { size: A4 landscape; margin: 14mm 15mm; }
        body { font-family: 'Times New Roman', serif; color: #000; margin: 0; font-size: 10.5pt; }
        .kop { display: flex; align-items: center; gap: 14px; border-bottom: 3px double #000; padding-bottom: 8px; margin-bottom: 12px; }
        .kop img { width: 54px; height: auto; }
        .kop-txt { flex: 1; text-align: center; }
        .kop-txt h2 { margin: 0; font-size: 12pt; }
        .kop-txt h1 { margin: 2px 0; font-size: 14pt; }
        .kop-txt p { margin: 0; font-size: 9.5pt; font-style: italic; }
        .title { text-align: center; margin: 10px 0 12px; }
        .title h3 { margin: 0; font-size: 12pt; text-decoration: underline; }
        .title p { margin: 3px 0 0; font-size: 10pt; }
        table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
        th, td { border: 1px solid #000; padding: 5px 6px; vertical-align: middle; }
        th { background: #f1f5f9; text-align: center; font-weight: bold; }
        .c { text-align: center; }
        .mono { font-family: 'Courier New', monospace; font-size: 9pt; }
        .ttd { margin-top: 22px; display: flex; justify-content: flex-end; }
        .ttd-box { width: 260px; text-align: center; }
        .noprint { margin-bottom: 10px; text-align: right; }
        @media print { .noprint { display: none; } }
      </style></head><body>
      <div class="noprint"><button onclick="window.print()" style="padding:7px 14px;background:#2563eb;color:#fff;border:0;border-radius:8px;font-weight:bold;cursor:pointer">Cetak Daftar Hadir Lembur</button></div>
      <div class="kop">
        ${logoSrc ? `<img src="${logoSrc}" alt="Logo">` : ''}
        <div class="kop-txt">
          <h2>PEMERINTAH KABUPATEN SUMBA BARAT</h2>
          <h1>BADAN PERENCANAAN PEMBANGUNAN, RISET DAN INOVASI DAERAH</h1>
          <p>Jl. Wee Karou Nomor — Waikabubak, Provinsi Nusa Tenggara Timur</p>
        </div>
      </div>
      <div class="title">
        <h3>${esc(judul.toUpperCase())}</h3>
        <p>Periode: ${esc(dari)} s.d. ${esc(sampai)}${nomor ? ` • Dasar SPT: ${esc(nomor)}` : ''} • Total Akumulasi: ${esc(formatDurasi(totalMenit))}</p>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width:32px">No</th>
            <th>Nama / NIP</th>
            <th style="width:86px">Tanggal</th>
            <th style="width:68px">Mulai</th>
            <th style="width:68px">Selesai</th>
            <th style="width:74px">Durasi</th>
            <th>Uraian Pekerjaan Lembur</th>
            <th style="width:90px">Paraf</th>
          </tr>
        </thead>
        <tbody>${trHtml}</tbody>
      </table>
      <div class="ttd">
        <div class="ttd-box">
          <div>Waikabubak, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
          <div style="margin-top:4px;font-weight:bold">Mengetahui,<br>Kepala BAPPERIDA Kab. Sumba Barat</div>
          <div style="height:64px"></div>
          <div style="border-top:1px solid #000;padding-top:3px">NIP. ........................................</div>
        </div>
      </div>
      </body></html>`;

    const win = w.open('', '_blank');
    if (!win) { w.Swal?.fire('Popup Diblokir', 'Izinkan popup browser untuk mencetak Daftar Hadir Lembur.', 'warning'); return; }
    win.document.write(html);
    win.document.close();
  }

  d.addEventListener('DOMContentLoaded', () => {
    if (d.getElementById('lemburTableBody')) {
      initInputs();
      d.getElementById('lemburDari')?.addEventListener('change', () => load());
      d.getElementById('lemburSampai')?.addEventListener('change', () => load());
      load();
    }
  });

  w.StitchLembur = { load, saveArchive, deleteArchive, printDaftarHadir };
})(window, document);
