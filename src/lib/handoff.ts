/*
 * Hand files from the home page's drop zone to a tool page.
 * The home page stores the files here and navigates; the tool takes them once on mount.
 * Nothing leaves memory, and nothing is kept after the tool has picked them up.
 */
export interface Handoff {
  files: File[];
  hint?: string; // e.g. 'w2p' / 'p2w' for Convert Studio, 'unlock' for File Vault
}

let pending: Handoff | null = null;

export function setHandoff(files: File[], hint?: string) {
  pending = { files, hint };
}

export function takeHandoff(): Handoff | null {
  const p = pending;
  pending = null;
  return p;
}

export interface Suggestion {
  slug: string;
  action: string; // what the tool will do with this file, in plain words
  hint?: string;
}

const ext = (f: File) => (f.name.split('.').pop() ?? '').toLowerCase();

/** Which tools fit the dropped files, best first. */
export function suggestTools(files: File[]): Suggestion[] {
  const kinds = new Set<string>(
    files.map((f) => {
      const e = ext(f);
      if (e === 'pdf' || f.type === 'application/pdf') return 'pdf';
      if (e === 'docx') return 'docx';
      if (e === 'ldv' || e === 'hkv') return 'hkv';
      if (e === 'zip') return 'zip';
      if (f.type.startsWith('image/')) return 'image';
      return 'other';
    })
  );
  const only = (k: string) => kinds.size === 1 && kinds.has(k);
  const out: Suggestion[] = [];
  const multi = files.length > 1;

  if (only('pdf')) {
    if (!multi) out.push({ slug: 'pdf-sign', action: 'Sign or stamp it' });
    out.push({ slug: 'pdf-studio', action: multi ? 'Merge these PDFs and arrange their pages' : 'Reorder, rotate, split or extract pages' });
    out.push({ slug: 'compress', action: multi ? 'Make them smaller for email' : 'Make it smaller for email' });
    out.push({ slug: 'convert', action: multi ? 'Convert them to editable Word files' : 'Convert it to an editable Word file', hint: 'p2w' });
    out.push({ slug: 'ocr', action: multi ? 'Get the text out of scanned pages' : 'Get the text out of a scanned PDF' });
  }
  if (kinds.has('zip') && only('zip') && !multi) out.push({ slug: 'compress', action: 'See what is inside and take files out', hint: 'unzip' });
  if (only('docx')) out.push({ slug: 'convert', action: multi ? 'Convert them to PDF' : 'Convert it to PDF', hint: 'w2p' });
  if (only('image')) {
    out.push({ slug: 'images-to-pdf', action: multi ? 'Put them together in one PDF' : 'Turn it into a PDF' });
    out.push({ slug: 'image-optimizer', action: multi ? 'Shrink, resize or convert them' : 'Shrink, resize or convert it' });
    out.push({ slug: 'ocr', action: multi ? 'Get the text out of these photos' : 'Get the text out of this photo' });
  }
  if (only('hkv') && !multi) out.push({ slug: 'vault', action: 'Unlock it with your password', hint: 'unlock' });
  if (!multi && !kinds.has('hkv')) out.push({ slug: 'vault', action: 'Lock it with a password', hint: 'lock' });
  if (multi) out.push({ slug: 'compress', action: 'Pack them into one ZIP file', hint: 'zip' });
  return out;
}
