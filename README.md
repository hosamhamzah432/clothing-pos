# Clothing POS

Offline-first point-of-sale desktop app for a clothing store, in English and Arabic.

- Architecture, data model and build phases: [ARCHITECTURE.md](ARCHITECTURE.md)

## Getting the app

Every push to `main` builds a Windows installer on GitHub Actions.
Open the **Actions** tab → latest **Build Windows installer** run → **Artifacts** → download
`Clothing-POS-Windows-Installer`, unzip it, and run `Clothing-POS-Setup-x.y.z.exe`.

The installer is not code-signed yet, so Windows SmartScreen may warn the first time:
choose **More info → Run anyway**.

## Development

Requires Node.js 22.

```bash
npm install
npm test          # unit tests (business rules, permissions, money math)
npm run typecheck
npm start         # build and open the app
npm run dist      # build the Windows installer into release/
```

Data is stored in `%APPDATA%/Clothing POS/data/` (`pos.db` plus `assets/`).

## Status

- [x] Phase 0 — architecture
- [x] Phase 1 — foundation: setup, sign-in with codes, staff, roles and permission matrix,
      usernames + PINs, approvals by username + PIN, a hidden view-only summary account, activity log, English/Arabic, themes, logo
- [x] Phase 2 — inventory: categories with 61 clothing icons, items with sizes and colors,
      in-store EAN-13 barcodes, receiving stock with average cost, stock adjustments and history,
      suppliers, CSV import/export, barcode label printing, barcode generation, stock counts (audits)
- [x] Phase 3 — checkout: till with product grid and scanner, quick sale buttons, discounts and
      price changes with approvals, sold-by rep, split payments (cash, card, CliQ, e-wallet, store
      credit), hold/resume, returns and exchanges, cancel sale, shifts with X/Z reports and cash in/out
- [x] Phase 4 — printing: receipts on 80/58 mm thermal printers (Windows driver, network IP, or
      direct ESC/POS), Arabic printed as an image so it always shapes correctly, receipt designer
      with live preview, cash drawer, reprints, return slips with store credit codes, X/Z reports, PDF
- [x] Phase 5 — reports & expenses: sales reports for any period (today to a year, or custom dates)
  with profit, payment methods, staff, categories, best sellers and busy hours; stock value;
  PDF, Excel and CSV downloads; expenses by type, paid from the till or elsewhere
- [x] Phase 6 — discrepancy checks: cash short/over by shift, cancelled sales, discounts over the
  limit, prices lowered by hand, late returns, reprints, drawer opens, stock losses, wrong-code and
  duress alarms; per-person summary; mark as checked; PDF/Excel/CSV (stock counts moved into phase 2)
- [x] Phase 7 — backups: automatic (daily, at shift close, on closing the app) to Documents\Clothing POS
  Backups and to a chosen USB/external drive whenever it's plugged in; optional password (AES-256-GCM);
  verified restore with a safety copy first
- [x] Phase 8 — phone access: the till serves a phone page over HTTPS (self-signed certificate) on the
  shop network; phones pair once with a QR code, then sign in with their own code; read-only (today,
  reports, checks, stock); the summary account sees reduced sales and expenses only
- [ ] Phase 9 — polish & installer
