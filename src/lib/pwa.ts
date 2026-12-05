import { useEffect, useState } from 'react';
import { embedded } from './files';

/*
 * App-wide offline + install state. The service worker is registered in main.tsx;
 * this module tracks when it has finished saving everything, and captures the
 * browser's install prompt so we can show our own "Install app" button.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type State = { offlineReady: boolean; canInstall: boolean; installed: boolean; ios: boolean };

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

const ua = navigator.userAgent;
const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);

// Inside a preview frame the browser allows neither installing nor a service worker.
let state: State = { offlineReady: false, canInstall: false, installed: isStandalone() || embedded, ios };
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<(s: State) => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
};

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || embedded) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Offline mode unavailable:', e));
  });
  // `ready` resolves once a worker is active, which only happens after its
  // install step has finished saving every file.
  navigator.serviceWorker.ready.then(() => set({ offlineReady: true }));
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // keep the event so our own button can trigger it
  deferred = e as InstallPromptEvent;
  set({ canInstall: true });
});

window.addEventListener('appinstalled', () => {
  deferred = null;
  set({ canInstall: false, installed: true });
});

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  set({ canInstall: false });
  return outcome === 'accepted';
}

export function usePwa() {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.add(setS);
    setS(state);
    return () => void listeners.delete(setS);
  }, []);
  return s;
}
