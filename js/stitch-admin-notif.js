/* ════ STITCH ADMIN LIVE NOTIFICATIONS ════
 * Notifikasi langsung ke admin saat pegawai mengajukan IZIN (status PENDING):
 *  1. SSE real-time (/api/stitch/notifications/stream) + fallback polling 30 dtk.
 *  2. Kartu alert in-app non-blocking bergaya Stitch dengan tombol "Tinjau Izin".
 *  3. Browser / OS Notification API (jika izin diberikan) dengan klik-untuk-fokus.
 *  4. Sinkronisasi badge lonceng (mobile & desktop) dan auto-refresh daftar izin admin.
 */
(function (root) {
  'use strict';

  const ADMIN_ROLES = new Set([
    'ADMIN',
    'SUPERADMIN',
    'SUPER_ADMIN',
    'KEPALA',
    'SEKRETARIS',
    'KABID',
    'IRBAN',
  ]);
  const ADMIN_PERMS = new Set(['*', 'admin.*', 'admin.izin', 'keterangan.*', 'keterangan.approve']);
  const SEEN_KEY = 'stitch_admin_notif_seen_v1';
  const OS_LOCK_KEY = 'stitch_admin_os_notif_lock_v1';
  const MAX_SEEN = 80;
  const MAX_TOASTS = 3;
  const TOAST_TTL_MS = 14000;
  const POLL_FALLBACK_MS = 30000;

  function escapeHtml(val) {
    return String(val ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function normalizeRole(role) {
    return String(role || '').trim().toUpperCase().replace(/\s+/g, '_');
  }

  function parseJsonSafe(raw, fallback) {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function isAdminFromContext(ctx) {
    const c = ctx || {};
    if (c.is_admin === true || c.is_admin === 'true' || Number(c.is_admin) === 1) return true;
    if (ADMIN_ROLES.has(normalizeRole(c.role))) return true;
    const perms = Array.isArray(c.permissions) ? c.permissions : [];
    for (let i = 0; i < perms.length; i++) {
      if (ADMIN_PERMS.has(String(perms[i] || '').trim())) return true;
    }
    return false;
  }

  function notifKeyFor(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.id != null && String(item.id).trim() !== '') return 'id:' + String(item.id).trim();
    if (item.id_ket) return 'ket:' + String(item.id_ket).trim();
    return 'msg:' + String(item.title || '') + '|' + String(item.created_at || '');
  }

  function formatNotifSummary(item) {
    const title = String(item?.title || 'Pengajuan Izin Baru').trim() || 'Pengajuan Izin Baru';
    const message = String(item?.message || '').trim()
      || (item?.nama ? `${item.nama} mengajukan izin (${item.tgl_range || '-'}).` : 'Ada pengajuan izin pegawai menunggu persetujuan.');
    return { title, message };
  }

  function createSeenTracker(storage) {
    const mem = new Set();
    function load() {
      if (!storage) return [];
      try {
        const arr = parseJsonSafe(storage.getItem(SEEN_KEY), []);
        return Array.isArray(arr) ? arr : [];
      } catch (_) {
        return [];
      }
    }
    function save(list) {
      if (!storage) return;
      try {
        storage.setItem(SEEN_KEY, JSON.stringify(list.slice(-MAX_SEEN)));
      } catch (_) {}
    }
    load().forEach(function (k) { mem.add(String(k)); });

    return {
      has(key) {
        if (!key) return false;
        if (mem.has(key)) return true;
        const fresh = load();
        if (fresh.includes(key)) {
          mem.add(key);
          return true;
        }
        return false;
      },
      mark(key) {
        if (!key) return;
        mem.add(key);
        const list = load().filter(function (k) { return k !== key; });
        list.push(key);
        save(list);
      },
    };
  }

  const pureHelpers = {
    escapeHtml,
    normalizeRole,
    isAdminFromContext,
    notifKeyFor,
    formatNotifSummary,
    createSeenTracker,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = pureHelpers;
  }
  if (!root || typeof root.document === 'undefined') {
    if (root) root.StitchAdminNotif = { _helpers: pureHelpers };
    return;
  }
  if (root.StitchAdminNotif && root.StitchAdminNotif.__initialized) return;

  const doc = root.document;
  const seen = createSeenTracker(root.localStorage);
  let es = null;
  let sseConnected = false;
  let pollTimer = null;
  let reconnectTimer = null;
  let authBlocked = false;
  let started = false;
  let initialSyncDone = false;

  function getToken() {
    try {
      if (typeof root.getStitchToken === 'function') return root.getStitchToken() || '';
      return root.localStorage.getItem('_native_token')
        || root.localStorage.getItem('native_token')
        || root.localStorage.getItem('_sess_token')
        || '';
    } catch (_) {
      return '';
    }
  }

  function isCurrentUserAdmin() {
    try {
      const stateUser = root.state && root.state.currentUser ? root.state.currentUser : null;
      const tgUser = parseJsonSafe(root.localStorage.getItem('tg_user_obj_v5'), null) || {};
      const role = (stateUser && stateUser.role)
        || tgUser.role
        || tgUser.Role
        || root.localStorage.getItem('MY_ROLE')
        || root.localStorage.getItem('_sess_role')
        || '';
      const perms = (stateUser && Array.isArray(stateUser.role_permissions) && stateUser.role_permissions)
        || parseJsonSafe(root.localStorage.getItem('MY_PERMS'), []);
      const isAdminFlag = (stateUser && stateUser.is_admin) || tgUser.is_admin || false;
      return isAdminFromContext({ role, permissions: perms, is_admin: isAdminFlag });
    } catch (_) {
      return false;
    }
  }

  function getBrowserPermissionState() {
    if (typeof root.Notification === 'undefined') return 'unsupported';
    return String(root.Notification.permission || 'default');
  }

  function updateBrowserPermissionButtons() {
    const state = getBrowserPermissionState();
    const btns = doc.querySelectorAll('[data-browser-notif-btn]');
    btns.forEach(function (btn) {
      if (state === 'unsupported') {
        btn.style.display = 'none';
        return;
      }
      if (state === 'granted') {
        btn.textContent = 'Notifikasi Browser Aktif';
        btn.disabled = true;
        btn.setAttribute('data-state', 'granted');
      } else if (state === 'denied') {
        btn.textContent = 'Notifikasi Browser Diblokir';
        btn.disabled = true;
        btn.setAttribute('data-state', 'denied');
      } else {
        btn.textContent = 'Aktifkan Notif Browser';
        btn.disabled = false;
        btn.setAttribute('data-state', 'default');
      }
    });
  }

  async function requestBrowserPermission() {
    const current = getBrowserPermissionState();
    if (current === 'unsupported') {
      if (typeof root.showDynamicIsland === 'function') {
        root.showDynamicIsland({ type: 'info', title: 'Browser Tidak Mendukung', message: 'Perangkat ini tidak mendukung notifikasi browser.' });
      }
      return 'unsupported';
    }
    if (current === 'granted') {
      updateBrowserPermissionButtons();
      return 'granted';
    }
    if (current === 'denied') {
      updateBrowserPermissionButtons();
      if (typeof root.showDynamicIsland === 'function') {
        root.showDynamicIsland({ type: 'warning', title: 'Izin Notifikasi Diblokir', message: 'Aktifkan izin notifikasi melalui pengaturan situs di browser Anda.' });
      }
      return 'denied';
    }
    try {
      const result = await root.Notification.requestPermission();
      updateBrowserPermissionButtons();
      if (typeof root.showDynamicIsland === 'function') {
        if (result === 'granted') {
          root.showDynamicIsland({ type: 'success', title: 'Notifikasi Browser Aktif', message: 'Anda akan menerima pemberitahuan langsung saat ada pengajuan izin pegawai.' });
        } else {
          root.showDynamicIsland({ type: 'info', title: 'Izin Notifikasi Belum Aktif', message: 'Notifikasi in-app tetap aktif saat aplikasi dibuka.' });
        }
      }
      return result;
    } catch (_) {
      return getBrowserPermissionState();
    }
  }

  function acquireOsNotifLock(key) {
    if (!key) return true;
    try {
      const now = Date.now();
      const raw = parseJsonSafe(root.localStorage.getItem(OS_LOCK_KEY), null);
      if (raw && raw.key === key && (now - Number(raw.ts || 0)) < 15000) {
        return false;
      }
      root.localStorage.setItem(OS_LOCK_KEY, JSON.stringify({ key, ts: now }));
      return true;
    } catch (_) {
      return true;
    }
  }

  function navigateToAdminIzin() {
    const page = (root.location.pathname.split('/').pop() || '').toLowerCase();
    if (page === 'admin.html') {
      if (typeof root.AdminCore !== 'undefined' && typeof root.AdminCore.loadKeterangan === 'function') {
        root.AdminCore.loadKeterangan();
      }
      const target = doc.getElementById('adminKeteranganTableBody');
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (page === 'index.html' || page === '') {
      if (typeof root.switchMainView === 'function') {
        root.switchMainView('admin-izin');
        if (typeof root.loadAdminKeteranganData === 'function') {
          root.loadAdminKeteranganData();
        }
        return;
      }
    }
    const isDesktop = root.innerWidth >= 1024;
    root.location.href = isDesktop ? 'admin.html#izin' : 'index.html#admin';
  }

  function markNotifRead(id) {
    const body = id != null && String(id).trim() !== '' ? { id: String(id).trim() } : {};
    return root.fetch('/api/stitch/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function () {
      return syncUnreadCount(false);
    }).catch(function () {});
  }

  function playAlertTone() {
    try {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(659.25, now);
      osc.frequency.setValueAtTime(880, now + 0.11);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch (_) {}
  }

  function ensureToastStyles() {
    if (doc.getElementById('stitch-admin-notif-styles')) return;
    const style = doc.createElement('style');
    style.id = 'stitch-admin-notif-styles';
    style.textContent = [
      '#stitch-admin-notif-stack{position:fixed;top:16px;right:16px;z-index:10050;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100vw - 24px));pointer-events:none;font-family:"Plus Jakarta Sans",system-ui,-apple-system,sans-serif;}',
      '@media (max-width:640px){#stitch-admin-notif-stack{top:12px;right:12px;left:12px;width:auto;}}',
      '.san-card{pointer-events:auto;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-left:4px solid #2563eb;border-radius:16px;padding:12px 14px;box-shadow:0 14px 36px -10px rgba(15,23,42,0.22),0 4px 12px -4px rgba(15,23,42,0.1);opacity:0;transform:translateY(-10px) scale(0.98);transition:transform 200ms cubic-bezier(0.16,1,0.3,1),opacity 200ms ease;}',
      '.dark .san-card{background:#0f172a;color:#f8fafc;border-color:#334155;border-left-color:#3b82f6;box-shadow:0 16px 40px -10px rgba(0,0,0,0.65);}',
      '.san-card.san-in{opacity:1;transform:translateY(0) scale(1);}',
      '.san-card.san-out{opacity:0;transform:translateY(-8px) scale(0.97);}',
      '.san-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}',
      '.san-title-wrap{display:flex;align-items:center;gap:8px;min-width:0;}',
      '.san-icon{width:28px;height:28px;border-radius:10px;background:#eff6ff;color:#2563eb;display:flex;align-items:center;justify-content:center;flex-shrink:0;}',
      '.dark .san-icon{background:rgba(37,99,235,0.2);color:#60a5fa;}',
      '.san-title{font-size:13px;font-weight:700;line-height:1.3;color:#0f172a;margin:0;}',
      '.dark .san-title{color:#f8fafc;}',
      '.san-body{font-size:12px;line-height:1.45;color:#334155;margin:6px 0 10px 36px;word-break:break-word;}',
      '.dark .san-body{color:#cbd5e1;}',
      '.san-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-left:36px;}',
      '.san-btn{border:none;cursor:pointer;font-family:inherit;font-size:12px;font-weight:700;padding:7px 12px;border-radius:10px;transition:transform 150ms ease,opacity 150ms ease;min-height:34px;}',
      '.san-btn:active{transform:scale(0.97);}',
      '.san-btn-primary{background:#2563eb;color:#ffffff;}',
      '.san-btn-primary:hover{background:#1d4ed8;}',
      '.san-btn-ghost{background:#f1f5f9;color:#334155;}',
      '.dark .san-btn-ghost{background:#1e293b;color:#cbd5e1;}',
      '.san-close{background:transparent;border:none;color:#64748b;cursor:pointer;width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center;flex-shrink:0;}',
      '.san-close:hover{background:#f1f5f9;color:#0f172a;}',
      '.dark .san-close:hover{background:#1e293b;color:#f8fafc;}',
      '@media (prefers-reduced-motion:reduce){.san-card,.san-btn{transition:none!important;}}',
    ].join('');
    (doc.head || doc.documentElement).appendChild(style);
  }

  function ensureToastStack() {
    ensureToastStyles();
    let stack = doc.getElementById('stitch-admin-notif-stack');
    if (!stack && doc.body) {
      stack = doc.createElement('div');
      stack.id = 'stitch-admin-notif-stack';
      stack.setAttribute('aria-live', 'polite');
      stack.setAttribute('role', 'region');
      stack.setAttribute('aria-label', 'Notifikasi Izin Pegawai');
      doc.body.appendChild(stack);
    }
    return stack;
  }

  function showInAppAlert(item) {
    const stack = ensureToastStack();
    if (!stack) return;
    while (stack.children.length >= MAX_TOASTS) {
      stack.removeChild(stack.firstElementChild);
    }

    const { title, message } = formatNotifSummary(item);
    const card = doc.createElement('div');
    card.className = 'san-card';
    card.setAttribute('role', 'status');
    card.innerHTML = `
      <div class="san-head">
        <div class="san-title-wrap">
          <span class="san-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          </span>
          <h4 class="san-title">${escapeHtml(title)}</h4>
        </div>
        <button type="button" class="san-close" data-san-close aria-label="Tutup notifikasi">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <p class="san-body">${escapeHtml(message)}</p>
      <div class="san-actions">
        <button type="button" class="san-btn san-btn-ghost" data-san-close>Tutup</button>
        <button type="button" class="san-btn san-btn-primary" data-san-review>Tinjau Izin</button>
      </div>
    `;

    let dismissTimer = null;
    function dismiss() {
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
      card.classList.remove('san-in');
      card.classList.add('san-out');
      setTimeout(function () {
        if (card.parentNode) card.parentNode.removeChild(card);
      }, 220);
    }

    function armTimer() {
      if (dismissTimer) clearTimeout(dismissTimer);
      dismissTimer = setTimeout(dismiss, TOAST_TTL_MS);
    }

    card.addEventListener('mouseenter', function () {
      if (dismissTimer) { clearTimeout(dismissTimer); dismissTimer = null; }
    });
    card.addEventListener('mouseleave', armTimer);

    card.querySelectorAll('[data-san-close]').forEach(function (btn) {
      btn.addEventListener('click', dismiss);
    });
    const reviewBtn = card.querySelector('[data-san-review]');
    if (reviewBtn) {
      reviewBtn.addEventListener('click', function () {
        dismiss();
        if (item && item.id != null) markNotifRead(item.id);
        navigateToAdminIzin();
      });
    }

    stack.appendChild(card);
    root.requestAnimationFrame(function () {
      card.classList.add('san-in');
    });
    armTimer();
  }

  function showBrowserNotification(item, key) {
    if (getBrowserPermissionState() !== 'granted') return false;
    if (!acquireOsNotifLock(key)) return false;
    try {
      const { title, message } = formatNotifSummary(item);
      const tag = item?.id_ket ? ('izin-' + String(item.id_ket)) : (key || 'izin-pending');
      const notif = new root.Notification(title, {
        body: message,
        icon: '/Lambang_Kabupaten_Sumba_Barat.png',
        tag,
        renotify: true,
      });
      notif.onclick = function () {
        try { root.focus(); } catch (_) {}
        try { notif.close(); } catch (_) {}
        if (item && item.id != null) markNotifRead(item.id);
        navigateToAdminIzin();
      };
      return true;
    } catch (_) {
      return false;
    }
  }

  function updateBellBadges(unreadCount) {
    const count = Math.max(0, Number(unreadCount) || 0);
    const mobileBadge = doc.getElementById('headerNotifBadge');
    if (mobileBadge) {
      mobileBadge.classList.toggle('hidden', count === 0);
    }
    const desktopBell = doc.querySelector('header button[aria-label="Pemberitahuan"]');
    if (desktopBell) {
      const dot = desktopBell.querySelector('span.bg-error, span.bg-rose-500');
      if (dot) dot.style.display = count > 0 ? '' : 'none';
    }
    try {
      root.dispatchEvent(new CustomEvent('stitch:notif-count', { detail: { unreadCount: count } }));
    } catch (_) {}
  }

  function refreshAdminKeteranganIfVisible() {
    try {
      if (typeof root.AdminCore !== 'undefined' && typeof root.AdminCore.loadKeterangan === 'function') {
        if (doc.getElementById('adminKeteranganTableBody')) {
          root.AdminCore.loadKeterangan();
        }
      }
    } catch (_) {}
  }

  function handleIncomingIzin(item) {
    const key = notifKeyFor(item);
    if (key && seen.has(key)) return;
    if (key) seen.mark(key);

    showInAppAlert(item);
    playAlertTone();
    showBrowserNotification(item, key);
    refreshAdminKeteranganIfVisible();

    try {
      root.dispatchEvent(new CustomEvent('stitch:admin-notif', { detail: item }));
    } catch (_) {}
    syncUnreadCount(false);
  }

  async function syncUnreadCount(alertOnNewIzin) {
    if (!getToken()) return;
    try {
      const res = await root.fetch('/api/stitch/notifications');
      if (res.status === 401 || res.status === 403) {
        authBlocked = true;
        stopStream();
        return;
      }
      if (!res.ok) return;
      const json = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      const unread = typeof json?.unread_count === 'number'
        ? json.unread_count
        : rows.filter(function (r) { return r.is_read === false || r.is_read === null; }).length;
      updateBellBadges(unread);

      if (isCurrentUserAdmin()) {
        const pendingIzinRows = rows.filter(function (r) {
          return r && r.type === 'izin_pending' && (r.is_read === false || r.is_read === null);
        });
        if (!initialSyncDone) {
          // Tandai item lama yang sudah ada saat muat halaman agar tidak spam toast berulang,
          // namun badge lonceng tetap menyala sesuai unread_count.
          pendingIzinRows.forEach(function (r) {
            const k = notifKeyFor(r);
            if (k) seen.mark(k);
          });
          initialSyncDone = true;
        } else if (alertOnNewIzin) {
          pendingIzinRows.slice().reverse().forEach(function (r) {
            const k = notifKeyFor(r);
            if (k && !seen.has(k)) {
              handleIncomingIzin(r);
            }
          });
        }
      }
    } catch (_) {}
  }

  function startFallbackPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (sseConnected || authBlocked || doc.visibilityState === 'hidden') return;
      if (!getToken() || !isCurrentUserAdmin()) return;
      syncUnreadCount(true);
    }, POLL_FALLBACK_MS);
  }

  function stopFallbackPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function stopStream() {
    sseConnected = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (es) {
      try { es.close(); } catch (_) {}
      es = null;
    }
    stopFallbackPoll();
  }

  function connectStream() {
    if (authBlocked) return;
    const token = getToken();
    if (!token || !isCurrentUserAdmin()) {
      stopStream();
      return;
    }
    if (es) return;
    if (typeof root.EventSource !== 'function') {
      startFallbackPoll();
      return;
    }

    const url = '/api/stitch/notifications/stream?token=' + encodeURIComponent(token);
    try {
      es = new root.EventSource(url);
    } catch (_) {
      startFallbackPoll();
      return;
    }

    es.onopen = function () {
      sseConnected = true;
      stopFallbackPoll();
    };

    es.addEventListener('izin_pending', function (ev) {
      const payload = parseJsonSafe(ev && ev.data, null);
      if (payload) handleIncomingIzin(payload);
    });

    es.addEventListener('izin_resolved', function () {
      refreshAdminKeteranganIfVisible();
      syncUnreadCount(false);
    });

    es.onerror = function () {
      sseConnected = false;
      if (es && es.readyState === 2) {
        try { es.close(); } catch (_) {}
        es = null;
        if (!authBlocked && getToken() && isCurrentUserAdmin()) {
          startFallbackPoll();
          if (!reconnectTimer) {
            reconnectTimer = setTimeout(function () {
              reconnectTimer = null;
              connectStream();
            }, 8000);
          }
        }
      } else {
        startFallbackPoll();
      }
    };
  }

  function init() {
    if (started) return;
    started = true;

    const boot = function () {
      updateBrowserPermissionButtons();
      if (!getToken()) return;
      syncUnreadCount(false);
      if (isCurrentUserAdmin()) {
        connectStream();
      }
    };

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }

    // Setelah login pada index.html (SPA), role/token baru terisi di localStorage
    let recheckCount = 0;
    const loginWatch = setInterval(function () {
      recheckCount += 1;
      if (getToken() && isCurrentUserAdmin() && !es && !authBlocked) {
        syncUnreadCount(false);
        connectStream();
      }
      if (es || recheckCount >= 10) clearInterval(loginWatch);
    }, 1500);

    doc.addEventListener('visibilitychange', function () {
      if (doc.visibilityState === 'visible' && getToken()) {
        syncUnreadCount(true);
        if (isCurrentUserAdmin() && !es && !authBlocked) {
          connectStream();
        }
      }
    });

    root.addEventListener('stitch:data-changed', function () {
      if (getToken() && isCurrentUserAdmin() && !es && !authBlocked) {
        authBlocked = false;
        syncUnreadCount(false);
        connectStream();
      }
    });

    root.addEventListener('beforeunload', stopStream);
  }

  root.StitchAdminNotif = {
    __initialized: true,
    isAdmin: isCurrentUserAdmin,
    getBrowserPermissionState,
    requestBrowserPermission,
    updateBrowserPermissionButtons,
    navigateToAdminIzin,
    markNotifRead,
    syncUnreadCount,
    connect: connectStream,
    disconnect: stopStream,
    _helpers: pureHelpers,
  };

  init();
})(typeof window !== 'undefined' ? window : globalThis);
