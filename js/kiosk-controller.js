/**
 * Absensi v2 - Mode Kiosk Lobi / Terminal Meja Absen Controller (Live PostgreSQL)
 * Memuat data kehadiran nyata dari /api/stitch/bootstrap (dan /api/stitch/admin/monitoring-today
 * bila terotorisasi), telemetri sesi/jaringan/GPS nyata, serta pencatatan presensi ke /api/stitch/absen.
 */
(function () {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  const AUDIO_STORAGE_KEY = 'kiosk_audio_muted';
  let officeCoords = '-9.648769,119.389232';
  let officeName = 'Kantor BAPPERIDA (Terminal Lobi)';
  let officeRadius = 250;
  let officeLat = null;
  let officeLon = null;
  let shiftMasuk = '07:30';
  let shiftPulang = '16:00';
  let gpsAccuracy = null;
  let gpsLat = null;
  let gpsLon = null;
  const sessionStartedAt = Date.now();

  try {
    window.__kioskAudioMuted = localStorage.getItem(AUDIO_STORAGE_KEY) === '1';
  } catch (_) {
    window.__kioskAudioMuted = false;
  }

  // Pastikan DynamicIsland.playHaptic juga menghormati status mute kiosk
  function hookDynamicIslandAudio() {
    const di = window.DynamicIsland;
    if (di && typeof di.playHaptic === 'function' && !di.__kioskAudioWrapped) {
      const origPlay = di.playHaptic.bind(di);
      di.playHaptic = function (type) {
        if (window.__kioskAudioMuted) return;
        return origPlay(type);
      };
      di.__kioskAudioWrapped = true;
    }
  }

  function playKioskBeep(type) {
    if (window.__kioskAudioMuted) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      if (type === 'error') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.setValueAtTime(160, now + 0.08);
        gain.gain.setValueAtTime(0.07, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.22);
      } else if (type === 'success') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.24);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now);
        osc.stop(now + 0.14);
      }
      osc.onended = () => {
        try { ctx.close(); } catch (_) {}
      };
    } catch (_) {
      // Abaikan bila WebAudio diblokir browser
    }
  }

  function syncAudioButton() {
    const btn = document.getElementById('toggle-audio');
    const icon = document.getElementById('toggle-audio-icon') || btn?.querySelector('.material-symbols-outlined');
    const muted = Boolean(window.__kioskAudioMuted);
    if (icon) icon.textContent = muted ? 'volume_off' : 'volume_up';
    if (btn) {
      btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      btn.setAttribute('title', muted ? 'Suara Pengingat Absensi: Nonaktif' : 'Suara Pengingat Absensi: Aktif');
    }
  }

  function showKioskToast(title, subtitle) {
    const toast = document.getElementById('toast-banner');
    const toastTitle = document.getElementById('toast-title');
    const toastDesc = document.getElementById('toast-desc');
    if (toast) {
      if (toastTitle) toastTitle.textContent = title;
      if (toastDesc) toastDesc.textContent = subtitle;
      toast.classList.remove('hidden');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => toast.classList.add('hidden'), 3800);
    } else if (typeof window.showDynamicIsland === 'function') {
      window.showDynamicIsland({ type: 'info', title, message: subtitle });
    }
  }

  function getTodayWitaStr() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function calcDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function formatDurationHMS(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = String(Math.floor(totalSec / 3600)).padStart(2, '0');
    const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');
    return `${hrs}:${mins}:${secs}`;
  }

  function updateNetworkTelemetry() {
    const online = navigator.onLine !== false;
    const badge = document.getElementById('kioskNetworkBadge');
    const telNet = document.getElementById('kioskTelNetwork');
    const footerHost = document.getElementById('kioskFooterHost');

    if (badge) {
      badge.textContent = online ? 'ONLINE' : 'OFFLINE';
      badge.className = online
        ? 'px-space-sm py-1 rounded bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-semibold'
        : 'px-space-sm py-1 rounded bg-error-container text-on-error-container font-label-sm text-label-sm font-semibold';
    }
    if (telNet) {
      telNet.textContent = `${online ? 'ONLINE' : 'OFFLINE'} • Radius ${officeRadius}m`;
    }
    if (footerHost) {
      const host = window.location.host || 'Terminal Lokal';
      footerHost.textContent = `BAPPERIDA Kab. Sumba Barat • Host ${host} (${online ? 'Online' : 'Offline'})`;
    }
  }

  function updateGpsTelemetry() {
    const telGps = document.getElementById('kioskTelGps');
    const geoMeta = document.getElementById('kioskGeofenceMeta');
    const onlineLabel = navigator.onLine !== false ? 'Jaringan Terhubung' : 'Mode Offline';

    if (gpsAccuracy !== null) {
      const accRounded = Math.round(gpsAccuracy);
      if (telGps) telGps.textContent = `±${accRounded} meter`;
      if (geoMeta) {
        let distPart = '';
        if (gpsLat !== null && gpsLon !== null && officeLat !== null && officeLon !== null) {
          const dist = Math.round(calcDistanceMeters(gpsLat, gpsLon, officeLat, officeLon));
          distPart = ` • Jarak ${dist}m`;
        }
        geoMeta.textContent = `Presisi GPS ±${accRounded} meter${distPart} • ${onlineLabel}`;
      }
    } else {
      if (telGps) telGps.textContent = 'Titik Tetap Lobi';
      if (geoMeta) geoMeta.textContent = `Titik Terminal Lobi • ${onlineLabel}`;
    }
  }

  function initTelemetry() {
    const uptimeEl = document.getElementById('kioskSessionUptime');
    const tickUptime = () => {
      if (uptimeEl) {
        uptimeEl.textContent = `Uptime Sesi: ${formatDurationHMS(Date.now() - sessionStartedAt)}`;
      }
    };
    tickUptime();
    setInterval(tickUptime, 1000);

    updateNetworkTelemetry();
    window.addEventListener('online', () => {
      updateNetworkTelemetry();
      updateGpsTelemetry();
      loadKioskBootstrap();
    });
    window.addEventListener('offline', () => {
      updateNetworkTelemetry();
      updateGpsTelemetry();
    });

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          gpsAccuracy = pos.coords.accuracy;
          gpsLat = pos.coords.latitude;
          gpsLon = pos.coords.longitude;
          updateGpsTelemetry();
        },
        () => {
          gpsAccuracy = null;
          updateGpsTelemetry();
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
      );
    } else {
      updateGpsTelemetry();
    }
  }

  function renderFeedItem(log) {
    const nama = log.Nama || log.nama || 'Aparatur';
    const nip = log.NIP || log.nip || '-';
    const jam = String(log.Jam || log.jam || '--:--').slice(0, 5);
    const jenisRaw = String(log['Jenis Absen'] || log.jenis || 'MASUK').trim();
    const jenisUp = jenisRaw.toUpperCase();
    const isMasuk = !jenisUp.includes('PULANG') && (jenisUp.includes('MASUK') || jenisUp === 'TERLAMBAT');
    const isLuar = jenisUp.includes('LUAR JAM');
    const isLembur = jenisUp.includes('LEMBUR');
    const badgeLabel = isLembur
      ? (jenisUp.includes('PULANG') ? 'Plg Lembur' : 'Msk Lembur')
      : isLuar
        ? (isMasuk ? 'Luar Jam Msk' : 'Luar Jam Plg')
        : (isMasuk ? 'Masuk' : 'Pulang');
    const badgeCls = isLembur
      ? 'bg-indigo-100 text-indigo-700'
      : isLuar
        ? 'bg-amber-100 text-amber-800'
        : isMasuk
          ? 'bg-secondary-container text-on-secondary-container'
          : 'bg-primary-fixed text-primary';
    const avatarCls = isLembur ? 'bg-indigo-600' : isLuar ? 'bg-amber-600' : isMasuk ? 'bg-blue-600' : 'bg-emerald-600';
    const ini = nama.split(/\s+/).filter(p => !p.includes('.')).slice(0, 2).map(p => p[0]).join('').toUpperCase() || 'A';

    return `
      <div class="p-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container transition-colors flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-9 h-9 rounded-lg ${avatarCls} text-white font-bold flex items-center justify-center flex-shrink-0 text-xs">${esc(ini)}</div>
          <div class="flex flex-col min-w-0">
            <span class="text-[13px] font-bold text-on-surface leading-tight truncate">${esc(nama)}</span>
            <span class="text-[11px] text-on-surface-variant font-mono leading-tight truncate">${esc(nip)}</span>
            <div class="flex items-center gap-1 text-secondary mt-0.5">
              <span class="material-symbols-outlined text-[13px]">verified</span>
              <span class="text-[10.5px] font-medium truncate">${esc(log.Lokasi || 'Tercatat di PostgreSQL')}</span>
            </div>
          </div>
        </div>
        <div class="flex flex-col items-end flex-shrink-0 gap-0.5">
          <span class="text-xs font-bold text-on-surface font-mono tabular-nums">${esc(jam)}</span>
          <span class="text-[10px] px-1.5 py-0.5 rounded ${badgeCls} font-semibold whitespace-nowrap">${esc(badgeLabel)}</span>
        </div>
      </div>
    `;
  }

  function renderEmptyFeed() {
    return `
      <div class="p-space-md rounded-xl bg-surface-container-low text-center flex flex-col items-center justify-center gap-1.5 text-on-surface-variant">
        <span class="material-symbols-outlined text-[24px] text-primary">event_available</span>
        <span class="font-body-sm text-body-sm">Belum ada presensi tercatat.</span>
      </div>
    `;
  }

  function updateStatElements(hadir, terlambat, sppd) {
    const elHadir = document.getElementById('kioskStatHadir');
    const elTerlambat = document.getElementById('kioskStatTerlambat');
    const elSppd = document.getElementById('kioskStatSppd');
    if (elHadir) elHadir.textContent = String(hadir);
    if (elTerlambat) elTerlambat.textContent = String(terlambat);
    if (elSppd) elSppd.textContent = String(sppd);
  }

  async function loadKioskBootstrap() {
    const t0 = performance.now();
    try {
      const res = await fetch('/api/stitch/bootstrap');
      const latencyMs = Math.round(performance.now() - t0);
      const latencyEl = document.getElementById('kioskLatencyBadge');
      if (latencyEl) latencyEl.textContent = `PING: ${latencyMs}ms`;

      if (!res.ok) return;
      const json = await res.json();
      if (!json || !json.ok) return;

      if (json.locations && json.locations[0]) {
        const l = json.locations[0];
        officeLat = Number(l.latitude);
        officeLon = Number(l.longitude);
        officeRadius = Number(l.radius) || 250;
        officeCoords = `${l.latitude},${l.longitude}`;
        officeName = `${l.nama_lokasi} (Terminal Lobi)`;

        const coordsEl = document.getElementById('kioskOfficeCoords');
        if (coordsEl && Number.isFinite(officeLat) && Number.isFinite(officeLon)) {
          coordsEl.innerHTML = `<span>LAT: ${esc(officeLat.toFixed(4))}</span><span>•</span><span>LON: ${esc(officeLon.toFixed(4))}</span>`;
        }
        const geoTitle = document.getElementById('kioskGeofenceTitle');
        if (geoTitle) geoTitle.textContent = `${l.nama_lokasi} (Radius ${officeRadius}m)`;

        const footerRadius = document.getElementById('kioskFooterRadius');
        if (footerRadius) footerRadius.textContent = `Radius Geofence: ${officeRadius} m`;

        updateNetworkTelemetry();
        updateGpsTelemetry();
      }

      if (json.shift) {
        shiftMasuk = String(json.shift.masuk || '07:30').slice(0, 5);
        shiftPulang = String(json.shift.pulang || '16:00').slice(0, 5);
        const shiftEl = document.getElementById('kioskShiftLabel');
        if (shiftEl) shiftEl.textContent = `SHIFT ${shiftMasuk} - ${shiftPulang}`;
      }

      const logs = json.recentLogs || [];
      const feedContainer = document.getElementById('kioskFeedList') || document.querySelector('.kiosk-feed-scroll');
      if (feedContainer) {
        feedContainer.innerHTML = logs.length
          ? logs.slice(0, 50).map(renderFeedItem).join('')
          : renderEmptyFeed();
      }

      // Hitung metrik fallback dari feed hari ini (WITA)
      const todayWita = getTodayWitaStr();
      const todayLogs = logs.filter((l) => String(l.Tanggal || '').slice(0, 10) === todayWita);
      const hadirSet = new Set();
      const terlambatSet = new Set();
      const sppdSet = new Set();

      todayLogs.forEach((l) => {
        const key = String(l.NIP || l.nip || l.Nama || '').trim();
        const jenis = String(l['Jenis Absen'] || l.jenis || '').toUpperCase();
        const jam = String(l.Jam || l.jam || '').slice(0, 5);
        if (!key) return;
        if (jenis.includes('MASUK') || jenis === 'TERLAMBAT') {
          hadirSet.add(key);
          if (jenis === 'TERLAMBAT' || jenis === 'DI LUAR JAM MASUK' || (jam && jam > shiftMasuk)) {
            terlambatSet.add(key);
          }
        }
        if (/\b(SPPD|DL|DINAS)\b/i.test(jenis)) {
          sppdSet.add(key);
        }
      });

      let hadirCount = hadirSet.size;
      let terlambatCount = terlambatSet.size;
      let sppdCount = sppdSet.size;

      const syncEl = document.getElementById('kioskSyncStatus');
      if (syncEl) syncEl.textContent = `${todayLogs.length} catatan hari ini`;

      // Bila sesi memiliki token admin/pimpinan, sinkronkan angka monitoring lengkap
      const hasToken = typeof window.getStitchToken === 'function' && Boolean(window.getStitchToken());
      if (hasToken) {
        try {
          const monRes = await fetch('/api/stitch/admin/monitoring-today');
          if (monRes.ok) {
            const monJson = await monRes.json();
            if (monJson && monJson.ok) {
              const rows = Array.isArray(monJson.data) ? monJson.data : [];
              hadirCount = Number(monJson.summary?.hadir ?? hadirCount);
              const lateFromMon = rows.filter((r) => r.jamMasuk && r.jamMasuk !== '-' && String(r.jamMasuk).slice(0, 5) > shiftMasuk).length;
              const sppdFromMon = rows.filter((r) => /\b(SPPD|DL|DINAS)\b/i.test(String(r.statusText || ''))).length;
              terlambatCount = Math.max(terlambatCount, lateFromMon);
              sppdCount = Math.max(sppdCount, sppdFromMon);
            }
          }
        } catch (_) {
          // Non-admin atau offline: gunakan hitungan fallback dari feed
        }
      }

      updateStatElements(hadirCount, terlambatCount, sppdCount);
    } catch (e) {
      console.warn('[Kiosk] bootstrap gagal:', e.message);
      const syncEl = document.getElementById('kioskSyncStatus');
      if (syncEl) syncEl.textContent = 'Menunggu sinkronisasi';
    }
  }

  function openNipModal() {
    const modal = document.getElementById('nip-modal');
    const nipInput = document.getElementById('nip-input');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      if (nipInput) nipInput.focus();
    }
  }

  function closeNipModal() {
    const modal = document.getElementById('nip-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  /* ── FACE RECOGNITION OTOMATIS (Human.js 1:N, identik dengan Meja Absen) ── */
  const HUMAN_CDN = 'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.2.1/dist/human.js';
  const HUMAN_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.2.1/models/';
  let _kioskHuman = null;
  let _kioskFaces = []; // [{ id, nip, nama, descriptor }]
  let _kioskThreshold = 0.55;
  let _kioskFaceBusy = false;
  let _kioskSubmitting = false;
  let _kioskLastHit = { nip: '', count: 0 };
  const _kioskCooldown = new Map(); // nip -> timestamp ms
  const KIOSK_COOLDOWN_MS = 15000;

  function setFaceUiStatus(text, icon = 'face_retouching_natural', spin = false) {
    const ic = document.getElementById('kioskFaceStatusIcon');
    const tx = document.getElementById('kioskFaceStatusText');
    if (ic) {
      ic.textContent = icon;
      ic.classList.toggle('animate-spin', Boolean(spin));
    }
    if (tx) tx.textContent = text;
  }

  function setFaceBadge(text, ok = true) {
    const el = document.getElementById('kioskFaceBadge');
    const ic = document.getElementById('kioskFaceBadgeIcon');
    if (el) el.textContent = text;
    if (ic) ic.textContent = ok ? 'check_circle' : 'warning';
  }

  function showKioskMatchBanner(kind, title, subtitle, badgeText) {
    const box = document.getElementById('kioskMatchBanner');
    if (!box) return;
    const isErr = kind === 'error';
    const isWarn = kind === 'warn';
    box.className = `absolute inset-x-4 bottom-16 z-30 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur-md border flex items-center justify-between gap-3 transition-all ${
      isErr
        ? 'bg-red-900/90 border-red-400/40'
        : isWarn
          ? 'bg-amber-900/90 border-amber-400/40'
          : 'bg-emerald-900/90 border-emerald-400/40'
    }`;
    const iconWrap = document.getElementById('kioskMatchIconWrap');
    const iconEl = document.getElementById('kioskMatchIcon');
    const nameEl = document.getElementById('kioskMatchName');
    const subEl = document.getElementById('kioskMatchSub');
    const badgeEl = document.getElementById('kioskMatchBadge');
    if (iconWrap) iconWrap.className = `w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${isErr ? 'bg-red-500/25 text-red-200' : isWarn ? 'bg-amber-500/25 text-amber-200' : 'bg-emerald-500/25 text-emerald-200'}`;
    if (iconEl) iconEl.textContent = isErr ? 'error' : isWarn ? 'info' : 'verified_user';
    if (nameEl) nameEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
    if (badgeEl) {
      badgeEl.textContent = badgeText || (isErr ? 'GAGAL' : isWarn ? 'INFO' : 'TERCATAT');
      badgeEl.className = `px-2.5 py-1 rounded-lg text-white text-xs font-extrabold uppercase shrink-0 ${isErr ? 'bg-red-600' : isWarn ? 'bg-amber-600' : 'bg-emerald-600'}`;
    }
    clearTimeout(box._t);
    box._t = setTimeout(() => box.classList.add('hidden'), 4200);
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      if (window.Human) return resolve();
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Gagal memuat Human.js')), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Gagal memuat Human.js'));
      document.head.appendChild(s);
    });
  }

  async function loadRegisteredFaces() {
    try {
      const [facesRes, setRes] = await Promise.all([
        fetch('/api/media/faces'),
        fetch('/api/media/face-settings').catch(() => null),
      ]);
      if (setRes && setRes.ok) {
        const sj = await setRes.json().catch(() => null);
        const st = sj?.data?.settings || sj?.settings || sj?.data || {};
        if (st.meja_threshold) _kioskThreshold = Math.max(0.4, Math.min(0.9, parseFloat(st.meja_threshold) || 0.55));
        else if (st.face_threshold) _kioskThreshold = Math.max(0.4, Math.min(0.9, parseFloat(st.face_threshold) || 0.55));
      }
      if (!facesRes.ok) {
        setFaceBadge('Gagal memuat database wajah', false);
        return 0;
      }
      const fj = await facesRes.json().catch(() => ({}));
      const rawRows = fj?.data?.rows || fj?.rows || fj?.data || [];
      const parsed = [];
      for (const row of rawRows) {
        const nip = String(row.nip || row.NIP || '').trim();
        if (!nip || !row.face_histogram) continue;
        let desc = row.face_histogram;
        if (typeof desc === 'string') {
          try { desc = JSON.parse(desc); } catch (_) { continue; }
        }
        if (Array.isArray(desc) && desc.length >= 128) {
          parsed.push({
            id: String(row.id || ''),
            nip,
            nama: String(row.nama || row.username || nip).trim(),
            descriptor: desc,
          });
        }
      }
      _kioskFaces = parsed;
      setFaceBadge(`Biometrik ASN Aktif (${parsed.length} wajah)`, parsed.length > 0);
      return parsed.length;
    } catch (err) {
      console.warn('[Kiosk Face] Gagal memuat daftar wajah:', err.message);
      setFaceBadge('Database wajah tidak tersedia', false);
      return 0;
    }
  }

  function matchKioskFace(embedding) {
    if (!embedding || !_kioskFaces.length || !_kioskHuman) return null;
    let best = null;
    let second = 0;
    const capDim = embedding.length;
    for (const ref of _kioskFaces) {
      const refDesc = ref.descriptor;
      if (!refDesc || refDesc.length !== capDim) continue;
      let sim = 0;
      if (capDim >= 512) {
        sim = _kioskHuman.match.similarity(refDesc, embedding);
      } else {
        let sum = 0;
        for (let i = 0; i < capDim; i++) {
          const d = refDesc[i] - embedding[i];
          sum += d * d;
        }
        sim = Math.max(0, 1 - Math.sqrt(sum) / 1.5);
      }
      if (!best || sim > best.score) {
        if (best) second = best.score;
        best = { ...ref, score: sim };
      } else if (sim > second) {
        second = sim;
      }
    }
    if (!best || best.score < _kioskThreshold) return null;
    if (second > 0 && (best.score - second) < 0.04) return null;
    return best;
  }

  async function initKioskFaceRecognition(video) {
    setFaceUiStatus('Memuat Model AI Wajah...', 'progress_activity', true);
    const faceCount = await loadRegisteredFaces();
    if (!faceCount) {
      setFaceUiStatus('Belum ada data wajah terdaftar — gunakan Input NIP', 'info', false);
      return;
    }
    try {
      await loadScriptOnce(HUMAN_CDN);
      const HumanCtor = window.Human?.Human || window.Human?.default || window.Human;
      if (typeof HumanCtor !== 'function') throw new Error('Constructor Human.js tidak ditemukan');
      const human = new HumanCtor({
        modelBasePath: HUMAN_MODELS,
        cacheModels: true,
        debug: false,
        backend: 'webgl',
        face: {
          enabled: true,
          detector: { enabled: true, maxDetected: 1, minConfidence: 0.55 },
          description: { enabled: true },
          mesh: { enabled: false },
          iris: { enabled: false },
          emotion: { enabled: false },
          antispoof: { enabled: false },
          liveness: { enabled: false },
        },
        body: { enabled: false },
        hand: { enabled: false },
        object: { enabled: false },
        gesture: { enabled: false },
        segmentation: { enabled: false },
      });
      await human.load();
      await human.warmup();
      _kioskHuman = human;
      setFaceUiStatus(`Siap — Arahkan Wajah ke Kamera (${faceCount} ASN)`, 'face', false);

      // Refresh database wajah tiap 5 menit
      setInterval(loadRegisteredFaces, 5 * 60 * 1000);

      // Loop deteksi wajah otomatis tiap 450ms
      setInterval(async () => {
        if (_kioskFaceBusy || _kioskSubmitting || !_kioskHuman || !video || video.readyState < 2 || video.paused) return;
        const modal = document.getElementById('nip-modal');
        if (modal && !modal.classList.contains('hidden')) return;
        _kioskFaceBusy = true;
        try {
          const res = await _kioskHuman.detect(video);
          const face = res && res.face && res.face.length ? res.face[0] : null;
          if (!face || !face.embedding) {
            _kioskLastHit = { nip: '', count: 0 };
            setFaceUiStatus('Arahkan Wajah ke Kamera...', 'face', false);
            return;
          }
          const matched = matchKioskFace(face.embedding);
          if (!matched) {
            _kioskLastHit = { nip: '', count: 0 };
            setFaceUiStatus('Wajah terdeteksi, belum dikenali', 'person_search', false);
            return;
          }
          const now = Date.now();
          const lastCd = _kioskCooldown.get(matched.nip) || 0;
          if (now - lastCd < KIOSK_COOLDOWN_MS) {
            setFaceUiStatus(`${matched.nama} — baru saja diproses`, 'check_circle', false);
            return;
          }
          if (_kioskLastHit.nip === matched.nip) {
            _kioskLastHit.count += 1;
          } else {
            _kioskLastHit = { nip: matched.nip, count: 1 };
          }
          const pct = Math.round(matched.score * 100);
          if (_kioskLastHit.count < 2) {
            setFaceUiStatus(`Mengenali ${matched.nama} (${pct}%)...`, 'progress_activity', true);
            return;
          }
          _kioskLastHit = { nip: '', count: 0 };
          _kioskCooldown.set(matched.nip, now);
          setFaceUiStatus(`Mencatat presensi ${matched.nama}...`, 'progress_activity', true);
          await submitKioskAttendance('AUTO', matched.nip, { nama: matched.nama, score: pct, viaFace: true });
        } catch (err) {
          console.warn('[Kiosk Face Loop]', err?.message || err);
        } finally {
          _kioskFaceBusy = false;
        }
      }, 450);
    } catch (err) {
      console.warn('[Kiosk Face] Gagal inisialisasi AI:', err?.message || err);
      setFaceUiStatus('AI Wajah gagal dimuat — gunakan Input NIP', 'warning', false);
      setFaceBadge('AI Wajah Offline', false);
    }
  }

  async function submitKioskAttendance(jenis = 'AUTO', nipOverride, meta = {}) {
    if (_kioskSubmitting) return;
    const nipInput = document.getElementById('nip-input');
    const nip = String(nipOverride || nipInput?.value || localStorage.getItem('stitch_active_nip') || localStorage.getItem('MY_NIP') || '').trim();
    if (!nip) {
      openNipModal();
      playKioskBeep('error');
      showKioskToast('Masukkan NIP Pegawai', 'Ketik 18 digit NIP Anda untuk mencatat presensi.');
      return;
    }

    _kioskSubmitting = true;
    try {
      const res = await fetch('/api/stitch/absen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nip,
          jenis: jenis || 'AUTO',
          lokasi: officeName,
          koordinat: officeCoords,
          akurasi: gpsAccuracy !== null && gpsAccuracy <= 100 ? Math.round(gpsAccuracy) : 8,
          ket: meta.viaFace ? `Terminal Kiosk Face AI (${meta.score || 0}%)` : 'Terminal Kiosk Lobi BAPPERIDA'
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        const isAlready = res.status === 409;
        playKioskBeep(isAlready ? 'info' : 'error');
        if (window.StitchAudio && typeof window.StitchAudio.speak === 'function') {
          const spName = String(meta.nama || '').split(',')[0].trim();
          window.StitchAudio.speak(isAlready
            ? (spName ? `${spName}, absen hari ini sudah tercatat` : 'Absen hari ini sudah tercatat')
            : 'Presensi gagal, silakan coba lagi');
        }
        showKioskToast(isAlready ? 'Presensi Sudah Tercatat' : 'Presensi Ditolak', json.message || 'Gagal mencatat presensi.');
        if (meta.viaFace) {
          showKioskMatchBanner(isAlready ? 'warn' : 'error', meta.nama || nip, json.message || 'Presensi ditolak', isAlready ? 'SUDAH ABSEN' : 'DITOLAK');
        }
        return;
      }

      closeNipModal();
      if (nipInput) nipInput.value = '';
      const recordedJenis = String(json.record?.['Jenis Absen'] || jenis || 'PRESENSI').toUpperCase();
      const recordedNama = json.record?.Nama || meta.nama || nip;
      if (window.StitchAudio && typeof window.StitchAudio.playAbsenSuccess === 'function') {
        window.StitchAudio.playAbsenSuccess(recordedNama, recordedJenis);
      } else {
        playKioskBeep('success');
      }
      showKioskToast(`Presensi ${recordedJenis} Tercatat`, `${recordedNama} • ${json.witaTime || ''}`);
      if (meta.viaFace) {
        showKioskMatchBanner('success', recordedNama, `${nip} • ${json.witaTime || ''}${meta.score ? ` • Cocok ${meta.score}%` : ''}`, recordedJenis);
      }
      await loadKioskBootstrap();
    } catch (err) {
      playKioskBeep('error');
      showKioskToast('Kesalahan Koneksi', err.message);
    } finally {
      _kioskSubmitting = false;
    }
  }

  function setupNavbarTabs() {
    const nav = document.querySelector('header nav');
    if (!nav) return;
    const links = Array.from(nav.querySelectorAll('a[data-path]'));
    const activeClasses = (nav.dataset.activeClasses || 'bg-surface-container-highest text-primary font-semibold').split(/\s+/).filter(Boolean);
    const inactiveClasses = ['font-label-md', 'text-label-md', 'text-on-surface-variant', 'hover:text-on-surface', 'hover:bg-surface-container'];
    const sectionMap = {
      'kiosk-scanner': 'kiosk-scanner-section',
      'todays-roster': 'todays-roster-section',
      'terminal-diagnostics': 'terminal-diagnostics-section'
    };

    links.forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const path = link.getAttribute('data-path') || '';

        links.forEach((other) => {
          other.removeAttribute('aria-current');
          other.classList.remove(...activeClasses);
          other.classList.add(...inactiveClasses);
        });
        link.setAttribute('aria-current', 'page');
        link.classList.remove(...inactiveClasses);
        link.classList.add(...activeClasses);

        if (path === 'manual-attendance') {
          openNipModal();
          return;
        }

        const targetId = sectionMap[path];
        const target = targetId ? document.getElementById(targetId) : null;
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('ring-2', 'ring-primary/40');
          setTimeout(() => target.classList.remove('ring-2', 'ring-primary/40'), 1400);
        }
      });
    });
  }

  function syncFullscreenButton() {
    const icon = document.getElementById('admin-pin-icon');
    const label = document.getElementById('admin-pin-label');
    const isFs = Boolean(document.fullscreenElement);
    if (icon) icon.textContent = isFs ? 'fullscreen_exit' : 'lock';
    if (label) label.textContent = isFs ? 'Keluar Layar Penuh' : 'Kunci Kiosk';
  }

  async function confirmDialog(opts) {
    if (typeof window.Swal !== 'undefined' && typeof window.Swal.fire === 'function') {
      return window.Swal.fire(opts);
    }
    if (window.DynamicIsland && typeof window.DynamicIsland.confirm === 'function') {
      return window.DynamicIsland.confirm(opts.title, opts.text, opts);
    }
    return { isConfirmed: window.confirm(`${opts.title}\n\n${opts.text}`) };
  }

  async function handleAdminPinLock() {
    const isFs = Boolean(document.fullscreenElement);
    if (!isFs) {
      const res = await confirmDialog({
        title: 'Aktifkan Mode Kunci Kiosk?',
        text: 'Terminal akan masuk ke mode layar penuh (Fullscreen) agar fokus untuk layanan presensi lobi.',
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Masuk Layar Penuh',
        cancelButtonText: 'Batal'
      });
      if (!res?.isConfirmed) return;
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
        playKioskBeep('info');
        showKioskToast('Mode Kiosk Aktif', 'Tekan Esc atau tombol Keluar Layar Penuh untuk membuka.');
      } catch (err) {
        showKioskToast('Layar Penuh Ditolak', err.message || 'Browser memblokir mode layar penuh.');
      }
      return;
    }

    const res = await confirmDialog({
      title: 'Keluar dari Mode Kunci Kiosk?',
      text: 'Terminal akan keluar dari mode layar penuh.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Keluar Layar Penuh',
      cancelButtonText: 'Tetap Terkunci'
    });
    if (!res?.isConfirmed) return;
    try {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
      playKioskBeep('info');
    } catch (err) {
      showKioskToast('Gagal Keluar Layar Penuh', err.message);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    hookDynamicIslandAudio();
    syncAudioButton();
    syncFullscreenButton();
    document.addEventListener('fullscreenchange', syncFullscreenButton);

    const camStatus = document.getElementById('kioskCameraStatus');
    const camRes = document.getElementById('kioskCameraRes');
    const video = document.getElementById('cameraVideo') || document.getElementById('kioskCamera') || document.querySelector('video');
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && video) {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
        .then((stream) => {
          video.srcObject = stream;
          video.play().catch(() => {});
          const track = stream.getVideoTracks()[0];
          const s = track && typeof track.getSettings === 'function' ? track.getSettings() : {};
          if (camStatus) camStatus.textContent = 'Kamera Aktif';
          if (camRes) {
            const dims = s.width && s.height ? `${s.width}x${s.height}` : 'Stream Aktif';
            const fps = s.frameRate ? ` ${Math.round(s.frameRate)}fps` : '';
            camRes.textContent = `${dims}${fps}`;
          }
          initKioskFaceRecognition(video);
        })
        .catch(() => {
          if (camStatus) camStatus.textContent = 'Kamera Tidak Tersedia';
          if (camRes) camRes.textContent = 'Gunakan Input NIP';
          setFaceUiStatus('Kamera tidak tersedia — gunakan Input NIP', 'videocam_off', false);
          setFaceBadge('Kamera Offline', false);
          console.warn('[Kiosk] Kamera tidak tersedia.');
        });
    } else {
      if (camStatus) camStatus.textContent = 'Kamera Tidak Didukung';
      if (camRes) camRes.textContent = 'Mode NIP Manual';
      setFaceUiStatus('Kamera tidak didukung — gunakan Input NIP', 'videocam_off', false);
    }

    initTelemetry();
    loadKioskBootstrap();
    setInterval(() => {
      if (document.visibilityState === 'visible') loadKioskBootstrap();
    }, 12000);
    if (window.StitchSync && typeof window.StitchSync.on === 'function') {
      window.StitchSync.on(['presensi', 'absen', 'lokasi', 'visibility'], () => loadKioskBootstrap(), 250);
    }

    setupNavbarTabs();

    const toggleAudioBtn = document.getElementById('toggle-audio');
    if (toggleAudioBtn) {
      toggleAudioBtn.addEventListener('click', () => {
        window.__kioskAudioMuted = !window.__kioskAudioMuted;
        try {
          localStorage.setItem(AUDIO_STORAGE_KEY, window.__kioskAudioMuted ? '1' : '0');
        } catch (_) {}
        syncAudioButton();
        if (!window.__kioskAudioMuted) {
          playKioskBeep('info');
        }
        showKioskToast(
          window.__kioskAudioMuted ? 'Suara Terminal Dibisukan' : 'Suara Terminal Aktif',
          window.__kioskAudioMuted ? 'Efek audio umpan balik dinonaktifkan' : 'Efek audio umpan balik diaktifkan'
        );
      });
    }

    const adminPinBtn = document.getElementById('admin-pin-btn');
    if (adminPinBtn) {
      adminPinBtn.addEventListener('click', handleAdminPinLock);
    }

    const bind = (id, jenis) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', () => submitKioskAttendance(jenis));
    };

    bind('modal-submit-auto', 'AUTO');
    bind('modal-submit-in', 'MASUK');
    bind('modal-submit-out', 'PULANG');

    const keypadOkBtn = document.getElementById('keypad-ok') || Array.from(document.querySelectorAll('.keypad-btn')).find((b) => b.textContent.trim() === 'OK');
    const nipInput = document.getElementById('nip-input');
    const triggerKeypadSubmit = () => {
      const val = String(nipInput?.value || '').trim();
      if (!val) {
        playKioskBeep('error');
        showKioskToast('NIP Masih Kosong', 'Masukkan 18 digit NIP pegawai terlebih dahulu.');
        if (nipInput) nipInput.focus();
        return;
      }
      submitKioskAttendance('AUTO', val);
    };

    if (keypadOkBtn) {
      keypadOkBtn.addEventListener('click', triggerKeypadSubmit);
    }
    if (nipInput) {
      nipInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerKeypadSubmit();
        }
      });
    }
  });
})();
