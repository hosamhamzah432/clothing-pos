import { dotsForPaper } from '../../shared/receipt.ts';
// ESC/POS commands for thermal receipt printers. Receipts are sent as a black-and-white image
// ("raster"), so Arabic and any font print correctly on every printer, whatever code pages it has.

export const ESC_INIT = Uint8Array.of(0x1b, 0x40);
/** Feed a few lines and cut (partial cut, leaves a small hinge). */
export const ESC_FEED_CUT = Uint8Array.of(0x1b, 0x64, 0x04, 0x1d, 0x56, 0x01);
export const ESC_FEED = Uint8Array.of(0x1b, 0x64, 0x05);
/** Pulse the cash drawer connected to the printer (pin 2, ~100 ms on). */
export const ESC_DRAWER = Uint8Array.of(0x1b, 0x70, 0x00, 0x32, 0xfa);

export interface MonoImage {
  width: number;
  height: number;
  /** One byte per pixel: 1 = black, 0 = white. */
  dots: Uint8Array;
}

/** Turns BGRA pixels (as Electron's NativeImage.toBitmap gives) into black and white dots. */
export function bgraToMono(bgra: Uint8Array, width: number, height: number, threshold = 160): MonoImage {
  const dots = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < dots.length; i++, p += 4) {
    const alpha = bgra[p + 3] / 255;
    // Transparent pixels count as white paper.
    const lum = (0.114 * bgra[p] + 0.587 * bgra[p + 1] + 0.299 * bgra[p + 2]) * alpha + 255 * (1 - alpha);
    dots[i] = lum < threshold ? 1 : 0;
  }
  return { width, height, dots };
}

/** Drops white rows at the bottom so no blank paper is wasted. */
export function trimBottom(img: MonoImage): MonoImage {
  let last = img.height - 1;
  outer: for (; last >= 0; last--) {
    for (let x = 0; x < img.width; x++) if (img.dots[last * img.width + x]) break outer;
  }
  const height = Math.max(1, last + 1);
  return { width: img.width, height, dots: img.dots.subarray(0, height * img.width) };
}

/** GS v 0: prints the image in bands (some printers take at most ~255 rows per command). */
export function rasterCommands(img: MonoImage, bandRows = 255): Uint8Array {
  const bytesPerRow = Math.ceil(img.width / 8);
  const parts: Uint8Array[] = [];
  for (let y0 = 0; y0 < img.height; y0 += bandRows) {
    const rows = Math.min(bandRows, img.height - y0);
    const head = Uint8Array.of(0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8);
    const data = new Uint8Array(bytesPerRow * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < img.width; x++) {
        if (img.dots[(y0 + y) * img.width + x]) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    parts.push(head, data);
  }
  return concat(parts);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The full job for one or more copies of a receipt image. */
export function receiptJob(img: MonoImage, opts: { copies: number; cut: boolean; drawer: boolean }): Uint8Array {
  const raster = rasterCommands(trimBottom(img));
  const parts: Uint8Array[] = [ESC_INIT];
  if (opts.drawer) parts.push(ESC_DRAWER);
  for (let i = 0; i < Math.max(1, Math.min(opts.copies, 5)); i++) {
    parts.push(raster, opts.cut ? ESC_FEED_CUT : ESC_FEED);
  }
  return concat(parts);
}

/** Printer dots across the paper at 203 dpi (8 dots per mm). */
export function dotsWide(paperWidthMm: number): number {
  return dotsForPaper(paperWidthMm);
}
