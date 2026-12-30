import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import {
  buildIzinAdminNotifContent,
  createAdminNotificationHub,
  isIzinAdminUser,
} from './admin-notifications.js';
import { bearerToken } from './auth.js';
import { createStitchApiRouter } from './stitch-api.js';
import { createAttendanceDataRouter } from './attendance-data.js';

const USER = { id: '9', nip: '199001011990011001', role: 'USER', instansi_id: 'bapperida', is_admin: false };
const ADMIN = { id: '1', nip: '198001011980011001', role: 'ADMIN', instansi_id: 'bapperida', is_admin: true };

function createMockSseRes() {
  const chunks = [];
  const headers = {};
  return {
    statusCode: 0,
    ended: false,
    headers,
    chunks,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    flushHeaders() {},
    write(chunk) { chunks.push(String(chunk)); return true; },
    end() { this.ended = true; },
  };
}

function createMockReq(user) {
  const listeners = {};
  return {
    user,
    on(ev, fn) { listeners[ev] = fn; },
    emitClose() { if (listeners.close) listeners.close(); },
  };
}

test('isIzinAdminUser: mengenali role admin, is_admin, dan permission keterangan.approve', () => {
  assert.equal(isIzinAdminUser({ role: 'ADMIN', is_admin: false }), true);
  assert.equal(isIzinAdminUser({ role: 'SUPER ADMIN', is_admin: false }), true);
  assert.equal(isIzinAdminUser({ role: 'KEPALA', is_admin: false }), true);
  assert.equal(isIzinAdminUser({ role: 'USER', is_admin: true }), true);
  assert.equal(isIzinAdminUser({ role: 'STAFF_KHUSUS', role_permissions: ['keterangan.approve'] }), true);
  assert.equal(isIzinAdminUser({ role: 'STAFF_KHUSUS', role_permissions: JSON.stringify(['admin.izin']) }), true);
  assert.equal(isIzinAdminUser({ role: 'USER', is_admin: false, role_permissions: ['presensi.self'] }), false);
  assert.equal(isIzinAdminUser({ role: 'BENDAHARA BARANG', is_admin: false }), false);
});

test('buildIzinAdminNotifContent: memformat judul & pesan tanpa emoji dan memangkas alasan panjang', () => {
  const longKet = 'A'.repeat(300);
  const { title, message } = buildIzinAdminNotifContent({
    nama: 'Budi Santoso',
    nip: '199001011990011001',
    tglRange: '2026-12-04',
    durasi: 2,
    ket: longKet,
  });
  assert.equal(title, 'Pengajuan Izin Baru - Budi Santoso');
  assert.match(message, /Budi Santoso \(NIP 199001011990011001\) mengajukan IZIN \(2026-12-04, 2 hari\):/);
  assert.ok(message.endsWith('...'));
});

test('notifyIzinPending: simpan ke tabel notifications hanya untuk admin aktif & kirim SSE terisolasi per instansi', async () => {
  const inserted = [];
  const query = async (sql, params) => {
    if (/FROM user_list/i.test(sql)) {
      return {
        rows: [
          { id: '1', nip: '198001011980011001', role: 'ADMIN', is_admin: true, instansi_id: 'bapperida', role_permissions: [] },
          { id: '2', nip: '197501011975011001', role: 'KEPALA', is_admin: false, instansi_id: 'bapperida', role_permissions: [] },
          { id: '3', nip: '197001011970011001', role: 'SUPERADMIN', is_admin: true, instansi_id: 'all', role_permissions: ['*'] },
          { id: '4', nip: '199001011990011001', role: 'USER', is_admin: false, instansi_id: 'bapperida', role_permissions: [] },
        ],
      };
    }
    if (/INSERT INTO notifications/i.test(sql)) {
      inserted.push(params);
      return { rows: [{ id: 100 + inserted.length, created_at: '2026-12-03T05:00:00Z' }] };
    }
    return { rows: [] };
  };

  const hub = createAdminNotificationHub({ query, heartbeatMs: 0 });
  const reqBap = createMockReq({ id: '1', nip: '198001011980011001', role: 'ADMIN', instansi_id: 'bapperida' });
  const resBap = createMockSseRes();
  hub.subscribe(reqBap, resBap);

  const reqSuper = createMockReq({ id: '3', nip: '197001011970011001', role: 'SUPERADMIN', instansi_id: 'dpmptsp' });
  const resSuper = createMockSseRes();
  hub.subscribe(reqSuper, resSuper);

  const reqOther = createMockReq({ id: '8', nip: '198801011988011001', role: 'ADMIN', instansi_id: 'dpmptsp' });
  const resOther = createMockSseRes();
  hub.subscribe(reqOther, resOther);

  const out = await hub.notifyIzinPending({
    idKet: 'IZN20261204_1',
    nama: 'Budi',
    nip: '199001011990011001',
    ket: 'Keperluan keluarga',
    tglRange: '2026-12-04',
    durasi: 1,
    instansi_id: 'bapperida',
  });

  assert.deepEqual(out.recipients, ['198001011980011001', '197501011975011001', '197001011970011001']);
  assert.equal(inserted.length, 3, 'USER biasa tidak boleh masuk daftar penerima admin');
  assert.equal(out.delivered, 2, 'Hanya admin bapperida dan SUPERADMIN yang menerima SSE');
  assert.ok(resBap.chunks.some((c) => c.includes('event: izin_pending') && c.includes('Keperluan keluarga')));
  assert.ok(resSuper.chunks.some((c) => c.includes('event: izin_pending')));
  assert.equal(resOther.chunks.filter((c) => c.includes('event: izin_pending')).length, 0);

  reqBap.emitClose();
  assert.equal(hub.clientCount, 2);
  hub.closeAll();
  assert.equal(hub.clientCount, 0);
});

test('notifyIzinPending: tetap kirim SSE walau INSERT notifications gagal (fail-soft)', async () => {
  const query = async (sql) => {
    if (/FROM user_list/i.test(sql)) {
      return { rows: [{ id: '1', nip: '198001011980011001', role: 'ADMIN', is_admin: true, instansi_id: 'bapperida' }] };
    }
    if (/INSERT INTO notifications/i.test(sql)) {
      throw new Error('table notifications unavailable');
    }
    return { rows: [] };
  };

  const hub = createAdminNotificationHub({ query, heartbeatMs: 0 });
  const reqAdm = createMockReq(ADMIN);
  const resAdm = createMockSseRes();
  hub.subscribe(reqAdm, resAdm);

  const out = await hub.notifyIzinPending({
    idKet: 'IZN_FAILSOFT',
    nama: 'Sari',
    nip: '199101011991011001',
    ket: 'Urusan mendesak',
    tglRange: '2026-12-05',
    durasi: 1,
    instansi_id: 'bapperida',
  });

  assert.equal(out.delivered, 1);
  assert.ok(resAdm.chunks.some((c) => c.includes('event: izin_pending') && c.includes('Sari')));
  hub.closeAll();
});

test('notifyIzinPending: KABID hanya menerima notifikasi & SSE untuk pegawai di bidangnya sendiri', async () => {
  const inserted = [];
  const query = async (sql, params) => {
    if (/FROM user_list/i.test(sql)) {
      return {
        rows: [
          { id: '1', nip: '19800101', role: 'ADMIN', is_admin: true, instansi_id: 'bapperida', bidang: 'Sekretariat' },
          { id: '2', nip: '19810101', role: 'KABID', is_admin: true, instansi_id: 'bapperida', bidang: 'Bidang PPE' },
          { id: '3', nip: '19820101', role: 'KABID', is_admin: true, instansi_id: 'bapperida', bidang: 'Bidang Ekonomi' },
        ],
      };
    }
    if (/INSERT INTO notifications/i.test(sql)) {
      inserted.push(params[0]);
      return { rows: [{ id: inserted.length, created_at: '2026-12-30T01:00:00Z' }] };
    }
    return { rows: [] };
  };

  const hub = createAdminNotificationHub({ query, heartbeatMs: 0 });
  const reqAdm = createMockReq({ id: '1', nip: '19800101', role: 'ADMIN', instansi_id: 'bapperida', bidang: 'Sekretariat' });
  const resAdm = createMockSseRes();
  hub.subscribe(reqAdm, resAdm);

  const reqKabidPpe = createMockReq({ id: '2', nip: '19810101', role: 'KABID', is_admin: true, instansi_id: 'bapperida', bidang: 'Bidang PPE' });
  const resKabidPpe = createMockSseRes();
  hub.subscribe(reqKabidPpe, resKabidPpe);

  const reqKabidEko = createMockReq({ id: '3', nip: '19820101', role: 'KABID', is_admin: true, instansi_id: 'bapperida', bidang: 'Bidang Ekonomi' });
  const resKabidEko = createMockSseRes();
  hub.subscribe(reqKabidEko, resKabidEko);

  const out = await hub.notifyIzinPending({
    idKet: 'IZN_PPE_1',
    nama: 'Staf PPE',
    nip: '19950101',
    bidang: 'Bidang PPE',
    ket: 'Izin keluarga',
    tglRange: '2026-12-30',
    durasi: 1,
    instansi_id: 'bapperida',
  });

  assert.deepEqual(out.recipients, ['19800101', '19810101'], 'KABID Ekonomi tidak boleh menerima notifikasi izin Bidang PPE');
  assert.deepEqual(inserted, ['19800101', '19810101']);
  assert.equal(out.delivered, 2);
  assert.ok(resAdm.chunks.some((c) => c.includes('IZN_PPE_1')));
  assert.ok(resKabidPpe.chunks.some((c) => c.includes('IZN_PPE_1')));
  assert.equal(resKabidEko.chunks.filter((c) => c.includes('IZN_PPE_1')).length, 0);
  hub.closeAll();
});

test('bearerToken menerima ?token= untuk GET /notifications/stream dan menolak POST/token tidak valid', () => {
  const validSession = 'a'.repeat(192);
  assert.equal(
    bearerToken({ method: 'GET', path: '/notifications/stream', headers: {}, query: { token: validSession } }),
    validSession,
  );
  assert.equal(
    bearerToken({ method: 'POST', path: '/notifications/stream', headers: {}, query: { token: validSession } }),
    null,
  );
  assert.equal(
    bearerToken({ method: 'GET', path: '/notifications/stream', headers: {}, query: { token: 'pendek' } }),
    null,
  );
});

test('POST /api/stitch/keterangan: IZIN memicu notifikasi langsung admin, SAKIT tidak', async () => {
  const pendingCalls = [];
  const fakeHub = {
    notifyIzinPending: async (arg) => { pendingCalls.push(arg); },
    notifyIzinResolved: () => {},
    subscribe: (_req, res) => { res.status(200).end(); },
  };
  const query = async (sql) => {
    if (/FROM user_list/i.test(sql)) {
      return { rows: [{ id: '9', username: 'Budi', NIP: USER.nip, Jabatan: 'Staf', instansi_id: 'bapperida' }] };
    }
    if (/INSERT INTO ket_temp/i.test(sql)) {
      return { rows: [{ ID_Ket: 'IZN1', Status: 'PENDING' }] };
    }
    return { rows: [] };
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USER; next(); });
  app.use('/api/stitch', createStitchApiRouter({ query, adminNotifications: fakeHub }));

  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = server.address().port;
    const rIzin = await fetch(`http://127.0.0.1:${port}/api/stitch/keterangan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nip: USER.nip,
        jenis: 'IZIN',
        tgl_mulai: '2026-12-04',
        tgl_selesai: '2026-12-05',
        keterangan: 'Izin acara keluarga',
      }),
    });
    assert.equal(rIzin.status, 200);
    assert.equal(pendingCalls.length, 1);
    assert.equal(pendingCalls[0].nama, 'Budi');
    assert.equal(pendingCalls[0].durasi, 2);

    const rSakit = await fetch(`http://127.0.0.1:${port}/api/stitch/keterangan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nip: USER.nip,
        jenis: 'SAKIT',
        tgl_mulai: '2026-12-06',
        tgl_selesai: '2026-12-06',
        keterangan: 'Demam',
      }),
    });
    assert.equal(rSakit.status, 200);
    assert.equal(pendingCalls.length, 1, 'SAKIT auto-disetujui tidak boleh memicu notif izin_pending');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('POST /api/keterangan (attendance-data): IZIN memicu notifyIzinPending', async () => {
  const pendingCalls = [];
  const fakeHub = {
    notifyIzinPending: async (arg) => { pendingCalls.push(arg); },
    notifyIzinResolved: () => {},
  };
  const query = async (sql) => {
    if (/FROM user_list/i.test(sql)) {
      return { rows: [{ id: '9', username: 'Budi', nip: USER.nip, jabatan: 'Staf', status: 'AKTIF', instansi_id: 'bapperida' }] };
    }
    if (/INSERT INTO ket_temp/i.test(sql)) {
      return { rows: [{ ID_Ket: 'IZN20261204_1', Status: 'PENDING' }] };
    }
    return { rows: [] };
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = ADMIN; next(); });
  app.use('/api', createAttendanceDataRouter({ query, adminNotifications: fakeHub }));

  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = server.address().port;
    const r = await fetch(`http://127.0.0.1:${port}/api/keterangan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'admin_panel',
        user_id: '9',
        jenis: 'IZIN',
        tgl_mulai: '2026-12-04',
        tgl_selesai: '2026-12-04',
        keterangan: 'Keperluan pribadi',
      }),
    });
    assert.equal(r.status, 200);
    assert.equal(pendingCalls.length, 1);
    assert.equal(pendingCalls[0].nama, 'Budi');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('GET /notifications, POST /notifications/read, dan GET /notifications/stream', async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM notifications/i.test(sql)) {
      return {
        rows: [
          { id: 10, user_id: ADMIN.nip, title: 'Pengajuan Izin Baru - Budi', message: 'Izin', type: 'izin_pending', is_read: false, created_at: '2026-12-03T05:00:00Z' },
          { id: 9, user_id: ADMIN.nip, title: 'Lama', message: 'Sudah dibaca', type: 'info', is_read: true, created_at: '2026-12-02T05:00:00Z' },
        ],
      };
    }
    if (/UPDATE notifications/i.test(sql)) {
      return { rowCount: 1, rows: [] };
    }
    return { rows: [] };
  };

  let activeUser = USER;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = activeUser; next(); });
  app.use('/api/stitch', createStitchApiRouter({ query }));

  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = server.address().port;

    // Non-admin ditolak 403 di stream SSE
    const rStreamUser = await fetch(`http://127.0.0.1:${port}/api/stitch/notifications/stream`);
    assert.equal(rStreamUser.status, 403);

    // Admin baca notifications + unread_count
    activeUser = ADMIN;
    const rList = await fetch(`http://127.0.0.1:${port}/api/stitch/notifications`);
    assert.equal(rList.status, 200);
    const listJson = await rList.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.unread_count, 1);
    assert.equal(listJson.data.length, 2);

    // Tandai 1 notifikasi dibaca
    const rReadOne = await fetch(`http://127.0.0.1:${port}/api/stitch/notifications/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 10 }),
    });
    assert.equal(rReadOne.status, 200);
    const readOneJson = await rReadOne.json();
    assert.equal(readOneJson.updated, 1);
    assert.ok(calls.some((c) => /UPDATE notifications SET is_read = true/i.test(c.sql) && c.params[0] === '10'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});
