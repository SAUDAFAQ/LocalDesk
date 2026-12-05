export type ToolGroup = 'Documents' | 'Privacy' | 'Media' | 'Utilities';

export interface ToolInfo {
  slug: string;
  name: string;
  /** One concrete sentence: what you get, not marketing. */
  blurb: string;
  /** Short capability chips shown on the card. */
  features: string[];
  /** File types it takes in (shown as format chips). */
  formats: string[];
  group: ToolGroup;
  glyph: string; // short monogram shown on cards
  live: boolean;
  /** Extra words people might search for. */
  keywords?: string;
  isNew?: boolean;
}

export const GROUPS: ToolGroup[] = ['Documents', 'Privacy', 'Media', 'Utilities'];

export const GROUP_INFO: Record<ToolGroup, string> = {
  Documents: 'Build, split and convert PDFs and Word files.',
  Privacy: 'Lock files away and remove what others should not see.',
  Media: 'Shrink, convert and record images, audio and screens.',
  Utilities: 'Small helpers for everyday sharing.',
};

export const TOOLS: ToolInfo[] = [
  { slug: 'pdf-studio', name: 'PDF Studio', group: 'Documents', glyph: 'Pd', live: true,
    blurb: 'Combine several PDFs into one, drag pages into a new order, rotate or delete pages, and save only the pages you need.',
    features: ['Merge', 'Reorder', 'Rotate', 'Extract', 'Split to pages'], formats: ['PDF'], keywords: 'combine join pages organize' },
  { slug: 'convert', name: 'Convert Studio', group: 'Documents', glyph: 'Cv', live: true,
    blurb: 'Turn Word documents into PDFs with selectable text, and PDFs back into editable Word files with headings and images kept.',
    features: ['Word → PDF', 'PDF → Word', 'Batch'], formats: ['DOCX', 'PDF'], keywords: 'word docx convert export office' },
  { slug: 'images-to-pdf', name: 'Images to PDF', group: 'Documents', glyph: 'Ip', live: true,
    blurb: 'Make one tidy PDF from photos, scans or screenshots, on A4, Letter or a page that fits each image.',
    features: ['Page sizes', 'Margins', 'Rotate', 'Reorder'], formats: ['JPG', 'PNG', 'WebP'], keywords: 'scan photo jpg combine' },
  { slug: 'pdf-sign', name: 'Sign & Stamp', group: 'Documents', glyph: 'Sg', live: true, isNew: true,
    blurb: 'Sign PDFs by drawing, typing or uploading your signature, and add the date, initials, checkmarks or company stamps like "Genehmigt" or "Received".',
    features: ['Signature', 'Initials', 'Date', 'Stamps DE/EN', 'Every page'], formats: ['PDF'], keywords: 'sign signature unterschrift stempel stamp approve initials' },
  { slug: 'compress', name: 'Compress Studio', group: 'Documents', glyph: 'Cz', live: true, isNew: true,
    blurb: 'Shrink PDFs to fit email and upload limits while keeping text sharp, pack files and folders into a ZIP, or open a ZIP to take out single files.',
    features: ['Fit under 5 MB', 'Keeps text', 'Create ZIP', 'Open ZIP'], formats: ['PDF', 'ZIP', 'Any'], keywords: 'compress reduce smaller size email zip archive unzip extract' },
  { slug: 'invoice', name: 'Invoice Studio', group: 'Documents', glyph: 'Iv', live: false,
    blurb: 'Fill in a short form and get a clean invoice or receipt as a PDF.',
    features: ['Line items', 'Tax', 'PDF'], formats: ['Form'], keywords: 'bill receipt' },

  { slug: 'vault', name: 'File Vault', group: 'Privacy', glyph: 'Fv', live: true,
    blurb: 'Lock any file behind a password with AES-256-GCM encryption, and unlock it again later. Nobody else sees the file or the password.',
    features: ['AES-256-GCM', 'Passphrases', 'Any file'], formats: ['Any', 'HKV'], keywords: 'encrypt password protect lock secure' },
  { slug: 'redact', name: 'Redact Studio', group: 'Privacy', glyph: 'Rd', live: false,
    blurb: 'Black out or blur names, numbers and faces in images and PDFs, permanently.',
    features: ['Black out', 'Blur'], formats: ['PDF', 'Images'], keywords: 'hide censor blur' },

  { slug: 'image-optimizer', name: 'Image Optimizer', group: 'Media', glyph: 'Io', live: true,
    blurb: 'Convert, resize and compress a batch of images at once, and strip hidden data such as GPS location.',
    features: ['WebP · AVIF · JPEG · PNG', 'Resize', 'Strip EXIF', 'Batch'], formats: ['JPG', 'PNG', 'WebP'], keywords: 'compress resize convert photo exif' },
  { slug: 'audio', name: 'Audio Studio', group: 'Media', glyph: 'Au', live: false,
    blurb: 'Pull the audio out of a video and trim it to the part you need.',
    features: ['Extract', 'Trim'], formats: ['MP4', 'MP3'], keywords: 'sound mp3 cut' },
  { slug: 'recorder', name: 'Screen & Mic', group: 'Media', glyph: 'Rc', live: false,
    blurb: 'Record your screen, a window or your microphone straight to a file.',
    features: ['Screen', 'Mic'], formats: ['WebM'], keywords: 'record capture' },
  { slug: 'ocr', name: 'OCR Studio', group: 'Media', glyph: 'Oc', live: true, isNew: true,
    blurb: 'Turn scans, phone photos of documents and image-only PDFs into text you can copy, edit and search, in German and English.',
    features: ['German + English', 'Searchable PDF', 'Word', 'Text'], formats: ['JPG', 'PNG', 'PDF'], keywords: 'ocr text recognition scan texterkennung extract copy' },

  { slug: 'qr', name: 'QR & Wi-Fi Cards', group: 'Utilities', glyph: 'Qr', live: true,
    blurb: 'Make QR codes for links, text, email, phone numbers or Wi-Fi, and print a card guests scan to join your network.',
    features: ['Wi-Fi join', 'Colours', 'PNG · SVG', 'Print card'], formats: ['Text'], keywords: 'qr code wifi barcode' },
];

export const toolBySlug = (slug: string) => TOOLS.find((t) => t.slug === slug);

/** Simple ranked search over tools for the palette. */
export function searchTools(q: string): ToolInfo[] {
  const s = q.trim().toLowerCase();
  if (!s) return [...TOOLS].sort((a, b) => Number(b.live) - Number(a.live));
  const score = (t: ToolInfo) => {
    const name = t.name.toLowerCase();
    if (name.startsWith(s)) return 4;
    if (name.includes(s)) return 3;
    if (t.features.join(' ').toLowerCase().includes(s) || (t.keywords ?? '').includes(s)) return 2;
    if (t.blurb.toLowerCase().includes(s) || t.formats.join(' ').toLowerCase().includes(s)) return 1;
    return 0;
  };
  return TOOLS.map((t) => [t, score(t) + (t.live ? 0.5 : 0)] as const)
    .filter(([, n]) => n >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t);
}
