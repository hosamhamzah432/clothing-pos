// Draws barcodes as SVG for labels: EAN-13 for numeric retail codes, Code 128 (set B) otherwise.

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export const CODE128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export const EAN_TABLES = { L, G, R };

function ean13Check(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** Module pattern ("1" = bar) for a valid EAN-13, or null. UPC-A (12 digits) is drawn as EAN-13 with a leading 0. */
export function ean13Modules(code: string): string | null {
  const c = /^\d{12}$/.test(code) ? '0' + code : code;
  if (!/^\d{13}$/.test(c) || ean13Check(c.slice(0, 12)) !== Number(c[12])) return null;
  const parity = PARITY[Number(c[0])];
  let out = '101';
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[Number(c[i])];
  out += '01010';
  for (let i = 7; i <= 12; i++) out += R[Number(c[i])];
  return out + '101';
}

/** Module pattern for Code 128 set B (printable ASCII), or null. */
export function code128Modules(text: string): string | null {
  if (!/^[\x20-\x7E]{1,48}$/.test(text)) return null;
  const values = [104, ...[...text].map((ch) => ch.charCodeAt(0) - 32)];
  let check = 104;
  for (let i = 1; i < values.length; i++) check += values[i] * i;
  values.push(check % 103, 106);
  let out = '';
  for (const v of values) {
    const widths = CODE128[v];
    for (let i = 0; i < widths.length; i++) out += (i % 2 === 0 ? '1' : '0').repeat(Number(widths[i]));
  }
  return out;
}

/** An SVG barcode (bars only) scaled to the given box. Quiet zones are included. */
export function barcodeSvg(code: string, opts: { width: string; height: string }): string {
  const modules = ean13Modules(code) ?? code128Modules(code) ?? '';
  const quiet = 10;
  const total = modules.length + quiet * 2;
  let rects = '';
  let i = 0;
  while (i < modules.length) {
    if (modules[i] === '1') {
      let j = i;
      while (j < modules.length && modules[j] === '1') j++;
      rects += `<rect x="${i + quiet}" y="0" width="${j - i}" height="50"/>`;
      i = j;
    } else i++;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 50" width="${opts.width}" height="${opts.height}" preserveAspectRatio="none" shape-rendering="crispEdges">${rects}</svg>`;
}
