import { afterEach, describe, expect, it, vi } from 'vitest';

describe('offline service worker registration (DES-13)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('does not register the service worker inside the native Android app', async () => {
    const register = vi.fn(() => Promise.resolve({}));
    const addEventListener = vi.fn((_ev: string, cb: () => void) => cb());
    vi.stubGlobal('navigator', { serviceWorker: { register }, onLine: true });
    vi.stubGlobal('window', {
      Capacitor: { isNativePlatform: () => true },
      addEventListener,
    });
    const origProd = import.meta.env.PROD;
    (import.meta.env as { PROD: boolean }).PROD = true;
    try {
      const { registerServiceWorker } = await import('../../src/offline');
      registerServiceWorker();
      expect(register).not.toHaveBeenCalled();
    } finally {
      (import.meta.env as { PROD: boolean }).PROD = origProd;
    }
  });

  it('registers the service worker in the browser on production builds', async () => {
    const register = vi.fn(() => Promise.resolve({}));
    const addEventListener = vi.fn((ev: string, cb: () => void) => {
      if (ev === 'load') cb();
    });
    vi.stubGlobal('navigator', { serviceWorker: { register }, onLine: true });
    vi.stubGlobal('window', {
      Capacitor: { isNativePlatform: () => false },
      addEventListener,
    });
    const origProd = import.meta.env.PROD;
    (import.meta.env as { PROD: boolean }).PROD = true;
    try {
      const { registerServiceWorker } = await import('../../src/offline');
      registerServiceWorker();
      expect(register).toHaveBeenCalledWith('./sw.js');
    } finally {
      (import.meta.env as { PROD: boolean }).PROD = origProd;
    }
  });
});
