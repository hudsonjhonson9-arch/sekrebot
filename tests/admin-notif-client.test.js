import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadClientHelpers() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'stitch-admin-notif.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox, { filename: 'js/stitch-admin-notif.js' });
  return sandbox.StitchAdminNotif._helpers;
}

test('js/stitch-admin-notif.js: isAdminFromContext mengenali role, is_admin, dan permissions', () => {
  const { isAdminFromContext } = loadClientHelpers();
  assert.equal(isAdminFromContext({ role: 'ADMIN' }), true);
  assert.equal(isAdminFromContext({ role: 'SUPER ADMIN' }), true);
  assert.equal(isAdminFromContext({ role: 'KEPALA' }), true);
  assert.equal(isAdminFromContext({ role: 'USER', is_admin: true }), true);
  assert.equal(isAdminFromContext({ role: 'CUSTOM', permissions: ['keterangan.approve'] }), true);
  assert.equal(isAdminFromContext({ role: 'USER', permissions: ['presensi.self'] }), false);
  assert.equal(isAdminFromContext({ role: 'BENDAHARA BARANG' }), false);
});

test('js/stitch-admin-notif.js: escapeHtml dan formatNotifSummary aman terhadap XSS', () => {
  const { escapeHtml, formatNotifSummary } = loadClientHelpers();
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  const s = formatNotifSummary({ nama: 'Andi', tgl_range: '2026-12-04' });
  assert.equal(s.title, 'Pengajuan Izin Baru');
  assert.match(s.message, /Andi mengajukan izin \(2026-12-04\)/);
});

test('js/stitch-admin-notif.js: createSeenTracker melakukan deduplikasi dan menyimpan ke storage', () => {
  const { createSeenTracker } = loadClientHelpers();
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
  };
  const t1 = createSeenTracker(storage);
  assert.equal(t1.has('id:10'), false);
  t1.mark('id:10');
  assert.equal(t1.has('id:10'), true);

  // Tab lain membaca storage yang sama
  const t2 = createSeenTracker(storage);
  assert.equal(t2.has('id:10'), true);
});

test('js/stitch-auth.js memuat js/stitch-admin-notif.js dan tidak ada emoji di file baru', () => {
  const authSrc = fs.readFileSync(path.join(ROOT, 'js', 'stitch-auth.js'), 'utf8');
  assert.match(authSrc, /js\/stitch-admin-notif\.js/);

  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const rel of ['server/admin-notifications.js', 'js/stitch-admin-notif.js']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(content), false, `${rel} tidak boleh mengandung emoji`);
  }
});
