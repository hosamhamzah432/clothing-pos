import { useEffect, useState } from 'react';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';

/** A4 sticker sheet (3 × 8), or one label per sticker on a label printer roll. */
export type LabelFormat = 'sheet' | 'roll';

export interface LabelSetup {
  format: LabelFormat;
  /** Label size on the roll, in mm. */
  widthMm: number;
  heightMm: number;
  /** The Windows printer labels go to; empty = ask with the Windows print window. */
  printer: string;
  /** direct: the program draws each label and sends it in the printer's own language (TSPL); driver: Windows draws it. */
  method: 'direct' | 'driver';
  /** Gap between labels on the roll, mm. */
  gapMm: number;
  /** Labels come out upside down: turn them round. */
  flip: boolean;
}

export const LABEL_PRESETS: [number, number][] = [[50, 30], [40, 30], [40, 25], [30, 20], [60, 40], [50, 25]];
export const MIN_LABEL_MM = 15;
export const MAX_LABEL_MM = 120;
const KEY = 'hfpos.labels';
const DEFAULT: LabelSetup = { format: 'roll', widthMm: 50, heightMm: 30, printer: '', method: 'direct', gapMm: 2, flip: false };

const okMm = (n: number) => Number.isFinite(n) && n >= MIN_LABEL_MM && n <= MAX_LABEL_MM;

function load(): LabelSetup {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<LabelSetup> | null;
    if (!raw) return DEFAULT;
    return {
      format: raw.format === 'sheet' ? 'sheet' : 'roll',
      widthMm: okMm(Number(raw.widthMm)) ? Number(raw.widthMm) : DEFAULT.widthMm,
      heightMm: okMm(Number(raw.heightMm)) ? Number(raw.heightMm) : DEFAULT.heightMm,
      printer: typeof raw.printer === 'string' ? raw.printer : '',
      method: raw.method === 'driver' ? 'driver' : 'direct',
      gapMm: Number.isFinite(Number(raw.gapMm)) && Number(raw.gapMm) >= 0 && Number(raw.gapMm) <= 10 ? Number(raw.gapMm) : 2,
      flip: Boolean(raw.flip),
    };
  } catch {
    return DEFAULT;
  }
}

/** The label printer, format and size, remembered on this computer and shared by both label screens. */
export function useLabelSetup() {
  const { run } = useApp();
  const [setup, setSetupState] = useState<LabelSetup>(load);
  const [printers, setPrinters] = useState<{ name: string; isDefault: boolean }[] | null>(null);

  useEffect(() => {
    run('labels.printers', {}, { quiet: true }).then(
      (list) => {
        setPrinters(list);
        // First time: pick the printer that looks like a label printer (e.g. "Xprinter XP-365B").
        setSetupState((s) => {
          if (s.printer && list.some((p) => p.name === s.printer)) return s;
          const guess = list.find((p) => /xprinter|label|xp-|zebra|tsc|godex|gprinter/i.test(p.name));
          return guess ? { ...s, printer: guess.name } : s;
        });
      },
      () => setPrinters([]),
    );
  }, [run]);

  const setSetup = (patch: Partial<LabelSetup>) =>
    setSetupState((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* nothing to remember it in */
      }
      return next;
    });

  const sizeOk = setup.format === 'sheet' || (okMm(setup.widthMm) && okMm(setup.heightMm));
  return { setup, setSetup, printers, sizeOk };
}

/** Printer, format and label size fields. Width and height are typed while kept valid on the side. */
export function LabelSetupFields({ setup, setSetup, printers }: ReturnType<typeof useLabelSetup>) {
  const { t, num } = useApp();
  const [w, setW] = useState(String(setup.widthMm));
  const [h, setH] = useState(String(setup.heightMm));
  const digits = (v: string) => v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '').slice(0, 3);
  const bad = (v: string) => !okMm(Number(v));
  const preset = (pw: number, ph: number) => {
    setW(String(pw));
    setH(String(ph));
    setSetup({ widthMm: pw, heightMm: ph });
  };

  return (
    <>
      <Field label={t('lbl.printer')} hint={t('lbl.printerHint')}>
        {printers && printers.length === 0 ? (
          <p className="form-error">{t('prn.noneFound')}</p>
        ) : (
          <select className="input" value={setup.printer} onChange={(e) => setSetup({ printer: e.target.value })}>
            <option value="">{t('lbl.askEachTime')}</option>
            {(printers ?? []).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        )}
      </Field>
      <Field label={t('lbl.format')}>
        <select className="input" value={setup.format} onChange={(e) => setSetup({ format: e.target.value === 'sheet' ? 'sheet' : 'roll' })}>
          <option value="roll">{t('lbl.roll')}</option>
          <option value="sheet">{t('lbl.sheet')}</option>
        </select>
      </Field>
      {setup.format === 'roll' && (
        <Field
          label={t('lbl.size')}
          hint={t('lbl.sizeHint', { min: num(MIN_LABEL_MM), max: num(MAX_LABEL_MM) })}
          error={bad(w) || bad(h) ? t('lbl.sizeRange', { min: num(MIN_LABEL_MM), max: num(MAX_LABEL_MM) }) : null}
        >
          <span className="inline-field label-size" dir="ltr">
            <input
              className="input input-num"
              inputMode="numeric"
              value={w}
              aria-label={t('lbl.width')}
              onChange={(e) => {
                const v = digits(e.target.value);
                setW(v);
                if (!bad(v)) setSetup({ widthMm: Number(v) });
              }}
            />
            <span>×</span>
            <input
              className="input input-num"
              inputMode="numeric"
              value={h}
              aria-label={t('lbl.height')}
              onChange={(e) => {
                const v = digits(e.target.value);
                setH(v);
                if (!bad(v)) setSetup({ heightMm: Number(v) });
              }}
            />
            <span>mm</span>
          </span>
          <span className="chips label-presets">
            {LABEL_PRESETS.map(([pw, ph]) => (
              <button
                key={`${pw}x${ph}`}
                type="button"
                className={setup.widthMm === pw && setup.heightMm === ph ? 'chip on' : 'chip'}
                onClick={() => preset(pw, ph)}
              >
                {num(pw)} × {num(ph)}
              </button>
            ))}
          </span>
        </Field>
      )}
      {setup.format === 'roll' && setup.printer && (
        <details className="label-advanced">
          <summary>{t('lbl.advanced')}</summary>
          <Field label={t('lbl.method')}>
            <select className="input" value={setup.method} onChange={(e) => setSetup({ method: e.target.value === 'driver' ? 'driver' : 'direct' })}>
              <option value="direct">{t('lbl.methodDirect')}</option>
              <option value="driver">{t('lbl.methodDriver')}</option>
            </select>
          </Field>
          {setup.method === 'direct' && (
            <>
              <Field label={t('lbl.gap')} hint={t('lbl.gapHint')}>
                <input className="input input-num" inputMode="decimal" dir="ltr" value={String(setup.gapMm)} onChange={(e) => {
                  const v = Number(e.target.value.replace(',', '.'));
                  if (Number.isFinite(v) && v >= 0 && v <= 10) setSetup({ gapMm: v });
                }} />
              </Field>
              <label className="check"><input type="checkbox" checked={setup.flip} onChange={(e) => setSetup({ flip: e.target.checked })} /><span>{t('lbl.flip')}</span></label>
            </>
          )}
        </details>
      )}
    </>
  );
}
