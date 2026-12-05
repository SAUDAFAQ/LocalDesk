import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { GROUPS, TOOLS } from '../tools/registry';
import { promptInstall, usePwa } from '../lib/pwa';
import { embedded } from '../lib/files';
import Palette from './Palette';
import { useTheme } from '../lib/theme';

const TOAST_KEY = 'hk-offline-toast-shown';

export function Logo() {
  return (
    <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="currentColor" />
      <path d="M20 11h16l10 10v29a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3z" fill="none" stroke="var(--paper)" strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M36 11v10h10" fill="none" stroke="var(--paper)" strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M23.5 30h13M23.5 37h9" stroke="var(--paper)" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="45" cy="47" r="10.5" fill="var(--ember)" stroke="currentColor" strokeWidth="3" />
      <path d="M40.3 47.2l3.2 3.2 6-6.4" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const { choice, theme, setTheme } = useTheme();
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  // Ctrl/⌘+K (or "/" outside text fields) opens tool search.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setPalette((v) => !v); }
      else if (e.key === '/' && !typing) { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const [online, setOnline] = useState(navigator.onLine);
  const loc = useLocation();
  const pwa = usePwa();
  const [toast, setToast] = useState<string | null>(null);
  const [iosHint, setIosHint] = useState(false);

  // Tell the visitor once, the first time everything has been saved for offline use.
  useEffect(() => {
    if (!pwa.offlineReady) return;
    let shown = false;
    try { shown = localStorage.getItem(TOAST_KEY) === '1'; localStorage.setItem(TOAST_KEY, '1'); } catch { /* storage blocked */ }
    if (shown) return;
    setToast('Ready to use offline. Every tool is saved on this device.');
  }, [pwa.offlineReady]);

  // Other parts of the app can show a message with notify() from lib/files.
  useEffect(() => {
    const on = (e: Event) => setToast((e as CustomEvent<string>).detail);
    window.addEventListener('hk-toast', on);
    return () => window.removeEventListener('hk-toast', on);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const showInstall = !pwa.installed && (pwa.canInstall || pwa.ios);

  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          <Logo />
          <span>Localdesk</span>
        </Link>
        <button className="search-btn" onClick={() => setPalette(true)} aria-label="Search tools">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <span>Search tools</span>
          <kbd>{isMac ? '⌘' : 'Ctrl'} K</kbd>
        </button>
        <span
          className={`netpill ${online ? '' : 'off'}`}
          title={embedded ? 'Preview mode: offline saving runs on the deployed site' : pwa.offlineReady ? 'Every tool is saved on this device and works without internet' : 'Saving tools for offline use…'}
        >
          <i /> {embedded ? 'Preview · files stay local' : !online ? 'Offline · still working' : pwa.offlineReady ? 'Offline-ready · files stay local' : 'Online · files stay local'}
        </span>
        <button
          className="theme-btn"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z" /></svg>
          )}
        </button>
        {showInstall && (
          <button
            className="install-btn"
            onClick={() => (pwa.canInstall ? promptInstall() : setIosHint((v) => !v))}
          >
            Install app
          </button>
        )}
        <button className="menu-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Close' : 'All tools'}
        </button>
      </header>

      <div className={`drawer ${open ? 'open' : ''}`}>
        {GROUPS.map((g) => (
          <div key={g} className="drawer-group">
            <h4>{g}</h4>
            {TOOLS.filter((t) => t.group === g).map((t) => (
              <NavLink key={t.slug} to={`/${t.slug}`} className={({ isActive }) => (isActive ? 'active' : '')}>
                {t.name}
                {!t.live && <em>soon</em>}
              </NavLink>
            ))}
          </div>
        ))}
      </div>

      {iosHint && (
        <div className="ios-hint" role="dialog">
          <strong>Install on iPhone or iPad</strong>
          <span>In Safari, tap the Share button <b>⬆︎</b>, then <b>Add to Home Screen</b>.</span>
          <button className="btn ghost small" onClick={() => setIosHint(false)}>Got it</button>
        </div>
      )}

      <main className="main">{children}</main>

      <div className={`toast ${toast ? 'show' : ''}`} role="status" aria-live="polite">
        <span className="tick">✓</span> {toast}
      </div>

      <Palette open={palette} onClose={() => setPalette(false)} />

      <footer className="footer2">
        <div className="foot-brand">
          <Link to="/" className="brand"><Logo /><span>Localdesk</span></Link>
          <p>File tools that never leave your desk. Free, private and offline-ready: your files are processed on your device and never uploaded.</p>
          <Link to="/privacy" className="textlink">How privacy works →</Link>
        </div>
        {GROUPS.filter((g) => TOOLS.some((t) => t.group === g && t.live)).map((g) => (
          <div key={g} className="foot-col">
            <h4>{g}</h4>
            {TOOLS.filter((t) => t.group === g && t.live).map((t) => <Link key={t.slug} to={`/${t.slug}`}>{t.name}</Link>)}
          </div>
        ))}
        <div className="foot-base">
          <span>No accounts · No tracking · No watermarks</span>
          <span className="theme-pick" role="radiogroup" aria-label="Theme">
            {(['system', 'light', 'dark'] as const).map((c) => (
              <button key={c} role="radio" aria-checked={choice === c} className={choice === c ? 'on' : ''} onClick={() => setTheme(c)}>
                {c === 'system' ? 'System' : c === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </span>
          <span>Works in Chrome, Edge, Firefox and Safari</span>
        </div>
      </footer>
    </div>
  );
}
