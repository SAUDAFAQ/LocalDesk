import { useEffect, useState } from 'react';

/*
 * Light/dark theme. The choice is saved on this device ('light' | 'dark'); with no saved choice
 * the theme follows the system setting (or the Claude preview's own theme when shown there).
 * index.html applies the theme before first paint; this module keeps it in sync afterwards.
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
type Theme = 'light' | 'dark';

const KEY = 'hk-theme';
const root = document.documentElement;
const media = matchMedia('(prefers-color-scheme: dark)');

function saved(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function systemTheme(): Theme {
  const v = root.getAttribute('data-theme'); // set by the Claude preview viewer, if any
  if (v === 'light' || v === 'dark') return v;
  return media.matches ? 'dark' : 'light';
}

const effective = (c: ThemeChoice): Theme => (c === 'system' ? systemTheme() : c);

function apply(t: Theme, animate = false) {
  if (animate) {
    root.classList.add('theme-anim');
    setTimeout(() => root.classList.remove('theme-anim'), 300);
  }
  root.setAttribute('data-hk-theme', t);
  root.style.colorScheme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#181412' : '#f4efe6');
}

let choice: ThemeChoice = saved();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function setTheme(c: ThemeChoice) {
  choice = c;
  try {
    if (c === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, c);
  } catch { /* storage blocked: still applies for this visit */ }
  apply(effective(c), true);
  notify();
}

// Follow the system (or the viewer) while no explicit choice is saved.
const resync = () => { if (choice === 'system') { apply(systemTheme()); notify(); } };
media.addEventListener('change', resync);
new MutationObserver(resync).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
apply(effective(choice));

export function useTheme() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return { choice, theme: effective(choice), setTheme };
}
