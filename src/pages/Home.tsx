import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GROUPS, GROUP_INFO, TOOLS, toolBySlug, type ToolGroup } from '../tools/registry';
import { setHandoff, suggestTools } from '../lib/handoff';
import { embedded, formatBytes } from '../lib/files';
import { usePwa } from '../lib/pwa';

const live = TOOLS.filter((t) => t.live);

export default function Home() {
  return (
    <div className="home">
      <Hero />
      <NewStrip />
      <Directory />
      <Values />
      <PrivacyCheck />
      <Faq />
    </div>
  );
}

/* ---------- hero ---------- */

function Hero() {
  return (
    <section className="hero2">
      <div className="hero-copy">
        <span className="pill"><i /> Runs on your device · your files never leave it</span>
        <h1>
          File tools that <em>never leave your desk.</em>
        </h1>
        <p className="lede">
          Merge, sign, compress and convert PDFs, turn Word files into PDFs and back, pull text out of scans, shrink photos
          and lock files with a password. Everything happens inside this browser tab, on your own device, and keeps working
          without internet.
        </p>
        <div className="row hero-ctas">
          <Link to="/pdf-studio" className="btn big">Open PDF Studio</Link>
          <a href="#tools" className="textlink" onClick={(e) => { e.preventDefault(); document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' }); }}>
            See all {TOOLS.length} tools ↓
          </a>
        </div>
        <ul className="promises">
          <li>No uploads</li>
          <li>No account</li>
          <li>Works offline</li>
          <li>No watermarks</li>
        </ul>
      </div>
      <HeroDrop />
    </section>
  );
}

function HeroDrop() {
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const suggestions = useMemo(() => suggestTools(files), [files]);

  // Dropping a file anywhere on the home page lands here.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const overFn = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const list = [...(e.dataTransfer?.files ?? [])];
      if (list.length) setFiles(list);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const open = (slug: string, hint?: string) => {
    setHandoff(files, hint);
    nav(`/${slug}`);
  };
  const total = files.reduce((n, f) => n + f.size, 0);

  return (
    <div className={`hero-drop ${over ? 'over' : ''} ${files.length ? 'ready' : ''}`}>
      <input ref={input} type="file" multiple hidden onChange={(e) => { const l = [...(e.target.files ?? [])]; if (l.length) setFiles(l); e.target.value = ''; }} />
      {!files.length ? (
        <button className="drop-inner" onClick={() => input.current?.click()} aria-label="Choose files to open">
          <DropArt />
          <strong>Drop a file to start</strong>
          <span>PDF, Word, images or anything you want to lock. We'll suggest the right tool and open it there.</span>
          <span className="btn small">Choose files</span>
          <small>Files open in this tab only. They are never sent anywhere.</small>
        </button>
      ) : (
        <div className="ready-panel">
          <div className="label">Ready · {files.length} {files.length === 1 ? 'file' : 'files'} · {formatBytes(total)}</div>
          <ul className="ready-files">
            {files.slice(0, 4).map((f) => <li key={f.name + f.size}><b>{f.name}</b><span>{formatBytes(f.size)}</span></li>)}
            {files.length > 4 && <li className="muted">and {files.length - 4} more</li>}
          </ul>
          <div className="label" style={{ marginTop: 14 }}>What do you want to do?</div>
          {suggestions.length ? (
            <div className="suggest">
              {suggestions.map((s) => {
                const t = toolBySlug(s.slug)!;
                return (
                  <button key={s.slug + (s.hint ?? '')} className="suggest-btn" onClick={() => open(s.slug, s.hint)}>
                    <span className="glyph">{t.glyph}</span>
                    <span><b>{s.action}</b><small>{t.name}</small></span>
                    <span aria-hidden>→</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>No tool for this mix of files yet. Try dropping files of one kind, for example only PDFs or only images.</p>
          )}
          <button className="textlink" onClick={() => setFiles([])}>Choose different files</button>
        </div>
      )}
      {over && <div className="drop-veil">Drop to open</div>}
    </div>
  );
}

function DropArt() {
  return (
    <svg className="drop-art" viewBox="0 0 220 120" aria-hidden="true">
      <g className="sheet s3"><rect x="118" y="22" width="62" height="80" rx="6" /><path d="M128 44h42M128 54h42M128 64h30" /></g>
      <g className="sheet s2"><rect x="80" y="14" width="62" height="80" rx="6" /><path d="M90 36h42M90 46h42M90 56h42M90 66h24" /></g>
      <g className="sheet s1"><rect x="42" y="26" width="62" height="80" rx="6" /><rect x="52" y="38" width="42" height="28" rx="3" className="img" /><path d="M52 76h42M52 86h28" /></g>
      <g className="flame"><circle cx="152" cy="98" r="15" /><path d="M145 98.5l5 5 9-10" /></g>
    </svg>
  );
}

/* ---------- what's new ---------- */

function NewStrip() {
  const fresh = TOOLS.filter((t) => t.isNew);
  if (!fresh.length) return null;
  return (
    <div className="newstrip">
      <span className="newtag">New</span>
      <span className="newlinks">
        {fresh.map((t, i) => (
          <span key={t.slug}>{i > 0 && <span className="sep"> · </span>}<Link to={`/${t.slug}`}><b>{t.name}</b></Link></span>
        ))}
      </span>
      <span className="newstrip-note">{live.length} tools ready, {TOOLS.length - live.length} more on the way</span>
    </div>
  );
}

/* ---------- directory ---------- */

function Directory() {
  const [filter, setFilter] = useState<'All' | ToolGroup>('All');
  const shown = TOOLS.filter((t) => filter === 'All' || t.group === filter);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <section className="directory" id="tools">
      <div className="dir-head">
        <div>
          <h2>Pick a tool, drop a file, done</h2>
          <p className="muted">
            Pick a tool below, or press <kbd>{isMac ? '⌘' : 'Ctrl'}</kbd> <kbd>K</kbd> anywhere to jump straight to one.
          </p>
        </div>
        <div className="chips" role="tablist" aria-label="Filter tools">
          {(['All', ...GROUPS] as const).map((g) => {
            const n = g === 'All' ? TOOLS.length : TOOLS.filter((t) => t.group === g).length;
            return (
              <button key={g} role="tab" aria-selected={filter === g} className={`chip ${filter === g ? 'on' : ''}`} onClick={() => setFilter(g)}>
                {g} <span>{n}</span>
              </button>
            );
          })}
        </div>
      </div>
      {filter !== 'All' && <p className="group-note">{GROUP_INFO[filter]}</p>}
      <div className="cards2">
        {shown.filter((t) => t.live).map((t) => <ToolCard key={t.slug} t={t} />)}
      </div>
      {shown.some((t) => !t.live) && (
        <>
          <div className="onway"><span>On the way</span><i /></div>
          <div className="cards2">
            {shown.filter((t) => !t.live).map((t) => <ToolCard key={t.slug} t={t} />)}
          </div>
        </>
      )}
    </section>
  );
}

function ToolCard({ t }: { t: (typeof TOOLS)[number] }) {
  return (
    <Link to={`/${t.slug}`} className={`card2 ${t.live ? '' : 'soon'}`}>
      <div className="card2-top">
        <span className="glyph">{t.glyph}</span>
        <span className="cat">{t.group}</span>
        {t.isNew && <span className="tag new">New</span>}
        {!t.live && <span className="tag">Soon</span>}
      </div>
      <h3>{t.name}</h3>
      <p>{t.blurb}</p>
      <ul className="feats">{t.features.map((f) => <li key={f}>{f}</li>)}</ul>
      <div className="card2-foot">
        <span className="formats">{t.formats.join(' · ')}</span>
        <span className="open">{t.live ? <>Open <span aria-hidden>→</span></> : 'In progress'}</span>
      </div>
    </Link>
  );
}

/* ---------- values ---------- */

function Values() {
  const items = [
    {
      title: 'Your files never travel',
      text: 'There is no upload server. Files are read by your browser, processed in memory and saved straight back to your device.',
      icon: <path d="M12 3l7 3v5c0 4.5-3 8.3-7 9.5C8 19.3 5 15.5 5 11V6l7-3z M9 12l2 2 4-4" />,
    },
    {
      title: 'Fast, because it is local',
      text: 'No waiting for uploads or queues. Merging PDFs or converting a document takes seconds, even on a train with no signal.',
      icon: <path d="M13 3L5 13h6l-1 8 8-10h-6l1-8z" />,
    },
    {
      title: 'Clean results, no strings',
      text: 'No watermarks, no sign-up, no daily limits and no "premium" tier. What you download is exactly what you made.',
      icon: <path d="M5 12l4 4L19 6" />,
    },
  ];
  return (
    <section className="values">
      {items.map((v) => (
        <div key={v.title} className="value">
          <svg viewBox="0 0 24 24" aria-hidden="true">{v.icon}</svg>
          <h3>{v.title}</h3>
          <p>{v.text}</p>
        </div>
      ))}
    </section>
  );
}

/* ---------- live privacy check ---------- */

function PrivacyCheck() {
  const pwa = usePwa();
  const [online, setOnline] = useState(navigator.onLine);
  const [external, setExternal] = useState(0);

  useEffect(() => {
    const count = () =>
      setExternal(performance.getEntriesByType('resource').filter((e) => { try { return new URL(e.name).origin !== location.origin; } catch { return false; } }).length);
    count();
    const t = setInterval(count, 2000);
    const up = () => setOnline(true), down = () => setOnline(false);
    addEventListener('online', up);
    addEventListener('offline', down);
    return () => { clearInterval(t); removeEventListener('online', up); removeEventListener('offline', down); };
  }, []);

  const rows: { label: string; value: string; ok: boolean | null; note: string }[] = [
    { label: 'Upload server', value: 'None', ok: true, note: 'Localdesk is a set of static files. There is nowhere to upload to.' },
    { label: 'Requests to other websites', value: String(external), ok: external === 0, note: 'Counted live by your browser since this page opened: no trackers, ads or analytics.' },
    {
      label: 'Offline copy on this device',
      value: embedded ? 'Not in preview' : pwa.offlineReady ? 'Saved' : 'Saving…',
      ok: embedded ? null : pwa.offlineReady,
      note: embedded ? 'The deployed site saves itself for offline use; this preview frame cannot.' : 'Every tool is cached, so the site opens without internet.',
    },
    { label: 'Connection right now', value: online ? 'Online' : 'Offline', ok: null, note: online ? 'Turn on airplane mode and try any tool: it keeps working.' : 'You are offline, and everything still works.' },
    { label: 'Encryption engine', value: crypto?.subtle ? 'Built-in Web Crypto' : 'Unavailable', ok: !!crypto?.subtle, note: 'File Vault uses the AES-256-GCM encryption built into your browser.' },
  ];

  return (
    <section className="privacy-check">
      <div className="pc-copy">
        <h2>Don't take our word for it</h2>
        <p>
          These checks run in your browser right now. For the full proof, open your browser's developer tools (F12), go to
          the Network tab and use any tool: you will not see your file being sent anywhere.
        </p>
        <Link to="/privacy" className="textlink">How privacy works →</Link>
      </div>
      <dl className="pc-rows">
        {rows.map((r) => (
          <div key={r.label} className="pc-row">
            <dt>{r.label}<small>{r.note}</small></dt>
            <dd className={r.ok === true ? 'ok' : r.ok === false ? 'warn' : ''}>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------- FAQ ---------- */

function Faq() {
  const qa: [string, string][] = [
    ['Is it really free?', 'Yes. There are no accounts, limits or paid tiers. Because files are processed on your device, running Localdesk costs almost nothing to host.'],
    ['Do my files get uploaded anywhere?', 'No. The page downloads the tools once, then your browser does all the work locally. You can confirm this in your browser’s Network tab, or by switching off your internet connection.'],
    ['Does it work offline?', 'Yes. After your first visit every tool is saved on your device. You can also install Localdesk as an app from the button in the header (or "Add to Home Screen" on iPhone and iPad).'],
    ['How good is Word ⇄ PDF conversion?', 'Very good for everyday documents: text, headings, lists, tables, images, headers and footers. Text boxes and charts may shift slightly, and PDFs with several columns come back to Word as plain paragraphs.'],
    ['Which browsers are supported?', 'Current versions of Chrome, Edge, Firefox and Safari on desktop and mobile. Very large files (over about 1 GB) depend on how much memory your device has.'],
  ];
  return (
    <section className="faq">
      <h2>Questions</h2>
      <div className="faq-list">
        {qa.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
