# Localdesk

**File tools that never leave your desk.** A free set of PDF, Word, signing, compression, OCR, image, encryption and QR tools. Everything runs in the
visitor's browser, so files are never uploaded. The site is fully static: no server, database or account system.

## Tools

| Status | Tool | What it does |
|---|---|---|
| ✅ | PDF Studio | Merge several PDFs; reorder pages by drag-and-drop; rotate and delete pages; extract selected pages; split into single pages (.zip) |
| ✅ | Convert Studio | Word (.docx) → PDF with real, selectable text; PDF → editable Word (.docx) with headings, bold/italic, lists and images |
| ✅ | Images to PDF | Combine images into one PDF (A4, Letter, Legal, A5 or fit to image), with orientation, margins and rotation |
| ✅ | Sign & Stamp | Drawn, typed or uploaded signatures, initials, date, text, ✓/✗ and stamps (German/English) placed on any page; rotated pages supported |
| ✅ | Compress Studio | Shrink PDFs while keeping text (or pages as images for scans), "fit under X MB"; create ZIPs from files/folders; open ZIPs and save single files |
| ✅ | File Vault | Password-encrypt any file (AES-256-GCM, PBKDF2-SHA-256 600k) into a `.ldv` file, and decrypt it again (older `.hkv` files still open) |
| ✅ | Image Optimizer | Batch convert to JPEG, PNG, WebP or AVIF; resize; set quality; strip EXIF/GPS; download as .zip |
| ✅ | OCR Studio | German + English text recognition from photos, scans and image-only PDFs; export text, Word or a searchable PDF |
| ✅ | QR & Wi-Fi Cards | QR codes for links, text, email, phone and Wi-Fi; colours and error correction; PNG/SVG; printable Wi-Fi card |
| 🔜 | Invoice Studio, Redact Studio, Audio Studio, Screen & Mic | Listed on the home page as "soon" |

## Run it locally

Requires Node.js 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

## Build and deploy

```bash
npm run build      # outputs static files to dist/
npm run preview    # serve dist/ locally to check it
```

Upload the `dist/` folder to any static host. It uses relative paths and hash-based URLs (`/#/pdf-studio`), so it
works without rewrite rules, including from a sub-folder:

- **Netlify:** drag the `dist` folder onto app.netlify.com/drop, or connect the repo with build command `npm run build` and publish directory `dist`.
- **Vercel:** import the repo; framework preset "Vite".
- **GitHub Pages:** push `dist/` to a `gh-pages` branch, or use the official Pages action.
- **Cloudflare Pages:** build command `npm run build`, output `dist`.

## How Convert Studio works

**Word → PDF** (`src/lib/convert/docxToPdf.ts`): `docx-preview` turns the .docx into HTML. Every font is swapped for a
metric-compatible one (Carlito ≈ Calibri, Arimo ≈ Arial, Tinos ≈ Times New Roman, Cousine ≈ Courier New), list
bullets and numbers become real text, and ligatures, kerning and auto-hyphenation are switched off so the browser's
layout matches what the PDF can draw. The position of every word, image, background and border is then measured and
written with pdf-lib, line by line, using the *same* font files (unpacked from WOFF to TrueType in `woff.ts`).
Pages that overflow are split at line boundaries, headings stay with the next paragraph, and headers/footers repeat
on every page. Latin, extended Latin, Cyrillic, Greek and Vietnamese are covered.

**PDF → Word** (`src/lib/convert/pdfToDocx.ts`): pdf.js reads every text piece with its real font name and position.
Pieces become lines, lines become paragraphs (by spacing, indents, sentence ends and bullets), larger or bold lines
become headings, images are placed between paragraphs, and the `docx` library writes the .docx. Pages with no text
(scans) come through as images, with a warning.

Known limits: text boxes, charts and SmartArt in Word files may shift; multi-column PDFs and complex tables come out
as plain paragraphs. Old binary `.doc` files must be re-saved as `.docx`.

## Offline and installing

On the first visit the service worker saves **every** page, tool, font and icon on the visitor's device (about 3 MB).
After that the whole site works with no connection, including tools the visitor has never opened. The header switches to
"Offline-ready" and a one-time message confirms it.

- The file list is generated automatically on every `npm run build` (see `offlinePrecache()` in `vite.config.ts`
  and `sw-template.js`), so new tools are included without any manual step. The build fails if the generated
  worker is broken.
- Build files have content hashes in their names, so they are served from the cache first. Page loads try the network
  first, so visitors get updates as soon as they're online.
- An **Install app** button appears in Chrome, Edge and Android. On iPhone/iPad it shows "Share → Add to Home Screen".
- Offline mode needs HTTPS (every host above provides it) or `localhost`. It is only active in the built site
  (`npm run build` + `npm run preview`), not in `npm run dev`.

**Testing offline:** run `npm run build && npm run preview`, open http://localhost:4173 and wait for "Ready to use
offline". Then stop the server with Ctrl+C (or DevTools → Network → Offline) and reload. Every tool should still open.

## Project layout

```
src/
  App.tsx              routes (each tool lazy-loads as its own chunk)
  tools/registry.ts    list of tools, groups and live/soon status  ← edit this to add tools
  tools/*.tsx          one file per tool
  lib/                 pdf.js setup, image helpers, vault crypto, CSV parser, diff, downloads/zip
  components/          layout and shared UI (drop zone, tabs, fields)
  styles.css           whole design system (light and dark)
sw-template.js         offline service worker (build fills in the file list)
public/icons/          app icons (PNG, maskable, Apple)
src/lib/convert/       Word ⇄ PDF converters and their fonts
```

### Adding a tool

1. Create `src/tools/MyTool.tsx` with a default-exported component.
2. Set `live: true` for it in `src/tools/registry.ts` (or add a new entry).
3. Register it in the `pages` map in `src/App.tsx`.

## Libraries

React, React Router, pdf-lib (PDF writing), pdf.js (PDF rendering), qrcode, fflate (zip), and self-hosted Fraunces /
IBM Plex fonts. Encryption and hashing use the browser's built-in Web Crypto API.

## Vault file format (`.ldv` v1)

`"LDV1"` (older files: `"HKV1"`) · 16-byte salt · 12-byte IV · AES-256-GCM ciphertext of `[u16 name length][name][file bytes]`. The 32-byte header is
authenticated as additional data. Key = PBKDF2-SHA-256(password, salt, 600,000 iterations).
