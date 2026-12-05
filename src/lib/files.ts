import { zipSync } from 'fflate';

/** Show a short message in the app's toast (see Layout). */
export function notify(text: string) {
  window.dispatchEvent(new CustomEvent('hk-toast', { detail: text }));
}

/** True when the site runs inside the Claude preview frame instead of on its own domain. */
export const embedded = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

type HostDownloads = { save: (r: { filename: string; data: Blob }) => Promise<unknown> };
type HostError = { code?: string };

// In the Claude preview, pages cannot start downloads themselves; they hand files
// to the host's `downloads` capability instead. On a normal website this is skipped.
async function hostDownloads(): Promise<HostDownloads | null> {
  const host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  if (!embedded || typeof host?.use !== 'function') return null;
  try {
    return ((await host.use('downloads')) as HostDownloads | null) ?? null;
  } catch {
    return null;
  }
}

async function hostSave(d: HostDownloads, blob: Blob, name: string): Promise<void> {
  try {
    await d.save({ filename: name, data: blob });
  } catch (e) {
    const code = (e as HostError)?.code;
    if (code === 'rejected_extension') {
      // The preview only allows common file types; pack anything else (e.g. .ldv) in a zip.
      const zipped = zipSync({ [name]: new Uint8Array(await blob.arrayBuffer()) }, { level: 0 });
      notify(`This preview can't save ${name.split('.').pop()} files directly, so it's packed in a .zip.`);
      return hostSave(d, new Blob([zipped as BlobPart]), `${name}.zip`);
    }
    if (code === 'declined') return;
    if (code === 'rate_limited') return notify('A save prompt is already open. Try again in a moment.');
    notify('This preview could not save the file. It will work on the deployed site.');
  }
}

export function downloadBlob(data: Blob | Uint8Array | ArrayBuffer, name: string, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  void (async () => {
    const host = await hostDownloads();
    if (host) return hostSave(host, blob, name);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  })();
}

export async function downloadZip(entries: { name: string; data: Blob | Uint8Array }[], zipName: string) {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const e of entries) {
    const bytes = e.data instanceof Blob ? new Uint8Array(await e.data.arrayBuffer()) : e.data;
    files[uniqueName(e.name, used)] = bytes;
  }
  // Level 0 for already-compressed outputs is fast and loses nothing.
  downloadBlob(zipSync(files, { level: 0 }), zipName, 'application/zip');
}

function uniqueName(name: string, used: Set<string>) {
  let n = name;
  let i = 2;
  while (used.has(n)) {
    const dot = name.lastIndexOf('.');
    n = dot > 0 ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`;
    i++;
  }
  used.add(n);
  return n;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export const baseName = (name: string) => name.replace(/\.[^.]+$/, '');

export const uid = () => Math.random().toString(36).slice(2, 10);

export function moveItem<T>(arr: T[], from: number, to: number) {
  const next = arr.slice();
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}
