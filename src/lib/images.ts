/** Decode an image file, applying its EXIF orientation so photos come out upright. */
export async function decodeImage(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Fallback for formats createImageBitmap rejects but <img> can show (e.g. SVG).
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Encoding to ${type} is not supported`))), type, quality)
  );
}

/** Draw a bitmap onto a canvas at the given size, optionally over a solid background. */
export function drawToCanvas(bmp: ImageBitmap, w: number, h: number, background?: string) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  return c;
}

/** Which output formats this browser can actually encode. */
export async function supportedEncoders(): Promise<string[]> {
  const c = document.createElement('canvas');
  c.width = c.height = 2;
  const types = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
  const ok: string[] = [];
  for (const t of types) {
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, t, 0.8));
    if (b && b.type === t) ok.push(t);
  }
  return ok;
}
