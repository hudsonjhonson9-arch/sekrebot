/* Stitch Desktop — Shared Input Keterangan Pegawai Modal (100% parity dengan Mobile drawerAjukanKeterangan) */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  const APPROVER_ROLES = new Set([
    'ADMIN', 'SUPERADMIN', 'SUPER_ADMIN', 'DEVELOPER',
    'PIMPINAN', 'KABAN', 'KEPALA', 'SEKRETARIS', 'KABID', 'KASUBAG', 'KASUBBAG',
  ]);
  const APPROVER_JABATAN_RE = /\b(kepala\s*(badan|bapperida|bidang)|sekretaris|kabid|ka\.?\s*bid|kasubag\s*umum|kasubbag\s*umum|kepala\s*sub\s*bagian\s*umum)\b/i;

  function getLoadedPerms() {
    try {
      const u = w.StitchApp?.state?.user || w.state?.currentUser || null;
      if (Array.isArray(u?.role_permissions)) return u.role_permissions;
      const raw = localStorage.getItem('MY_PERMS') || localStorage.getItem('MY_PERMISSIONS') || '';
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return null;
  }

  function hasAnyPermMatch(perms, list) {
    if (!Array.isArray(perms) || !perms.length) return false;
    if (perms.includes('*')) return true;
    return list.some((req) => {
      if (perms.includes(req)) return true;
      const mod = String(req).split('.')[0];
      return Boolean(mod && perms.includes(`${mod}.*`));
    });
  }

  function isAdminOrApprover() {
    try {
      const role = String(localStorage.getItem('MY_ROLE') || localStorage.getItem('_sess_role') || '').toUpperCase().trim().replace(/\s+/g, '_');
      if (role === 'SUPERADMIN' || role === 'SUPER_ADMIN') return true;
      const perms = getLoadedPerms();
      if (Array.isArray(perms) && perms.length > 0) {
        return hasAnyPermMatch(perms, ['admin.izin', 'keterangan.approve', 'izin.approve', 'admin.keterangan']);
      }
      if (APPROVER_ROLES.has(role)) return true;
      const jab = String(localStorage.getItem('MY_JABATAN') || '').trim();
      if (APPROVER_JABATAN_RE.test(jab)) return true;
    } catch (_) {}
    return false;
  }

  function syncInputKeteranganUI() {
    const btn = d.getElementById('btnRekapInputKeterangan');
    if (btn) btn.classList.toggle('hidden', !isAdminOrApprover());
  }

  function todayWitaIso(offsetDays = 0) {
    return new Date(Date.now() + 8 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10);
  }

  function diffDaysInclusive(a, b) {
    const t1 = Date.parse(`${a}T00:00:00Z`);
    const t2 = Date.parse(`${b}T00:00:00Z`);
    if (!Number.isFinite(t1) || !Number.isFinite(t2) || t2 < t1) return 1;
    return Math.round((t2 - t1) / 86400000) + 1;
  }

  function compressImageToBase64(file, maxDim = 1280) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca berkas.'));
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!file.type || !file.type.startsWith('image/')) {
          return resolve({ base64: dataUrl, mime: file.type || 'application/pdf', nama: file.name || 'bukti.pdf' });
        }
        const img = new Image();
        img.onerror = () => resolve({ base64: dataUrl, mime: file.type, nama: file.name || 'bukti.jpg' });
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = d.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve({ base64: canvas.toDataURL('image/jpeg', 0.82), mime: 'image/jpeg', nama: (file.name || 'bukti').replace(/\.[^.]+$/, '') + '.jpg' });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  async function openAdminInputKeteranganModal(opts = {}) {
    if (typeof w.Swal === 'undefined') return;
    let pegList = [];
    try {
      const inst = String(localStorage.getItem('ADMIN_SELECTED_INSTANSI') || localStorage.getItem('MY_INSTANSI') || '').trim();
      const instQ = (inst && inst.toUpperCase() !== 'ALL') ? `&instansi_id=${encodeURIComponent(inst)}` : '';
      const res = await fetch(`/api/user-list?format=compact${instQ}`);
      const json = await res.json().catch(() => ({}));
      pegList = Array.isArray(json.data) ? json.data : (Array.isArray(json.rows) ? json.rows : (Array.isArray(json.users) ? json.users : []));
    } catch (_) {}
    pegList = pegList
      .filter((u) => String(u.nip || u.NIP || '').trim())
      .sort((a, b) => String(a.nama || a.username || '').localeCompare(String(b.nama || b.username || ''), 'id'));

    const today = todayWitaIso(0);
    const pegOpts = '<option value="">— Pilih Pegawai —</option>' + pegList.map((u) => {
      const nip = String(u.nip || u.NIP || '').trim();
      const nama = String(u.nama || u.username || '-').trim();
      return `<option value="${esc(nip)}">${esc(nama)} (${esc(nip)})</option>`;
    }).join('');

    let selectedJenis = 'IZIN';
    let buktiState = null;

    const r = await w.Swal.fire({
      title: 'Input Keterangan / Izin Pegawai',
      width: 680,
      html: `
        <div class="text-left space-y-3.5 text-xs pt-1 max-h-[72vh] overflow-y-auto pr-1">
          <!-- Pegawai -->
          <div>
            <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Pegawai *</label>
            <select id="admKetNip" class="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs">${pegOpts}</select>
          </div>

          <!-- Pilihan Jenis Keterangan (Pill Selector seperti Mobile) -->
          <div>
            <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">Jenis Keterangan *</label>
            <div class="grid grid-cols-5 gap-2" id="admKetJenisPills">
              ${[
                ['IZIN', 'Izin'],
                ['SAKIT', 'Sakit'],
                ['TUGAS', 'Dinas Luar'],
                ['CUTI', 'Cuti'],
                ['TUBEL', 'Tubel'],
              ].map(([val, lbl]) => `
                <button type="button" data-adm-jenis="${val}" class="py-2.5 px-1 rounded-xl border text-center text-xs transition-all cursor-pointer ${val === 'IZIN' ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-bold shadow-xs' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-50'}">${lbl}</button>
              `).join('')}
            </div>
          </div>

          <!-- Opsi Izin Beberapa Jam (khusus IZIN) -->
          <div id="admKetIzinJamWrap" class="p-3 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/80">
            <label class="flex items-center gap-2 cursor-pointer font-bold text-amber-900 dark:text-amber-200 text-xs">
              <input type="checkbox" id="admKetCheckJam" class="rounded accent-amber-600 w-4 h-4 cursor-pointer" />
              <span>Izin Hanya Beberapa Jam (Izin Jam Kerja)</span>
            </label>
            <div id="admKetRowJam" class="hidden grid-cols-2 gap-2.5 mt-2.5 pt-2 border-t border-amber-200/60 dark:border-amber-800/60">
              <div>
                <label class="text-[10px] text-slate-500 font-semibold block mb-1">Jam Mulai</label>
                <input id="admKetJamMulai" type="time" value="08:00" class="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold">
              </div>
              <div>
                <label class="text-[10px] text-slate-500 font-semibold block mb-1">Jam Selesai</label>
                <input id="admKetJamSelesai" type="time" value="11:30" class="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold">
              </div>
            </div>
          </div>

          <!-- Rentang Tanggal + Preset Cepat + Badge Durasi -->
          <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-blue-200/80 dark:border-slate-700 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-800 dark:text-slate-200 text-xs">Tanggal / Rentang Keterangan *</span>
              <span id="admKetDurasiBadge" class="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-mono">1 Hari</span>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <button type="button" data-adm-preset="today" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-600 text-white cursor-pointer">Hari Ini</button>
              <button type="button" data-adm-preset="tomorrow" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 cursor-pointer">Besok</button>
              <button type="button" data-adm-preset="3days" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 cursor-pointer">3 Hari</button>
              <button type="button" data-adm-preset="week" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 cursor-pointer">1 Minggu</button>
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Tanggal Mulai</label>
                <input id="admKetMulai" type="date" value="${today}" class="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono">
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Tanggal Selesai</label>
                <input id="admKetSelesai" type="date" value="${today}" class="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono">
              </div>
            </div>
          </div>

          <!-- Alasan / Rincian Keperluan -->
          <div>
            <label class="block font-bold text-slate-700 dark:text-slate-300 mb-1">Alasan / Rincian Keperluan *</label>
            <textarea id="admKetAlasan" rows="3" placeholder="Tuliskan keterangan detail keperluan dinas luar, rawat inap/sakit, nomor SPT, atau kepentingan keluarga..." class="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"></textarea>
          </div>

          <!-- Lampiran Bukti (PDF / JPG / PNG) -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <label class="font-bold text-slate-700 dark:text-slate-300">Lampiran Bukti (Surat Dokter / SPT / Foto)</label>
              <span id="admKetProofHint" class="text-[10px] text-slate-400">Otomatis Sync ke Google Drive</span>
            </div>
            <label for="admKetFileInput" class="flex items-center justify-center gap-2 p-3 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-blue-500 cursor-pointer transition-colors">
              <span class="material-symbols-outlined text-[20px] text-blue-600">upload_file</span>
              <span id="admKetFileLabel" class="text-xs font-semibold text-slate-700 dark:text-slate-200">Klik untuk pilih berkas PDF, JPG, atau PNG</span>
              <input id="admKetFileInput" type="file" accept=".pdf,image/*" class="hidden" />
            </label>
            <div id="admKetFilePreview" class="hidden p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2">
              <span id="admKetFileName" class="text-xs font-bold text-blue-800 dark:text-blue-200 truncate"></span>
              <button type="button" id="admKetFileClear" class="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer shrink-0">Hapus</button>
            </div>
          </div>

          <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            <b>IZIN</b> masuk antrean <b>PENDING</b> untuk konfirmasi <b>Kepala / Sekretaris / KABID / Kasubag Umum / Admin</b>.
            <b>SAKIT</b> lebih dari 1 hari atau berturut-turut (kemarin &amp; hari ini sakit) <b>wajib menyertakan bukti surat dokter</b>.
          </p>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Simpan Keterangan',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      didOpen: (popup) => {
        if (w.StitchPicker) {
          w.StitchPicker.enhanceSelect?.('admKetNip', { searchable: true, placeholder: 'Cari nama atau NIP pegawai...' });
          popup.querySelectorAll('input[type="date"]').forEach((el) => w.StitchPicker.enhanceDate?.(el));
        }
        const updateDurasi = () => {
          const m = d.getElementById('admKetMulai')?.value || today;
          const s = d.getElementById('admKetSelesai')?.value || m;
          const days = diffDaysInclusive(m, s);
          const badge = d.getElementById('admKetDurasiBadge');
          if (badge) badge.textContent = `${days} Hari`;
          const hint = d.getElementById('admKetProofHint');
          if (hint) {
            if (selectedJenis === 'SAKIT' && days > 1) {
              hint.textContent = 'Wajib lampirkan surat dokter (> 1 hari)';
              hint.className = 'text-[10px] font-bold text-rose-600';
            } else if (selectedJenis === 'SAKIT') {
              hint.textContent = 'Wajib jika kemarin juga sakit';
              hint.className = 'text-[10px] font-semibold text-amber-600';
            } else if (selectedJenis === 'TUGAS') {
              hint.textContent = 'Disarankan lampirkan SPT';
              hint.className = 'text-[10px] font-semibold text-blue-600';
            } else {
              hint.textContent = 'Otomatis Sync ke Google Drive';
              hint.className = 'text-[10px] text-slate-400';
            }
          }
        };

        popup.querySelectorAll('[data-adm-jenis]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedJenis = btn.getAttribute('data-adm-jenis') || 'IZIN';
            popup.querySelectorAll('[data-adm-jenis]').forEach((b) => {
              const act = b.getAttribute('data-adm-jenis') === selectedJenis;
              b.className = act
                ? 'py-2.5 px-1 rounded-xl border border-blue-600 bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-bold text-center text-xs transition-all shadow-xs cursor-pointer'
                : 'py-2.5 px-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-center text-xs transition-all hover:bg-slate-50 cursor-pointer';
            });
            const jamWrap = d.getElementById('admKetIzinJamWrap');
            if (jamWrap) jamWrap.classList.toggle('hidden', selectedJenis !== 'IZIN');
            updateDurasi();
          });
        });

        const chkJam = d.getElementById('admKetCheckJam');
        if (chkJam) {
          chkJam.addEventListener('change', () => {
            const row = d.getElementById('admKetRowJam');
            if (row) {
              row.classList.toggle('hidden', !chkJam.checked);
              row.classList.toggle('grid', chkJam.checked);
            }
          });
        }

        popup.querySelectorAll('[data-adm-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const p = btn.getAttribute('data-adm-preset');
            const mInp = d.getElementById('admKetMulai');
            const sInp = d.getElementById('admKetSelesai');
            if (!mInp || !sInp) return;
            if (p === 'today') { mInp.value = todayWitaIso(0); sInp.value = todayWitaIso(0); }
            else if (p === 'tomorrow') { mInp.value = todayWitaIso(1); sInp.value = todayWitaIso(1); }
            else if (p === '3days') { mInp.value = todayWitaIso(0); sInp.value = todayWitaIso(2); }
            else if (p === 'week') { mInp.value = todayWitaIso(0); sInp.value = todayWitaIso(6); }
            mInp.dispatchEvent(new Event('change'));
            sInp.dispatchEvent(new Event('change'));
            updateDurasi();
          });
        });

        d.getElementById('admKetMulai')?.addEventListener('change', updateDurasi);
        d.getElementById('admKetSelesai')?.addEventListener('change', updateDurasi);

        const fileInp = d.getElementById('admKetFileInput');
        if (fileInp) {
          fileInp.addEventListener('change', async () => {
            const file = fileInp.files && fileInp.files[0];
            if (!file) return;
            try {
              buktiState = await compressImageToBase64(file);
              const prev = d.getElementById('admKetFilePreview');
              const nm = d.getElementById('admKetFileName');
              if (nm) nm.textContent = `${buktiState.nama} (${Math.round(file.size / 1024)} KB)`;
              if (prev) prev.classList.remove('hidden');
            } catch (err) {
              w.Swal.showValidationMessage(err.message);
            }
          });
        }
        d.getElementById('admKetFileClear')?.addEventListener('click', () => {
          buktiState = null;
          if (fileInp) fileInp.value = '';
          d.getElementById('admKetFilePreview')?.classList.add('hidden');
        });
      },
      preConfirm: () => {
        const nip = d.getElementById('admKetNip')?.value?.trim() || '';
        const tgl_mulai = d.getElementById('admKetMulai')?.value || '';
        const tgl_selesai = d.getElementById('admKetSelesai')?.value || tgl_mulai;
        const alasan = d.getElementById('admKetAlasan')?.value?.trim() || '';
        const pakaiJam = selectedJenis === 'IZIN' && !!d.getElementById('admKetCheckJam')?.checked;
        const jamMulai = d.getElementById('admKetJamMulai')?.value || '08:00';
        const jamSelesai = d.getElementById('admKetJamSelesai')?.value || '11:30';
        if (!nip) { w.Swal.showValidationMessage('Pilih pegawai terlebih dahulu.'); return false; }
        if (!tgl_mulai || tgl_selesai < tgl_mulai) { w.Swal.showValidationMessage('Rentang tanggal tidak valid.'); return false; }
        if (!alasan) { w.Swal.showValidationMessage('Alasan / keterangan wajib diisi.'); return false; }
        const ketFinal = pakaiJam ? `[Izin Jam ${jamMulai}-${jamSelesai}] ${alasan}` : alasan;
        const payload = {
          nip,
          jenis: selectedJenis,
          tgl_mulai,
          tgl_selesai,
          keterangan: ketFinal,
          request_id: `adm_ket_${nip}_${tgl_mulai}_${Date.now()}`,
        };
        if (pakaiJam) {
          payload.jam_mulai = jamMulai;
          payload.jam_selesai = jamSelesai;
        }
        if (buktiState) {
          payload.bukti_base64 = buktiState.base64;
          payload.bukti_mime = buktiState.mime;
          payload.bukti_nama = buktiState.nama;
        }
        return payload;
      },
    });
    if (!r.isConfirmed || !r.value) return;

    try {
      const resp = await fetch('/api/stitch/keterangan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(r.value),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || json.ok === false) throw new Error(json.message || `HTTP ${resp.status}`);
      w.Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: json.message || 'Keterangan berhasil disimpan.',
        showConfirmButton: false,
        timer: 2600,
      });
      if (typeof opts.onSaved === 'function') opts.onSaved(json);
      if (w.AdminCore?.refresh) w.AdminCore.refresh();
    } catch (err) {
      w.Swal.fire('Gagal Menyimpan Keterangan', err.message || 'Terjadi kesalahan.', 'error');
    }
  }

  w.openAdminInputKeteranganModal = openAdminInputKeteranganModal;
  w.StitchIzinHelper = { openAdminInputKeteranganModal, isAdminOrApprover, syncInputKeteranganUI };

  // Otomatis tampilkan/sembunyikan tombol Input Keterangan sesuai hak akses role
  d.addEventListener('DOMContentLoaded', syncInputKeteranganUI);
  w.addEventListener('stitch:perms-updated', syncInputKeteranganUI);
})(window, document);
