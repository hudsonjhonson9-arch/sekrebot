/* Registrasi PWA (Service Worker + Install Prompt) untuk seluruh halaman portal Stitch. */
(function (w) {
  'use strict';
  if (w.StitchPWA) return;

  let deferredPrompt = null;

  function isSecurePwaOrigin() {
    try {
      const proto = w.location.protocol;
      const host = w.location.hostname;
      return proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
    } catch (_) {
      return false;
    }
  }

  function isStandalone() {
    try {
      return w.matchMedia('(display-mode: standalone)').matches || w.navigator.standalone === true;
    } catch (_) {
      return false;
    }
  }

  w.addEventListener('beforeinstallprompt', (ev) => {
    deferredPrompt = ev;
    w.dispatchEvent(new CustomEvent('stitch:pwa-installable'));
  });

  w.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    w.dispatchEvent(new CustomEvent('stitch:pwa-installed'));
  });

  if ('serviceWorker' in w.navigator && isSecurePwaOrigin()) {
    const registerSw = () => {
      w.navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    };
    if (document.readyState === 'complete') registerSw();
    else w.addEventListener('load', registerSw, { once: true });
  }

  w.StitchPWA = {
    isStandalone,
    canInstall: () => Boolean(deferredPrompt),
    async promptInstall() {
      if (!deferredPrompt) return { outcome: 'unavailable' };
      const p = deferredPrompt;
      deferredPrompt = null;
      p.prompt();
      try {
        return await p.userChoice;
      } catch (_) {
        return { outcome: 'dismissed' };
      }
    },
  };
})(window);
