import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sends raw ESC/POS bytes to an installed Windows printer through the print spooler (RAW data
// type), the same way the printer's own utilities do. Uses PowerShell with a small Windows API
// call, so no extra software is needed. Used for opening the cash drawer and for "raw" printing.

const SCRIPT = String.raw`
param([string]$Printer, [string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] buf, int count, out int written);
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("Printer not found: " + printer);
    try {
      var di = new DOCINFO { pDocName = "Clothing POS", pDataType = "RAW" };
      if (StartDocPrinter(h, 1, di) == 0) throw new Exception("Could not start the print job.");
      StartPagePrinter(h);
      int written;
      if (!WritePrinter(h, data, data.Length, out written)) throw new Exception("Could not send data to the printer.");
      EndPagePrinter(h);
      EndDocPrinter(h);
    } finally { ClosePrinter(h); }
  }
}
"@
[RawPrint]::Send($Printer, [System.IO.File]::ReadAllBytes($File))
`;

export function sendRawToWindowsPrinter(printerName: string, data: Uint8Array): Promise<void> {
  if (process.platform !== 'win32') return Promise.reject(new Error('Raw printing to a Windows printer only works on Windows.'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clothing-pos-'));
  const script = path.join(dir, 'raw.ps1');
  const file = path.join(dir, 'job.bin');
  fs.writeFileSync(script, SCRIPT, 'utf8');
  fs.writeFileSync(file, data);
  return new Promise<void>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, printerName, file],
      { windowsHide: true, timeout: 20_000 },
      (err, _stdout, stderr) => {
        fs.rmSync(dir, { recursive: true, force: true });
        if (err) reject(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ') || 'The printer did not accept the job.'));
        else resolve();
      },
    );
  });
}
