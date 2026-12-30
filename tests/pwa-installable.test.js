import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PAGES = [
  'index.html',
  'desktop.html',
  'login.html',
  'admin.html',
  'arsip.html',
  'aset-kir.html',
  'cetak-tpp.html',
  'e-slip.html',
  'kiosk.html',
  'profil.html',
  'rekap.html',
];

describe('PWA installability (manifest, icons, service worker, nginx, HTML)', () => {
  it('public/manifest.webmanifest valid dan memenuhi syarat install Chrome/Android', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'public', 'manifest.webmanifest'), 'utf8');
    const m = JSON.parse(raw);
    assert.ok(m.name && m.short_name, 'name dan short_name wajib');
    assert.equal(m.start_url, '/');
    assert.equal(m.display, 'standalone');
    assert.ok(Array.isArray(m.icons) && m.icons.length >= 2, 'wajib minimal ikon 192 dan 512');
    const sizes = new Set(m.icons.map((i) => i.sizes));
    assert.ok(sizes.has('192x192'), 'wajib ikon 192x192');
    assert.ok(sizes.has('512x512'), 'wajib ikon 512x512');
    for (const ic of m.icons) {
      const rel = String(ic.src || '').replace(/^\/+/, '');
      const fp = path.join(ROOT, rel);
      assert.ok(fs.existsSync(fp), `ikon ${ic.src} harus ada di repo`);
      const buf = fs.readFileSync(fp);
      // PNG magic bytes: 89 50 4E 47
      assert.equal(buf[0], 0x89);
      assert.equal(buf[1], 0x50);
      assert.equal(buf[2], 0x4E);
      assert.equal(buf[3], 0x47);
    }
  });

  it('public/sw.js menangani install/activate/fetch dan melewati /api/ serta /uploads/', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
    assert.match(sw, /addEventListener\('install'/);
    assert.match(sw, /addEventListener\('activate'/);
    assert.match(sw, /addEventListener\('fetch'/);
    assert.match(sw, /\/api\//);
    assert.match(sw, /\/uploads\//);
  });

  it('nginx.conf melayani /manifest.webmanifest dan /sw.js dengan no-cache', () => {
    const nginx = fs.readFileSync(path.join(ROOT, 'nginx.conf'), 'utf8');
    assert.match(nginx, /location\s*=\s*\/manifest\.webmanifest\s*\{[\s\S]*?application\/manifest\+json/);
    assert.match(nginx, /location\s*=\s*\/sw\.js\s*\{[\s\S]*?no-cache/);
  });

  it('seluruh halaman HTML utama menautkan manifest, theme-color, apple-touch-icon, dan stitch-pwa.js', () => {
    for (const page of HTML_PAGES) {
      const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
      assert.ok(html.includes('/manifest.webmanifest'), `${page} harus menautkan /manifest.webmanifest`);
      assert.ok(html.includes('name="theme-color"'), `${page} harus memiliki meta theme-color`);
      assert.ok(html.includes('rel="apple-touch-icon"'), `${page} harus memiliki apple-touch-icon`);
      assert.ok(html.includes('js/stitch-pwa.js'), `${page} harus memuat js/stitch-pwa.js`);
    }
  });
});
