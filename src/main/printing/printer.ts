import { BrowserWindow, dialog } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PrintSettings } from '../../shared/receipt.ts';
import { printableWidthMm } from '../../shared/receipt.ts';
import { bgraToMono, concat, dotsWide, ESC_DRAWER, ESC_INIT, receiptJob, type MonoImage } from './escpos.ts';
import { sendToNetworkPrinter } from './network.ts';
import { sendRawToWindowsPrinter } from './windowsRaw.ts';
import { tsplJob, type LabelJobOptions } from './tspl.ts';

const CSS_PX_PER_MM = 96 / 25.4;

async function withPage<T>(html: string, opts: { widthPx: number; zoom: number; offscreen: boolean }, fn: (win: BrowserWindow) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clothing-pos-print-'));
  const file = path.join(dir, 'receipt.html');
  fs.writeFileSync(file, html, 'utf8');
  const win = new BrowserWindow({
    show: false,
    width: opts.widthPx,
    height: 400,
    useContentSize: true,
    webPreferences: { offscreen: opts.offscreen, sandbox: true, contextIsolation: true, javascript: true, zoomFactor: opts.zoom },
  });
  try {
    await win.loadFile(file);
    return await fn(win);
  } finally {
    win.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function pageHeightCss(win: BrowserWindow): Promise<number> {
  await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => 0) : 0');
  return Number(await win.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)')) || 400;
}

/** Renders the receipt at the printer's resolution and returns black-and-white dots. */
export async function renderToDots(html: string, paperWidthMm: number): Promise<MonoImage> {
  const dots = dotsWide(paperWidthMm);
  const zoom = dots / (printableWidthMm(paperWidthMm) * CSS_PX_PER_MM);
  return withPage(html, { widthPx: dots, zoom, offscreen: true }, async (win) => {
    // The printer's own margins are already outside the printable area: no page margin here.
    await win.webContents.insertCSS('html, body { margin: 0 !important; } body { padding-left: 0; padding-right: 0; }');
    const height = Math.ceil((await pageHeightCss(win)) * zoom);
    win.setContentSize(dots, Math.min(height, 20_000));
    await new Promise((r) => setTimeout(r, 150));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: dots, height: Math.min(height, 20_000) });
    const size = image.getSize();
    return bgraToMono(new Uint8Array(image.toBitmap()), size.width, size.height);
  });
}

/** Renders one label (its own HTML page) at the label printer's 203 dpi: 8 dots per mm. */
export async function renderLabel(html: string, widthMm: number, heightMm: number): Promise<MonoImage> {
  const w = Math.round(widthMm * 8);
  const h = Math.round(heightMm * 8);
  const zoom = 8 / CSS_PX_PER_MM;
  return withPage(html, { widthPx: w, zoom, offscreen: true }, async (win) => {
    await win.webContents.insertCSS('html, body { margin: 0 !important; overflow: hidden !important; }');
    await pageHeightCss(win);
    win.setContentSize(w, h);
    await new Promise((r) => setTimeout(r, 150));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    const size = image.getSize();
    return bgraToMono(new Uint8Array(image.toBitmap()), size.width, size.height);
  });
}

/** Prints labels straight to a label printer in its own language (TSPL), through the Windows spooler. */
export async function printLabelsDirect(printer: string, labels: { html: string; copies: number }[], o: LabelJobOptions): Promise<void> {
  const images: { img: MonoImage; copies: number }[] = [];
  for (const l of labels) images.push({ img: await renderLabel(l.html, o.widthMm, o.heightMm), copies: l.copies });
  await sendRawToWindowsPrinter(printer, tsplJob(images, o));
}

/** Prints through the Windows printer driver (any printer, including A4 printers). */
async function printWithDriver(html: string, s: PrintSettings): Promise<void> {
  const widthPx = Math.round(s.paperWidthMm * CSS_PX_PER_MM);
  await withPage(html, { widthPx, zoom: 1, offscreen: false }, async (win) => {
    const heightMicrons = Math.max(Math.ceil(((await pageHeightCss(win)) / CSS_PX_PER_MM) * 1000) + 2000, 50_000);
    await new Promise<void>((resolve, reject) => {
      win.webContents.print(
        {
          silent: true,
          deviceName: s.printerName || undefined,
          printBackground: true,
          copies: Math.max(1, Math.min(s.copies, 5)),
          margins: { marginType: 'none' },
          pageSize: { width: s.paperWidthMm * 1000, height: heightMicrons },
        },
        (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'The printer did not accept the job.'))),
      );
    });
  });
}

export async function printReceipt(html: string, s: PrintSettings, opts: { openDrawer: boolean }): Promise<void> {
  switch (s.transport) {
    case 'none':
      throw new Error('No printer is set up. Choose one in Settings > Printer.');
    case 'driver':
      await printWithDriver(html, s);
      // Printer drivers don't open the drawer, so the pulse is sent straight to the printer (RAW).
      if (opts.openDrawer) await openCashDrawer(s).catch(() => undefined);
      return;
    case 'network': {
      if (!s.host) throw new Error('Enter the printer’s IP address in Settings > Printer.');
      const viaPrinter = opts.openDrawer && !s.drawerPort;
      const job = receiptJob(await renderToDots(html, s.paperWidthMm), { copies: s.copies, cut: s.cut, drawer: viaPrinter });
      await sendToNetworkPrinter(s.host, s.port || 9100, job);
      if (opts.openDrawer && s.drawerPort) await openCashDrawer(s).catch(() => undefined);
      return;
    }
    case 'raw': {
      if (!s.printerName) throw new Error('Choose the printer in Settings > Printer.');
      const viaPrinter = opts.openDrawer && !s.drawerPort;
      const job = receiptJob(await renderToDots(html, s.paperWidthMm), { copies: s.copies, cut: s.cut, drawer: viaPrinter });
      await sendRawToWindowsPrinter(s.printerName, job);
      if (opts.openDrawer && s.drawerPort) await openCashDrawer(s).catch(() => undefined);
      return;
    }
  }
}

/**
 * Opens the cash drawer. A drawer plugged into the computer (COM port) gets the pulse there;
 * otherwise it goes to the receipt printer, whose drawer socket (RJ11) opens it.
 */
export async function openCashDrawer(s: PrintSettings): Promise<void> {
  const pulse = concat([ESC_INIT, ESC_DRAWER]);
  if (s.drawerPort) return sendToComPort(s.drawerPort, pulse);
  if (s.transport === 'network' && s.host) return sendToNetworkPrinter(s.host, s.port || 9100, pulse);
  if ((s.transport === 'driver' || s.transport === 'raw') && s.printerName) return sendRawToWindowsPrinter(s.printerName, pulse);
  throw new Error('No cash drawer is set up. Choose the printer it is plugged into, or its COM port, in Settings > Printer.');
}

/** Writes bytes to a serial (COM) port; USB cash drawers usually show up as one. */
async function sendToComPort(port: string, data: Uint8Array): Promise<void> {
  if (!/^COM\d{1,3}$/i.test(port)) throw new Error('The drawer port must look like COM3.');
  if (process.platform !== 'win32') throw new Error('COM ports work on Windows only.');
  const fh = await fs.promises.open(`\\\\.\\${port.toUpperCase()}`, 'r+');
  try {
    await fh.write(data);
  } finally {
    await fh.close();
  }
}

export async function listPrinters(win: BrowserWindow | null): Promise<{ name: string; isDefault: boolean }[]> {
  if (!win) return [];
  const printers = await win.webContents.getPrintersAsync();
  // Newer Electron versions report the default printer in options['is-default'].
  return printers.map((p) => {
    const info = p as unknown as { isDefault?: boolean; options?: Record<string, string> };
    return { name: p.name, isDefault: Boolean(info.isDefault) || info.options?.['is-default'] === 'true' };
  });
}

export async function saveReceiptPdf(parent: BrowserWindow | null, html: string, paperWidthMm: number, fileName: string): Promise<string | null> {
  const widthPx = Math.round(paperWidthMm * CSS_PX_PER_MM);
  return withPage(html, { widthPx, zoom: 1, offscreen: false }, async (win) => {
    const heightIn = (await pageHeightCss(win)) / 96 + 0.3;
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      pageSize: { width: paperWidthMm / 25.4, height: Math.max(heightIn, 2) },
    });
    const options = { defaultPath: fileName, filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, pdf);
    return result.filePath;
  });
}

/** An A4 report as a PDF, saved where the user chooses. The page sets its own size and margins. */
export async function saveReportPdf(parent: BrowserWindow | null, html: string, fileName: string): Promise<string | null> {
  return withPage(html, { widthPx: 794, zoom: 1, offscreen: false }, async (win) => {
    await pageHeightCss(win);
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#6F788C;text-align:center;font-family:Segoe UI,Tahoma,sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
    const options = { defaultPath: fileName, filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, pdf);
    return result.filePath;
  });
}
