import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ApiArgs, ApiMethod, ApiReturn, ReportAccessInfo } from '../../shared/api.ts';
import type { AppStatus, ApiErrorShape, ApiResult, Language } from '../../shared/types.ts';
import type { PhoneToday } from '../../shared/phone.ts';
import type { ChecksReport } from '../../shared/checks.ts';
import type { StockRow } from '../../shared/inventory.ts';
import { dayOf, presetRange, type DateRange, type SalesReport } from '../../shared/reports.ts';
import { axisLabel, flagText, formatDay, formatMonthName, formatRange } from '../../shared/reportDoc.ts';
import { formatMoney, localizeDigits } from '../../shared/money.ts';
import { applyDocumentLanguage, translate, type MessageKey } from '../i18n/i18n.ts';
import { applyTheme } from '../theme/themes.ts';
import { BarChart, type Bar } from '../screens/reports/BarChart.tsx';

// ---- talking to the till --------------------------------------------------

class PhoneError extends Error {
  readonly shape: ApiErrorShape;
  constructor(shape: ApiErrorShape) {
    super(shape.message);
    this.shape = shape;
  }
}

async function call<M extends ApiMethod>(method: M, args: ApiArgs<M>): Promise<ApiReturn<M>> {
  let r: ApiResult<ApiReturn<M>>;
  try {
    const res = await fetch('/api', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-HFPOS': '1' },
      body: JSON.stringify({ method, args }),
    });
    r = (await res.json()) as ApiResult<ApiReturn<M>>;
  } catch {
    throw new PhoneError({ code: 'internal', message: 'offline' });
  }
  if (!r.ok) throw new PhoneError(r.error);
  return r.data;
}

// ---- context ---------------------------------------------------------------

interface Ctx {
  status: AppStatus;
  language: Language;
  setLanguage(l: Language): void;
  t(key: MessageKey, vars?: Record<string, string | number>): string;
  money(fils: number): string;
  num(n: number | string): string;
  signOut(): void;
  /** Runs a call; when the till says the sign-in has ended, goes back to the code screen. */
  run<M extends ApiMethod>(method: M, args: ApiArgs<M>): Promise<ApiReturn<M>>;
}
const PhoneCtx = createContext<Ctx | null>(null);
const usePhone = () => useContext(PhoneCtx)!;

type Stage = { kind: 'loading' } | { kind: 'unpaired' } | { kind: 'offline' } | { kind: 'ready'; status: AppStatus };

function storedLanguage(): Language | null {
  try {
    const v = localStorage.getItem('hfpos.lang');
    return v === 'ar' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

export function PhoneApp() {
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [language, setLang] = useState<Language>(storedLanguage() ?? 'en');

  const load = useCallback(async () => {
    try {
      const status = await call('app.status', undefined);
      applyTheme(status.settings.appearance.themeId, status.settings.appearance.accent);
      if (!storedLanguage()) setLang(status.session?.language ?? status.settings.region.language);
      setStage({ kind: 'ready', status });
    } catch (e) {
      setStage(e instanceof PhoneError && e.shape.code === 'not_paired' ? { kind: 'unpaired' } : { kind: 'offline' });
    }
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    applyDocumentLanguage(language);
    document.title = stage.kind === 'ready' ? (language === 'ar' ? stage.status.settings.store.nameAr : stage.status.settings.store.name) || 'Shop' : 'Shop';
  }, [language, stage]);

  const t = useCallback((key: MessageKey, vars?: Record<string, string | number>) => {
    const digits = stage.kind === 'ready' ? stage.status.settings.region.digits : 'western';
    return translate(language, key, vars ?? {}, digits);
  }, [language, stage]);

  if (stage.kind === 'loading') return <div className="ph-center"><span className="ph-spinner" aria-label="…" /></div>;
  if (stage.kind === 'unpaired' || stage.kind === 'offline') {
    return (
      <div className="ph-center ph-message">
        <h1>{stage.kind === 'unpaired' ? t('ph.unpaired') : t('ph.offline')}</h1>
        <p>{stage.kind === 'unpaired' ? t('ph.unpairedText') : t('ph.offlineText')}</p>
        <button type="button" className="ph-btn" onClick={() => void load()}>{t('ph.tryAgain')}</button>
      </div>
    );
  }
  return (
    <Provider status={stage.status} language={language} setLanguage={(l) => { setLang(l); try { localStorage.setItem('hfpos.lang', l); } catch { /* private mode */ } }} onStatus={(s) => setStage({ kind: 'ready', status: s })} reload={load} t={t} />
  );
}

function Provider({ status, language, setLanguage, onStatus, reload, t }: {
  status: AppStatus;
  language: Language;
  setLanguage(l: Language): void;
  onStatus(s: AppStatus): void;
  reload(): Promise<void>;
  t: Ctx['t'];
}) {
  const digits = status.settings.region.digits;
  const value = useMemo<Ctx>(() => ({
    status,
    language,
    setLanguage,
    t,
    // Figures arrive ready to show (the till reduces them itself in privacy view).
    money: (fils) => formatMoney(fils, status.settings.region.currency, { language, digits }),
    num: (n) => localizeDigits(typeof n === 'number' ? n.toLocaleString('en-US') : n, digits),
    signOut: () => void call('auth.logout', undefined).then(onStatus, () => reload()),
    run: async (method, args) => {
      try {
        return await call(method, args);
      } catch (e) {
        if (e instanceof PhoneError && (e.shape.code === 'not_signed_in' || e.shape.code === 'not_paired')) void reload();
        throw e;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [status, language, t]);
  return <PhoneCtx.Provider value={value}>{status.session ? <Main /> : <SignIn onStatus={onStatus} />}</PhoneCtx.Provider>;
}

// ---- sign in -----------------------------------------------------------------

function StoreName() {
  const { status, language } = usePhone();
  const name = (language === 'ar' ? status.settings.store.nameAr : status.settings.store.name) || status.settings.store.name;
  return (
    <div className="ph-store">
      {status.logoDataUrl ? <img src={status.logoDataUrl} alt="" /> : <span aria-hidden="true">{name.trim().charAt(0)}</span>}
      <strong>{name}</strong>
    </div>
  );
}

function storedPerson(): number | null {
  try {
    const v = Number(localStorage.getItem('hfpos.person'));
    return Number.isSafeInteger(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function SignIn({ onStatus }: { onStatus(s: AppStatus): void }) {
  const { t, language, setLanguage, num } = usePhone();
  const [people, setPeople] = useState<{ id: number; name: string }[] | null>(null);
  const [person, setPerson] = useState<number | null>(storedPerson());
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call('phone.people', undefined).then(
      (list) => {
        setPeople(list);
        // Remembered from last time, if still on the list; one person on the list is picked for them.
        setPerson((p) => (list.some((x) => x.id === p) ? p : list.length === 1 ? list[0].id : null));
      },
      () => setPeople([]),
    );
  }, []);
  const choose = (id: number | null) => {
    setPerson(id);
    setCode('');
    setError(null);
    try {
      if (id) localStorage.setItem('hfpos.person', String(id));
    } catch {
      /* private mode */
    }
  };
  const submit = async (c = code) => {
    if (c.length < 6 || busy || person === null) return;
    setBusy(true);
    setError(null);
    try {
      onStatus(await call('auth.phoneLogin', { userId: person, pin: c }));
    } catch (e) {
      const code = e instanceof PhoneError ? e.shape.code : 'internal';
      setError(code === 'invalid_code' ? t('ph.wrongPin') : code === 'locked' ? t('ph.locked') : code === 'not_paired' ? t('ph.unpaired') : t('ph.offlineText'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const press = (k: string) => {
    if (k === 'del') return setCode((c) => c.slice(0, -1));
    if (k === 'ok') return void submit();
    setCode((c) => (c.length < 8 ? c + k : c));
  };
  const name = people?.find((p) => p.id === person)?.name;
  return (
    <div className="ph-signin">
      <header className="ph-signin-top">
        <StoreName />
        <button type="button" className="ph-link" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>{language === 'ar' ? 'English' : 'عربي'}</button>
      </header>
      <div className="ph-signin-body">
        {people === null ? (
          <span className="ph-spinner" aria-label="…" />
        ) : people.length === 0 ? (
          <p className="ph-pin-hint">{t('ph.noPeople')}</p>
        ) : person === null || !name ? (
          <>
            <h1>{t('ph.whoAreYou')}</h1>
            <div className="ph-people">
              {people.map((p) => <button key={p.id} type="button" onClick={() => choose(p.id)}>{p.name}</button>)}
            </div>
          </>
        ) : (
          <>
            <h1>{t('ph.pinFor', { name })}</h1>
            <div className="ph-dots" aria-label={t('ph.enterPin')} aria-live="polite">
              {Array.from({ length: Math.max(6, code.length) }, (_, i) => <span key={i} className={i < code.length ? 'on' : ''} />)}
            </div>
            <p className="ph-error" role="alert">{error ?? ''}</p>
            <div className="ph-pad" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map((k) => (
                <button
                  key={k}
                  type="button"
                  className={k === 'ok' ? 'ph-key ph-key-ok' : 'ph-key'}
                  disabled={busy || (k === 'ok' && code.length < 6)}
                  onClick={() => press(k)}
                  aria-label={k === 'del' ? t('ph.delete') : k === 'ok' ? t('ph.signIn') : k}
                >
                  {k === 'del' ? '⌫' : k === 'ok' ? '→' : num(k)}
                </button>
              ))}
            </div>
            {people.length > 1 && <button type="button" className="ph-link" onClick={() => choose(null)}>{t('ph.notYou', { name })}</button>}
          </>
        )}
        <p className="ph-pin-hint">{t('ph.pinHint')}</p>
      </div>
    </div>
  );
}

// ---- main ----------------------------------------------------------------------

type Tab = 'today' | 'reports' | 'checks' | 'stock';

/** Signs the phone out after the till's idle time without a touch (automatic refreshes don't count). */
function useIdleSignOut(minutes: number, signOut: () => void) {
  useEffect(() => {
    let last = Date.now();
    const touch = () => (last = Date.now());
    const check = () => {
      if (Date.now() - last > minutes * 60_000) signOut();
    };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    document.addEventListener('visibilitychange', check);
    const id = window.setInterval(check, 15_000);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(id);
    };
  }, [minutes, signOut]);
}

function Main() {
  const { t, status, signOut, language, setLanguage, run } = usePhone();
  const [tab, setTab] = useState<Tab>('today');
  const [menu, setMenu] = useState(false);
  useIdleSignOut(Math.max(1, status.settings.security.idleLockMinutes || 5), signOut);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.ph-menu')) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const [access, setAccess] = useState<ReportAccessInfo | null>(null);
  useEffect(() => {
    run('report.access', undefined).then(setAccess, () => setAccess(null));
  }, [run]);
  const tabs: { id: Tab; label: MessageKey; icon: string }[] = [
    { id: 'today', label: 'ph.today', icon: 'M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z' },
    ...(access?.sales === 'allowed' ? [{ id: 'reports' as Tab, label: 'nav.reports' as MessageKey, icon: 'M4 19h16M7 16V9m5 7V5m5 11v-4' }] : []),
    ...(access?.checks === 'allowed' ? [{ id: 'checks' as Tab, label: 'chk.tab' as MessageKey, icon: 'M12 4 2.8 19.5h18.4L12 4Zm0 6v4.5m0 2.5h.01' }] : []),
    ...(access?.items === 'allowed' ? [{ id: 'stock' as Tab, label: 'ph.stock' as MessageKey, icon: 'M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9' }] : []),
  ];
  return (
    <div className="ph-app">
      <header className="ph-top">
        <StoreName />
        <div className="ph-menu">
          <button type="button" className="ph-menu-btn" aria-expanded={menu} aria-label={t('ph.menu')} onClick={() => setMenu(!menu)}>{status.session!.userName}</button>
          {menu && (
            <div className="ph-menu-pop">
              <button type="button" onClick={() => { setLanguage(language === 'ar' ? 'en' : 'ar'); setMenu(false); }}>{language === 'ar' ? 'English' : 'عربي'}</button>
              <button type="button" onClick={() => { setMenu(false); signOut(); }}>{t('ph.signOut')}</button>
            </div>
          )}
        </div>
      </header>
      <main className="ph-main">
        {tab === 'today' && <Today />}
        {tab === 'reports' && <Reports />}
        {tab === 'checks' && <Checks />}
        {tab === 'stock' && <Stock />}
      </main>
      <nav className="ph-tabs" aria-label={t('ph.menu')}>
        {tabs.map((x) => (
          <button key={x.id} type="button" className={tab === x.id ? 'on' : ''} aria-current={tab === x.id ? 'page' : undefined} onClick={() => setTab(x.id)}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={x.icon} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span>{t(x.label)}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function useLoad<T>(fn: () => Promise<T>, deps: unknown[], everyMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => {
    let live = true;
    setBusy(true);
    fn().then(
      (d) => live && (setData(d), setFailed(false), setBusy(false)),
      () => live && (setFailed(true), setBusy(false)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    let stop = reload();
    if (!everyMs) return stop;
    const again = () => {
      stop();
      stop = reload();
    };
    const id = window.setInterval(() => document.visibilityState === 'visible' && again(), everyMs);
    // Back from the lock screen or another app: fresh figures straight away.
    const onVisible = () => document.visibilityState === 'visible' && again();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload, everyMs]);
  return { data, failed, busy, reload };
}

const when = (iso: string, language: Language, num: (s: string) => string) =>
  num(new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)));

function Today() {
  const { t, run, money, num, language } = usePhone();
  const { data: d, failed, busy, reload } = useLoad<PhoneToday>(() => run('phone.today', undefined), [run], 30_000);
  if (!d) return failed ? <Problem onRetry={reload} /> : <Loading />;
  const diff = d.yesterdaySoFarFils > 0 ? Math.round(((d.netFils - d.yesterdaySoFarFils) * 100) / d.yesterdaySoFarFils) : null;
  return (
    <div className="ph-stack">
      <section className="ph-hero">
        <span>{t('ph.netToday')}</span>
        <strong>{money(d.netFils)}</strong>
        {diff !== null && (
          <em className={diff >= 0 ? 'up' : 'down'}>{t(diff >= 0 ? 'ph.vsYesterdayUp' : 'ph.vsYesterdayDown', { pct: num(String(Math.abs(diff))) })}</em>
        )}
        <button type="button" className="ph-refresh" onClick={reload} disabled={busy} aria-label={t('ph.refresh')}>↻</button>
      </section>
      <div className="ph-kpis">
        <div><span>{t('rpt.salesCount')}</span><strong>{num(d.salesCount)}</strong></div>
        <div><span>{t('rpt.avgSale')}</span><strong>{money(d.avgSaleFils)}</strong></div>
        <div><span>{t('rpt.itemsSold')}</span><strong>{num(d.itemsSold)}</strong></div>
      </div>
      <section className="ph-card">
        <h2>{t('ph.shift')}</h2>
        {d.shift.open ? (
          <dl className="ph-rows">
            <div><dt>{t('ph.openSince')}</dt><dd>{when(d.shift.openedAt!, language, num)}{d.shift.openedBy ? ` · ${d.shift.openedBy}` : ''}</dd></div>
            {d.shift.expectedCashFils !== null && <div><dt>{t('ph.cashInDrawer')}</dt><dd>{money(d.shift.expectedCashFils)}</dd></div>}
          </dl>
        ) : (
          <p className="ph-muted">{t('ph.noShift')}</p>
        )}
      </section>
      {d.byMethod.length > 0 && (
        <section className="ph-card">
          <h2>{t('rpt.byMethod')}</h2>
          <dl className="ph-rows">
            {d.byMethod.map((m) => <div key={m.method}><dt>{t(`pay.method.${m.method}` as MessageKey)}</dt><dd>{money(m.amountFils)}</dd></div>)}
          </dl>
        </section>
      )}
      {d.recent.length > 0 && (
        <section className="ph-card">
          <h2>{t('ph.latest')}</h2>
          <ul className="ph-list">
            {d.recent.map((r) => (
              <li key={r.receiptNo} className={r.status === 'voided' ? 'voided' : ''}>
                <span className="ph-list-main">
                  <strong>#{num(String(r.receiptNo))}</strong>
                  <small>{when(r.at, language, num)} · {r.rep} · {t('ph.pieces', { n: num(r.items) })}{r.status === 'voided' ? ` · ${t('ph.cancelled')}` : ''}</small>
                </span>
                <span className="ph-amount">{money(r.totalFils)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const PHONE_PRESETS = ['today', 'yesterday', 'this_week', 'this_month', 'last_month', 'this_year'] as const;
const PRESET_KEY: Record<(typeof PHONE_PRESETS)[number], MessageKey> = {
  today: 'rpt.p.today',
  yesterday: 'rpt.p.yesterday',
  this_week: 'rpt.p.thisWeek',
  this_month: 'rpt.p.thisMonth',
  last_month: 'rpt.p.lastMonth',
  this_year: 'rpt.p.thisYear',
};

function usePeriodChips(initial: (typeof PHONE_PRESETS)[number]) {
  const { status } = usePhone();
  const [preset, setPreset] = useState(initial);
  // "Today" moves on at midnight even if the page stayed open.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    const check = () => setToday(dayOf(new Date()));
    document.addEventListener('visibilitychange', check);
    const id = window.setInterval(check, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(id);
    };
  }, []);
  const range: DateRange = useMemo(() => presetRange(preset, new Date(), status.settings.region.weekStart ?? 6), [preset, status, today]);
  return { preset, setPreset, range };
}

function Chips({ value, onChange }: { value: (typeof PHONE_PRESETS)[number]; onChange(v: (typeof PHONE_PRESETS)[number]): void }) {
  const { t } = usePhone();
  return (
    <div className="ph-chips" role="group">
      {PHONE_PRESETS.map((p) => (
        <button key={p} type="button" className={p === value ? 'on' : ''} aria-pressed={p === value} onClick={() => onChange(p)}>{t(PRESET_KEY[p])}</button>
      ))}
    </div>
  );
}

function Reports() {
  const { t, run, money, num, language, status } = usePhone();
  const { preset, setPreset, range } = usePeriodChips('this_month');
  const digits = status.settings.region.digits;
  const { data: r, failed, reload } = useLoad<SalesReport>(() => run('report.sales', { range }), [run, range.from, range.to]);
  const ctx = { language, digits } as const;
  const bars: Bar[] = useMemo(() => {
    if (!r) return [];
    const byDay = r.granularity === 'day';
    return r.series.map((p) => ({
      key: p.key,
      tick: byDay ? localizeDigits(String(Number(p.key.slice(8))), digits) : formatMonthName(p.key, ctx),
      value: p.netFils,
      tip: [formatDay(byDay ? p.key : `${p.key}-00`, ctx, byDay), money(p.netFils), `${t('rpt.salesCount')}: ${num(p.salesCount)}`],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, language]);
  const name = (x: { nameEn: string; nameAr: string }) => (language === 'ar' ? x.nameAr || x.nameEn : x.nameEn || x.nameAr) || t('rpt.uncategorized');
  return (
    <div className="ph-stack">
      <Chips value={preset} onChange={setPreset} />
      <p className="ph-range">{formatRange(range, ctx)}</p>
      {!r ? (failed ? <Problem onRetry={reload} /> : <Loading />) : (
        <>
          <section className="ph-hero ph-hero-small">
            <span>{t('rpt.netSales')}</span>
            <strong>{money(r.summary.netFils)}</strong>
          </section>
          <div className="ph-kpis ph-kpis-2">
            <div><span>{t('rpt.salesCount')}</span><strong>{num(r.summary.salesCount)}</strong></div>
            <div><span>{t('rpt.avgSale')}</span><strong>{money(r.summary.avgSaleFils)}</strong></div>
            {r.summary.grossProfitFils !== null && <div><span>{t('rpt.grossProfit')}</span><strong>{money(r.summary.grossProfitFils)}</strong></div>}
            {r.summary.netProfitFils !== null && <div><span>{t('rpt.netProfit')}</span><strong className={r.summary.netProfitFils < 0 ? 'neg' : ''}>{money(r.summary.netProfitFils)}</strong></div>}
            <div><span>{t('rpt.refunds')}</span><strong>{money(r.summary.refundsFils)}</strong></div>
            <div><span>{t('rpt.discounts')}</span><strong>{money(r.summary.discountFils)}</strong></div>
          </div>
          {bars.length > 1 && (
            <section className="ph-card">
              <h2>{r.granularity === 'day' ? t('rpt.byDay') : t('rpt.byMonth')}</h2>
              <BarChart bars={bars} rtl={language === 'ar'} height={180} label={t('rpt.chartLabel')} maxTicks={7} formatAxis={(v, step) => axisLabel(v, step, digits)} />
            </section>
          )}
          {r.byMethod.length > 0 && (
            <section className="ph-card">
              <h2>{t('rpt.byMethod')}</h2>
              <dl className="ph-rows">{r.byMethod.map((m) => <div key={m.method}><dt>{t(`pay.method.${m.method}` as MessageKey)}</dt><dd>{money(m.salesFils - m.refundsFils)}</dd></div>)}</dl>
            </section>
          )}
          {r.byRep && r.byRep.length > 0 && (
            <section className="ph-card">
              <h2>{t('rpt.byRep')}</h2>
              <dl className="ph-rows">{r.byRep.map((x) => <div key={x.userId}><dt>{x.name} <small>({num(x.salesCount)})</small></dt><dd>{money(x.netFils)}</dd></div>)}</dl>
            </section>
          )}
          {r.byCategory.length > 0 && (
            <section className="ph-card">
              <h2>{t('rpt.byCategory')}</h2>
              <dl className="ph-rows">{r.byCategory.slice(0, 8).map((c) => <div key={String(c.categoryId)}><dt>{name(c)} <small>({num(c.qty)})</small></dt><dd>{money(c.netFils)}</dd></div>)}</dl>
            </section>
          )}
          {r.topItems.length > 0 && (
            <section className="ph-card">
              <h2>{t('rpt.topItems')}</h2>
              <ul className="ph-list">
                {r.topItems.slice(0, 10).map((i, k) => (
                  <li key={`${i.barcode}-${k}`}>
                    <span className="ph-list-main"><strong>{name(i)}</strong><small>{[i.size, i.color].filter(Boolean).join(' · ')} · {t('ph.pieces', { n: num(i.qty) })}</small></span>
                    <span className="ph-amount">{money(i.netFils)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Checks() {
  const { t, run, money, num, language, status } = usePhone();
  const { preset, setPreset, range } = usePeriodChips('this_week');
  const { data: r, failed, reload } = useLoad<ChecksReport>(() => run('checks.report', { range }), [run, range.from, range.to]);
  const ctx = { t: (k: string, v?: Record<string, string | number>) => t(k as MessageKey, v), language, digits: status.settings.region.digits, currency: status.settings.region.currency };
  const open = r ? r.flags.filter((f) => !f.review) : [];
  return (
    <div className="ph-stack">
      <Chips value={preset} onChange={setPreset} />
      {!r ? (failed ? <Problem onRetry={reload} /> : <Loading />) : (
        <>
          <div className="ph-kpis ph-kpis-2">
            <div className={r.summary.high > 0 ? 'alert' : ''}><span>{t('chk.toReview')}</span><strong>{num(r.summary.toReview)}</strong></div>
            <div><span>{t('chk.cashDiff')}</span><strong className={r.summary.cashDifferenceFils < 0 ? 'neg' : ''}>{money(r.summary.cashDifferenceFils)}</strong></div>
          </div>
          <section className="ph-card">
            <h2>{t('chk.flags')}</h2>
            {open.length === 0 ? (
              <p className="ph-muted">{r.flags.length ? t('chk.allChecked') : t('chk.nothing')}</p>
            ) : (
              <ul className="ph-list">
                {open.map((f) => {
                  const x = flagText(f, ctx);
                  return (
                    <li key={`${f.kind}:${f.refId}`}>
                      <span className="ph-list-main">
                        <strong><i className={`ph-sev ph-sev-${f.severity}`} aria-hidden="true" />{x.title}</strong>
                        <small>{x.text}{f.userName ? ` · ${f.userName}` : ''}</small>
                      </span>
                      {f.amountFils !== null && <span className={f.amountFils < 0 ? 'ph-amount neg' : 'ph-amount'}>{money(f.amountFils)}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="ph-muted ph-small">{t('ph.checkOnTill')}</p>
          </section>
        </>
      )}
    </div>
  );
}

function Stock() {
  const { t, run, money, num, language } = usePhone();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const id = window.setTimeout(() => setQuery(q.trim()), 300);
    return () => window.clearTimeout(id);
  }, [q]);
  const { data, failed, reload } = useLoad<{ rows: StockRow[]; total: number }>(
    () => (query ? run('inv.stock', { search: query, limit: 40 }) : run('inv.stock', { lowStock: true, limit: 40 })),
    [run, query],
  );
  return (
    <div className="ph-stack">
      <input className="ph-search" type="search" inputMode="search" placeholder={t('ph.searchStock')} value={q} onChange={(e) => setQ(e.target.value)} />
      {!query && <p className="ph-muted ph-small">{t('ph.lowStockHint')}</p>}
      {!data ? (failed ? <Problem onRetry={reload} /> : <Loading />) : data.rows.length === 0 ? (
        <p className="ph-muted">{query ? t('ph.noMatch') : t('ph.noLowStock')}</p>
      ) : (
        <ul className="ph-list ph-card">
          {data.rows.map((r) => (
            <li key={r.variantId}>
              <span className="ph-list-main">
                <strong>{language === 'ar' ? r.nameAr || r.nameEn : r.nameEn || r.nameAr}</strong>
                <small>{[r.size, r.color].filter(Boolean).join(' · ')} · {money(r.priceFils)}</small>
              </span>
              <span className={r.qtyOnHand <= r.reorderLevel ? 'ph-qty low' : 'ph-qty'}>{num(r.qtyOnHand)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Loading() {
  return <div className="ph-center ph-pad-y"><span className="ph-spinner" aria-label="…" /></div>;
}

function Problem({ onRetry }: { onRetry(): void }): ReactNode {
  const { t } = usePhone();
  return (
    <div className="ph-center ph-pad-y ph-message">
      <p>{t('ph.couldNotLoad')}</p>
      <button type="button" className="ph-btn" onClick={onRetry}>{t('ph.tryAgain')}</button>
    </div>
  );
}

