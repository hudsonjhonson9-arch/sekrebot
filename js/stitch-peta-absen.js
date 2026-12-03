/* Stitch Peta Lokasi Absen Pegawai Harian (Leaflet OSM + Satelit Esri)
 * Memuat titik koordinat presensi harian dari GET /api/log dan radius kantor dari GET /api/lokasi-list.
 */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  let _map = null;
  let _streetLayer = null;
  let _satLayer = null;
  let _isSat = false;
  let _geofenceLayer = null;
  let _markersLayer = null;
  let _officeLocations = [];
  let _rawLogs = [];
  let _markerByKey = new Map();
  let _lastBounds = null;

  function todayWita() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function parseCoords(raw) {
    const m = String(raw || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const lat = parseFloat(m[1]);
    const lon = parseFloat(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    if (lat === 0 && lon === 0) return null;
    return { lat, lon };
  }

  function calcDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
  }

  function nearestOfficeDistance(lat, lon) {
    if (!_officeLocations.length) return null;
    let best = null;
    for (const loc of _officeLocations) {
      const la = Number(loc.latitude);
      const lo = Number(loc.longitude);
      if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
      const dist = calcDistanceMeters(lat, lon, la, lo);
      if (!best || dist < best.dist) {
        best = { dist, nama: loc.nama_lokasi || 'Kantor', radius: Number(loc.radius) || 250 };
      }
    }
    return best;
  }

  function classifyJenis(rawJenis) {
    const up = String(rawJenis || 'MASUK').toUpperCase();
    if (up.includes('LEMBUR')) return { group: 'lembur', color: '#7c3aed', bg: 'bg-purple-100 text-purple-800', label: rawJenis };
    if (up.includes('LUAR JAM')) return { group: 'luar', color: '#d97706', bg: 'bg-amber-100 text-amber-800', label: rawJenis };
    if (up.includes('PULANG')) return { group: 'pulang', color: '#059669', bg: 'bg-emerald-100 text-emerald-800', label: rawJenis };
    return { group: 'masuk', color: '#2563eb', bg: 'bg-blue-100 text-blue-800', label: rawJenis || 'MASUK' };
  }

  function ensureMap() {
    if (_map) return _map;
    const el = d.getElementById('petaAbsenMap');
    if (!el || !w.L) return null;
    _map = w.L.map(el, { zoomControl: true }).setView([-9.6488, 119.3892], 15);
    _streetLayer = w.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    });
    _satLayer = w.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri'
    });
    _streetLayer.addTo(_map);
    _geofenceLayer = w.L.layerGroup().addTo(_map);
    _markersLayer = w.L.layerGroup().addTo(_map);
    return _map;
  }

  async function loadOfficeLocations() {
    try {
      const r = await fetch('/api/lokasi-list');
      if (!r.ok) return;
      const j = await r.json().catch(() => null);
      const list = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : (Array.isArray(j?.locations) ? j.locations : []));
      _officeLocations = list;
      drawGeofences();
    } catch (_) {}
  }

  function drawGeofences() {
    const map = ensureMap();
    if (!map || !_geofenceLayer) return;
    _geofenceLayer.clearLayers();
    _officeLocations.forEach((loc) => {
      const lat = Number(loc.latitude);
      const lon = Number(loc.longitude);
      const rad = Number(loc.radius) || 250;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      w.L.circle([lat, lon], {
        radius: rad,
        color: '#2563eb',
        weight: 1.5,
        dashArray: '5 5',
        fillColor: '#3b82f6',
        fillOpacity: 0.08
      }).bindTooltip(`${esc(loc.nama_lokasi || 'Kantor')} (Radius ${rad}m)`, { sticky: true }).addTo(_geofenceLayer);
    });
  }

  function getFilteredLogs() {
    const jenisFilter = String(d.getElementById('petaAbsenJenis')?.value || 'all').toLowerCase();
    const q = String(d.getElementById('petaAbsenSearch')?.value || '').trim().toLowerCase();
    return _rawLogs.filter((row) => {
      const cls = classifyJenis(row['Jenis Absen'] || row.jenis);
      if (jenisFilter !== 'all' && cls.group !== jenisFilter) return false;
      if (q) {
        const hay = `${row.Nama || ''} ${row.NIP || ''} ${row.Lokasi || ''} ${row['Jenis Absen'] || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderMapAndList(autoFit = true) {
    const map = ensureMap();
    const listEl = d.getElementById('petaAbsenList');
    const summaryEl = d.getElementById('petaAbsenSummary');
    const filtered = getFilteredLogs();
    const withCoords = [];
    let noCoordCount = 0;

    filtered.forEach((row, idx) => {
      const pt = parseCoords(row.Koordinat || row.koordinat);
      if (pt) withCoords.push({ row, pt, key: String(row.ID_Log || row.id || idx) });
      else noCoordCount += 1;
    });

    const uniqueEmp = new Set(filtered.map((r) => String(r.NIP || r.Nama || '').trim()).filter(Boolean)).size;
    if (summaryEl) {
      summaryEl.textContent = `${withCoords.length} titik GPS • ${uniqueEmp} pegawai${noCoordCount ? ` (${noCoordCount} tanpa GPS)` : ''}`;
    }

    _markerByKey.clear();
    if (map && _markersLayer) {
      _markersLayer.clearLayers();
      const latLngs = [];

      // Sedikit offset deterministik bila beberapa pegawai memiliki koordinat identik (mis. Kiosk Lobi)
      const coordBuckets = new Map();
      withCoords.forEach(({ row, pt, key }) => {
        const bKey = `${pt.lat.toFixed(5)},${pt.lon.toFixed(5)}`;
        const dupIdx = coordBuckets.get(bKey) || 0;
        coordBuckets.set(bKey, dupIdx + 1);
        let lat = pt.lat;
        let lon = pt.lon;
        if (dupIdx > 0) {
          const angle = (dupIdx * 137.5) * (Math.PI / 180);
          const offset = 0.000035 * Math.ceil(dupIdx / 6);
          lat += Math.sin(angle) * offset;
          lon += Math.cos(angle) * offset;
        }

        const cls = classifyJenis(row['Jenis Absen'] || row.jenis);
        const jam = String(row.Jam || row.jam || '--:--').slice(0, 5);
        const nama = String(row.Nama || row.nama || 'Pegawai');
        const nip = String(row.NIP || row.nip || '-');
        const lokasi = String(row.Lokasi || row.lokasi || '-');
        const akurasi = row.Akurasi != null && row.Akurasi !== '' ? `±${Math.round(Number(row.Akurasi) || 0)}m` : '-';
        const near = nearestOfficeDistance(pt.lat, pt.lon);
        const distHtml = near
          ? `<div style="margin-top:2px;">Jarak ke ${esc(near.nama)}: <strong>${near.dist} m</strong> ${near.dist <= near.radius ? '<span style="color:#059669;">(Dalam Radius)</span>' : '<span style="color:#d97706;">(Di Luar Radius)</span>'}</div>`
          : '';
        const gmapsUrl = `https://www.google.com/maps?q=${pt.lat},${pt.lon}`;

        const popupHtml = `
          <div style="min-width:210px;font-family:'Plus Jakarta Sans',sans-serif;font-size:12px;line-height:1.45;">
            <div style="font-weight:800;color:#0f172a;font-size:13px;">${esc(nama)}</div>
            <div style="font-family:monospace;font-size:11px;color:#64748b;margin-bottom:6px;">${esc(nip)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <span style="padding:2px 7px;border-radius:6px;background:${cls.color};color:#fff;font-weight:700;font-size:10.5px;">${esc(cls.label)}</span>
              <span style="font-family:monospace;font-weight:700;color:#0f172a;">${esc(jam)} WITA</span>
            </div>
            <div style="color:#334155;">Lokasi: <strong>${esc(lokasi)}</strong></div>
            ${distHtml}
            <div style="font-family:monospace;font-size:10.5px;color:#64748b;margin-top:3px;">GPS: ${pt.lat.toFixed(5)}, ${pt.lon.toFixed(5)} (Akurasi ${esc(akurasi)})</div>
            <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:7px;color:#2563eb;font-weight:700;font-size:11px;text-decoration:underline;">Buka di Google Maps ↗</a>
          </div>
        `;

        const marker = w.L.circleMarker([lat, lon], {
          radius: 8,
          fillColor: cls.color,
          color: '#ffffff',
          weight: 2.5,
          opacity: 1,
          fillOpacity: 0.92
        }).bindPopup(popupHtml).addTo(_markersLayer);

        _markerByKey.set(key, { marker, lat, lon });
        latLngs.push([lat, lon]);
      });

      _lastBounds = latLngs.length ? w.L.latLngBounds(latLngs) : null;
      if (autoFit) fitAllPins();
    }

    if (!listEl) return;
    if (!filtered.length) {
      listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Belum ada data absen pada tanggal ini.</div>';
      return;
    }

    listEl.innerHTML = filtered.map((row, idx) => {
      const key = String(row.ID_Log || row.id || idx);
      const pt = parseCoords(row.Koordinat || row.koordinat);
      const cls = classifyJenis(row['Jenis Absen'] || row.jenis);
      const jam = String(row.Jam || row.jam || '--:--').slice(0, 5);
      const near = pt ? nearestOfficeDistance(pt.lat, pt.lon) : null;
      return `
        <button type="button" onclick="window.PetaAbsen?.focusPin('${esc(key)}')" ${pt ? '' : 'disabled'}
          class="w-full text-left p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 hover:bg-blue-50/60 dark:hover:bg-slate-800 transition-colors flex items-start justify-between gap-2 ${pt ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}">
          <div class="min-w-0">
            <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(row.Nama || 'Pegawai')}</div>
            <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">${esc(row.NIP || '-')}</div>
            <div class="text-[10.5px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
              ${pt ? `${esc(row.Lokasi || '-')}${near ? ` • ${near.dist}m` : ''}` : 'Tanpa koordinat GPS'}
            </div>
          </div>
          <div class="flex flex-col items-end shrink-0 gap-1">
            <span class="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 tabular-nums">${esc(jam)}</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${cls.bg} whitespace-nowrap">${esc(cls.label)}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function fitAllPins() {
    if (!_map) return;
    if (_lastBounds && _lastBounds.isValid()) {
      _map.fitBounds(_lastBounds, { padding: [36, 36], maxZoom: 17 });
    } else if (_officeLocations.length) {
      const l = _officeLocations[0];
      if (Number.isFinite(Number(l.latitude)) && Number.isFinite(Number(l.longitude))) {
        _map.setView([Number(l.latitude), Number(l.longitude)], 16);
      }
    }
    setTimeout(() => _map && _map.invalidateSize(), 120);
  }

  function focusPin(key) {
    const item = _markerByKey.get(String(key));
    if (!item || !_map) return;
    _map.setView([item.lat, item.lon], 18, { animate: true });
    item.marker.openPopup();
  }

  function setMapLayer(mode) {
    const map = ensureMap();
    if (!map || !_streetLayer || !_satLayer) return;
    _isSat = mode === 'sat';
    if (_isSat) {
      if (map.hasLayer(_streetLayer)) map.removeLayer(_streetLayer);
      if (!map.hasLayer(_satLayer)) _satLayer.addTo(map);
    } else {
      if (map.hasLayer(_satLayer)) map.removeLayer(_satLayer);
      if (!map.hasLayer(_streetLayer)) _streetLayer.addTo(map);
    }
    const btnStreet = d.getElementById('btnPetaAbsenStreet');
    const btnSat = d.getElementById('btnPetaAbsenSat');
    if (btnStreet) btnStreet.className = `px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${!_isSat ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`;
    if (btnSat) btnSat.className = `px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${_isSat ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`;
  }

  async function loadPetaAbsen(silent = false) {
    const tglEl = d.getElementById('petaAbsenTanggal');
    const tanggal = String(tglEl?.value || todayWita()).trim();
    const listEl = d.getElementById('petaAbsenList');
    if (!silent && listEl) {
      listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Memuat titik lokasi absen...</div>';
    }
    ensureMap();
    if (!_officeLocations.length) await loadOfficeLocations();
    try {
      const r = await fetch(`/api/log?tanggal=${encodeURIComponent(tanggal)}&limit=500`);
      const j = await r.json().catch(() => ({}));
      _rawLogs = Array.isArray(j?.rows) ? j.rows : (Array.isArray(j?.data) ? j.data : (Array.isArray(j) ? j : []));
      renderMapAndList(!silent);
    } catch (err) {
      if (listEl) listEl.innerHTML = `<div class="p-6 text-center text-xs text-rose-500">Gagal memuat lokasi absen: ${esc(err.message)}</div>`;
    }
  }

  function scrollToSection() {
    const sec = d.getElementById('rekapPetaAbsenSection');
    if (sec) {
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => _map && _map.invalidateSize(), 260);
    }
  }

  w.PetaAbsen = {
    load: loadPetaAbsen,
    filter: () => renderMapAndList(false),
    focusPin,
    fitAll: fitAllPins,
    setLayer: setMapLayer,
    scrollTo: scrollToSection,
  };

  d.addEventListener('DOMContentLoaded', () => {
    const sec = d.getElementById('rekapPetaAbsenSection');
    if (!sec) return;
    const tglEl = d.getElementById('petaAbsenTanggal');
    if (tglEl && !tglEl.value) tglEl.value = todayWita();
    loadPetaAbsen();
    if (w.StitchSync && typeof w.StitchSync.on === 'function') {
      w.StitchSync.on(['presensi', 'absen', 'lokasi', 'visibility'], () => loadPetaAbsen(true), 300);
    }
  });
})(window, document);
