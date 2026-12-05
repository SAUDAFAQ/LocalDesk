import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchTools } from '../tools/registry';

/** Ctrl/⌘+K tool search. */
export default function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nav = useNavigate();
  const results = searchTools(q);

  useEffect(() => {
    if (open) {
      setQ('');
      setI(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => setI(0), [q]);

  // Esc closes the search wherever focus is (even before the input has focus).
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  if (!open) return null;

  const go = (slug: string) => {
    onClose();
    nav(`/${slug}`);
  };

  return (
    <div className="palette-veil" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search tools" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <input
            ref={input}
            value={q}
            placeholder="Search tools: merge, word, encrypt, qr…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, results.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
              else if (e.key === 'Enter' && results[i]) { e.preventDefault(); go(results[i].slug); }
            }}
            aria-activedescendant={results[i] ? `pal-${results[i].slug}` : undefined}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette-list" ref={list} role="listbox">
          {results.map((t, n) => (
            <li
              key={t.slug}
              id={`pal-${t.slug}`}
              data-i={n}
              role="option"
              aria-selected={n === i}
              className={n === i ? 'on' : ''}
              onMouseEnter={() => setI(n)}
              onClick={() => go(t.slug)}
            >
              <span className="glyph">{t.glyph}</span>
              <span className="pal-text">
                <b>{t.name} {!t.live && <em className="tag">soon</em>}{t.isNew && <em className="tag new">new</em>}</b>
                <small>{t.features.join(' · ')}</small>
              </span>
              <span className="pal-group">{t.group}</span>
            </li>
          ))}
          {!results.length && <li className="empty">No tool matches “{q}”.</li>}
        </ul>
        <div className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span></div>
      </div>
    </div>
  );
}
