/*
 * Localdesk Vault file format (.ldv), version 1  (older ".hkv" / "HKV1" files still open)
 *
 *   bytes 0..3    magic "LDV1" (or "HKV1" in files made before the rename)
 *   bytes 4..19   PBKDF2 salt (16 random bytes)
 *   bytes 20..31  AES-GCM IV (12 random bytes)
 *   bytes 32..    AES-256-GCM ciphertext + 16-byte tag of:
 *                   [uint16 BE name length][UTF-8 original file name][file bytes]
 *
 * Key = PBKDF2-SHA-256(password, salt, 600,000 iterations), 256 bits.
 * The header (magic + salt + IV) is passed as additional authenticated data,
 * so tampering with any byte makes decryption fail.
 */
const MAGIC = new TextEncoder().encode('LDV1');
const OLD_MAGIC = new TextEncoder().encode('HKV1');
const ITERATIONS = 600_000;

async function deriveKey(password: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptFile(file: File, password: string): Promise<Uint8Array> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);

  const name = new TextEncoder().encode(file.name).slice(0, 65535);
  const data = new Uint8Array(await file.arrayBuffer());
  const plain = new Uint8Array(2 + name.length + data.length);
  new DataView(plain.buffer).setUint16(0, name.length);
  plain.set(name, 2);
  plain.set(data, 2 + name.length);

  const header = new Uint8Array(32);
  header.set(MAGIC, 0);
  header.set(salt, 4);
  header.set(iv, 20);

  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, plain)
  );
  const out = new Uint8Array(header.length + cipher.length);
  out.set(header, 0);
  out.set(cipher, header.length);
  return out;
}

export class VaultError extends Error {}

export async function decryptFile(file: File, password: string): Promise<{ name: string; data: Uint8Array }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const has = (m: Uint8Array) => m.every((b, i) => bytes[i] === b);
  if (bytes.length < 48 || !(has(MAGIC) || has(OLD_MAGIC))) {
    throw new VaultError("This isn't a Localdesk vault file.");
  }
  const header = bytes.slice(0, 32);
  const salt = bytes.slice(4, 20);
  const iv = bytes.slice(20, 32);
  const key = await deriveKey(password, salt);
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, key, bytes.slice(32)));
  } catch {
    throw new VaultError('Wrong password, or the file has been changed or damaged.');
  }
  const nameLen = new DataView(plain.buffer).getUint16(0);
  const name = new TextDecoder().decode(plain.slice(2, 2 + nameLen)) || 'decrypted-file';
  return { name, data: plain.slice(2 + nameLen) };
}

/** Rough strength estimate: 0 (weak) .. 4 (strong). */
export function passwordScore(pw: string): number {
  if (!pw) return 0;
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  const bits = pw.length * Math.log2(pool || 1);
  return bits < 35 ? 1 : bits < 55 ? 2 : bits < 75 ? 3 : 4;
}

const WORDS =
  'amber anchor apple arrow aspen badge baker birch blaze bloom brick brook cabin candle canyon cedar chalk cider clover comet coral crane creek delta dune ember fable fern flint forge frost garnet glade harbor hazel heron honey indigo island ivory jasper juniper kettle lantern lemon linen maple marble meadow mint moss nectar north oak olive orbit otter pebble pepper pine plum prism quartz quill raven reed river saffron sage salt shore slate spruce stone thistle thunder tide timber topaz tulip velvet willow winter yarrow zephyr'.split(' ');

export function generatePassphrase(words = 5): string {
  const r = crypto.getRandomValues(new Uint32Array(words + 1));
  const parts = Array.from({ length: words }, (_, i) => WORDS[r[i] % WORDS.length]);
  return `${parts.join('-')}-${r[words] % 100}`;
}
