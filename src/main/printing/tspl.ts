// TSPL: the label language of Xprinter, TSC, Gprinter and most other thermal label printers.
// Each label is sent as a black-and-white picture (so Arabic and any font print correctly),
// straight to the printer through the Windows spooler, without the printer driver drawing it.
import type { MonoImage } from './escpos.ts';

export interface LabelJobOptions {
  widthMm: number;
  heightMm: number;
  /** The gap between labels on the roll (most rolls: 2 mm). */
  gapMm: number;
  /** Print the other way round, for printers that feed labels out upside down. */
  flip: boolean;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** BITMAP data: one bit per dot, most significant bit first; in TSPL a 0 bit prints (black). */
export function tsplBitmap(img: MonoImage): { widthBytes: number; data: Uint8Array } {
  const widthBytes = Math.ceil(img.width / 8);
  const data = new Uint8Array(widthBytes * img.height).fill(0xff);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.dots[y * img.width + x]) data[y * widthBytes + (x >> 3)] &= ~(0x80 >> (x & 7)) & 0xff;
    }
  }
  return { widthBytes, data };
}

/** The whole job: label size and gap once, then each label's picture with how many copies to print. */
export function tsplJob(labels: { img: MonoImage; copies: number }[], o: LabelJobOptions): Uint8Array {
  const parts: Uint8Array[] = [
    ascii(`SIZE ${o.widthMm} mm,${o.heightMm} mm\r\nGAP ${o.gapMm} mm,0 mm\r\nDIRECTION ${o.flip ? 0 : 1},0\r\nREFERENCE 0,0\r\nOFFSET 0 mm\r\nSET TEAR ON\r\n`),
  ];
  for (const l of labels) {
    const copies = Math.max(1, Math.min(Math.trunc(l.copies), 999));
    const { widthBytes, data } = tsplBitmap(l.img);
    parts.push(ascii(`CLS\r\nBITMAP 0,0,${widthBytes},${l.img.height},0,`), data, ascii(`\r\nPRINT 1,${copies}\r\n`));
  }
  return concat(parts);
}
