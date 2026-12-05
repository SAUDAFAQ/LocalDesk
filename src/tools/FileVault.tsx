import { useEffect, useState } from 'react';
import { takeHandoff } from '../lib/handoff';
import { CopyButton, DropZone, Field, Notice, Tabs, ToolHeader } from '../components/ui';
import { downloadBlob, formatBytes } from '../lib/files';
import { decryptFile, encryptFile, generatePassphrase, passwordScore, VaultError } from '../lib/vault';

const STRENGTH = [
  { label: '', color: 'transparent' },
  { label: 'Weak', color: 'var(--danger)' },
  { label: 'Fair', color: '#d98c1f' },
  { label: 'Good', color: '#7a9a3a' },
  { label: 'Strong', color: 'var(--moss)' },
];

export default function FileVault() {
  const [mode, setMode] = useState<'lock' | 'unlock'>('lock');
  const [file, setFile] = useState<File | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const h = takeHandoff();
    if (!h?.files[0]) return;
    setMode(h.hint === 'unlock' || /\.(ldv|hkv)$/i.test(h.files[0].name) ? 'unlock' : 'lock');
    setFile(h.files[0]);
  }, []);

  const score = passwordScore(pw);
  const mismatch = mode === 'lock' && pw2.length > 0 && pw !== pw2;
  const canGo = !!file && !!pw && !busy && (mode === 'unlock' || (pw === pw2 && pw.length >= 8));

  const switchMode = (m: 'lock' | 'unlock') => {
    setMode(m);
    setFile(null);
    setMsg(null);
    setPw2('');
  };

  async function go() {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'lock') {
        const out = await encryptFile(file, pw);
        downloadBlob(out, `${file.name}.ldv`);
        setMsg({ kind: 'ok', text: `Locked. Saved ${file.name}.ldv (${formatBytes(out.length)}). Keep the password somewhere safe: without it the file cannot be opened.` });
      } else {
        const { name, data } = await decryptFile(file, pw);
        downloadBlob(data, name);
        setMsg({ kind: 'ok', text: `Unlocked. Saved ${name} (${formatBytes(data.length)}).` });
      }
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof VaultError ? e.message : 'Something went wrong. The file may be too large for this browser.' });
      if (!(e instanceof VaultError)) console.error(e);
    }
    setBusy(false);
  }

  return (
    <div>
      <ToolHeader
        title="File Vault"
        intro="Lock any file behind a password with AES-256-GCM encryption, then unlock it here later. Nothing leaves your device, so nobody else ever sees the file or the password."
      />
      <Tabs tabs={[{ id: 'lock', label: 'Lock a file' }, { id: 'unlock', label: 'Unlock a .ldv file' }]} value={mode} onChange={switchMode} />

      <div className="grid2">
        <div className="stack">
          {file ? (
            <div className="panel row">
              <div style={{ minWidth: 0 }}>
                <div className="label">{mode === 'lock' ? 'File to lock' : 'Vault file'}</div>
                <div style={{ fontWeight: 500, wordBreak: 'break-all' }}>{file.name}</div>
                <div className="muted" style={{ fontSize: 13 }}>{formatBytes(file.size)}</div>
              </div>
              <div className="spacer" />
              <button className="btn ghost small" onClick={() => setFile(null)}>Change</button>
            </div>
          ) : (
            <DropZone
              multiple={false}
              accept={mode === 'unlock' ? '.ldv,.hkv' : undefined}
              onFiles={(f) => { setFile(f[0]); setMsg(null); }}
              label={mode === 'lock' ? 'Drop any file to lock' : 'Drop a .ldv file to unlock'}
              hint="Or click to choose"
            />
          )}
        </div>

        <div className="panel stack">
          <Field label="Password">
            <input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          {mode === 'lock' && (
            <>
              <div className="meter"><i style={{ width: `${score * 25}%`, background: STRENGTH[score].color }} /></div>
              <div className="row" style={{ fontSize: 13, marginTop: -8 }}>
                <span className="muted">{pw ? STRENGTH[score].label : 'At least 8 characters'}</span>
                <div className="spacer" />
                <button className="btn ghost small" onClick={() => { const p = generatePassphrase(); setPw(p); setPw2(p); setShow(true); }}>
                  Suggest a passphrase
                </button>
                {show && pw && <CopyButton text={pw} />}
              </div>
              <Field label="Repeat password">
                <input type={show ? 'text' : 'password'} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
              </Field>
              {mismatch && <span style={{ color: 'var(--danger)', fontSize: 13, marginTop: -8 }}>The passwords don't match.</span>}
            </>
          )}
          <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
          <button className="btn" onClick={go} disabled={!canGo}>
            {busy ? (mode === 'lock' ? 'Locking…' : 'Unlocking…') : mode === 'lock' ? 'Lock and download' : 'Unlock and download'}
          </button>
        </div>
      </div>

      {msg && <div style={{ marginTop: 16 }}><Notice kind={msg.kind}>{msg.text}</Notice></div>}

      <p className="muted" style={{ fontSize: 13, marginTop: 24, maxWidth: 680 }}>
        Technical details: AES-256-GCM with a key derived from your password using PBKDF2-SHA-256 (600,000 iterations, random
        16-byte salt). The original file name is stored inside the encrypted data. Very large files (over about 1–2 GB) may
        exceed browser memory.
      </p>
    </div>
  );
}
