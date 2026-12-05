import { unzlibSync } from 'fflate';

/**
 * Convert a WOFF 1.0 font to a plain TrueType/OpenType (sfnt) file.
 * PDFs can embed TrueType but not WOFF; WOFF is the same tables, each zlib-compressed.
 */
export function woffToSfnt(woff: Uint8Array): Uint8Array {
  const v = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (v.getUint32(0) !== 0x774f4646) return woff; // not 'wOFF': assume it is already TrueType
  const flavor = v.getUint32(4);
  const n = v.getUint16(12);
  const tables: { tag: number; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    const e = 44 + i * 20;
    const tag = v.getUint32(e), off = v.getUint32(e + 4), comp = v.getUint32(e + 8), orig = v.getUint32(e + 12), checksum = v.getUint32(e + 16);
    const raw = woff.subarray(off, off + comp);
    tables.push({ tag, checksum, data: comp < orig ? unzlibSync(raw) : raw });
  }
  tables.sort((a, b) => a.tag - b.tag);
  const headerLen = 12 + n * 16;
  const total = tables.reduce((s, t) => s + ((t.data.length + 3) & ~3), headerLen);
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  let pow = 1, log = 0;
  while (pow * 2 <= n) { pow *= 2; log++; }
  o.setUint32(0, flavor);
  o.setUint16(4, n);
  o.setUint16(6, pow * 16);
  o.setUint16(8, log);
  o.setUint16(10, n * 16 - pow * 16);
  let offset = headerLen;
  tables.forEach((t, i) => {
    const e = 12 + i * 16;
    o.setUint32(e, t.tag);
    o.setUint32(e + 4, t.checksum);
    o.setUint32(e + 8, offset);
    o.setUint32(e + 12, t.data.length);
    out.set(t.data, offset);
    offset += (t.data.length + 3) & ~3;
  });
  return out;
}
