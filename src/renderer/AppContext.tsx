import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiArgs, ApiMethod, ApiReturn } from '../shared/api.ts';
import type { ApiErrorShape, AppStatus, Language } from '../shared/types.ts';
import { formatMoney, localizeDigits } from '../shared/money.ts';
import { ApiError, callRaw } from './api.ts';
import { applyDocumentLanguage, hasKey, translate, type MessageKey } from './i18n/i18n.ts';
import { applyTheme } from './theme/themes.ts';
import { ApprovalDialog } from './components/ApprovalDialog.tsx';
import { Toasts, type Toast } from './components/Toasts.tsx';

interface AppContextValue {
  status: AppStatus;
  setStatus(s: AppStatus): void;
  refresh(): Promise<void>;
  language: Language;
  setLanguage(l: Language): void;
  t(key: MessageKey, vars?: Record<string, string | number>): string;
  /** Formats fils for display. In privacy view the amount shown is scaled; stored data never is. */
  money(fils: number): string;
  /** Formats fils exactly as given: for figures the main process has already scaled (reports). */
  moneyExact(fils: number): string;
  /** Like moneyExact, with + on amounts above zero (differences). */
  moneySigned(fils: number): string;
  num(n: number | string): string;
  /** Calls the main process. Asks for an approval code when needed. Shows errors as toasts. */
  run<M extends ApiMethod>(method: M, args: ApiArgs<M>, opts?: { quiet?: boolean }): Promise<ApiReturn<M>>;
  toast(message: string, kind?: Toast['kind']): void;
  errorText(e: ApiErrorShape): string;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

interface PendingApproval {
  action: string;
  submit(code: string): Promise<ApiErrorShape | null>;
  cancel(): void;
}

export class Cancelled extends Error {}

export function AppProvider({ initial, children }: { initial: AppStatus; children: ReactNode }) {
  const [status, setStatusState] = useState(initial);
  const [languageOverride, setLanguageOverride] = useState<Language | null>(null);
  const [approval, setApprovalState] = useState<PendingApproval | null>(null);
  const approvalRef = useRef<PendingApproval | null>(null);
  const setApproval = useCallback((next: PendingApproval | null) => {
    const prev = approvalRef.current;
    // Only one approval can be on screen; an earlier request still waiting is cancelled first.
    if (next && prev && prev !== next) prev.cancel();
    approvalRef.current = next;
    setApprovalState(next);
  }, []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const sessionId = status.session?.id ?? null;

  // A new sign-in starts in that person's own language.
  useEffect(() => setLanguageOverride(null), [sessionId]);

  const language: Language = languageOverride ?? status.session?.language ?? status.settings.region.language;
  const digits = status.settings.region.digits;

  useEffect(() => applyDocumentLanguage(language), [language]);
  // Assaf Sport always wears its own colours; Hosam Fashion uses the theme chosen in Settings.
  const assaf = status.store === 'assaf';
  useEffect(() => {
    if (assaf) applyTheme('assaf', null);
    else applyTheme(status.settings.appearance.themeId === 'assaf' ? 'selvedge' : status.settings.appearance.themeId, status.settings.appearance.accent);
    document.documentElement.dataset.store = status.store;
    document.title = `${assaf ? 'Assaf Sport · عساف سبورت' : status.settings.store.name || 'Hosam Fashion'} — Clothing POS`;
  }, [assaf, status.store, status.settings.appearance.themeId, status.settings.appearance.accent, status.settings.store.name]);

  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => translate(language, key, vars, digits),
    [language, digits],
  );

  const toast = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    const id = ++toastId.current;
    setToasts((list) => [...list.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), 4500);
  }, []);

  const errorText = useCallback(
    (e: ApiErrorShape) => {
      if (e.code === 'locked') return t('error.locked', { seconds: Math.ceil((e.retryAfterMs ?? 0) / 1000) });
      const key = `error.${e.code}`;
      // Validation messages come from the main process in English; known codes are translated.
      return hasKey(key) ? t(key) : e.message;
    },
    [t],
  );

  const refresh = useCallback(async () => {
    const r = await callRaw('app.status', undefined);
    if (r.ok) setStatusState(r.data);
  }, []);

  const run = useCallback(
    async <M extends ApiMethod>(method: M, args: ApiArgs<M>, opts: { quiet?: boolean } = {}): Promise<ApiReturn<M>> => {
      const first = await callRaw(method, args);
      if (first.ok) return first.data;

      if (first.error.code === 'approval_required') {
        return new Promise<ApiReturn<M>>((resolve, reject) => {
          setApproval({
            action: first.error.action ?? '',
            async submit(code) {
              const retry = await callRaw(method, { ...(args as object), approvalCode: code } as unknown as ApiArgs<M>);
              if (retry.ok) {
                setApproval(null);
                resolve(retry.data);
                return null;
              }
              if (retry.error.code === 'approval_invalid' || retry.error.code === 'locked') return retry.error;
              setApproval(null);
              if (!opts.quiet) toast(errorText(retry.error), 'error');
              reject(new ApiError(retry.error));
              return null;
            },
            cancel() {
              setApproval(null);
              reject(new Cancelled());
            },
          });
        });
      }

      if (first.error.code === 'not_signed_in') await refresh();
      if (!opts.quiet) toast(errorText(first.error), 'error');
      throw new ApiError(first.error);
    },
    [errorText, refresh, toast, setApproval],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      status,
      setStatus: setStatusState,
      refresh,
      language,
      setLanguage: setLanguageOverride,
      t,
      money: (fils) => {
        const pct = status.session?.mode === 'privacy' ? status.privacyPct ?? 100 : 100;
        const shown = pct === 100 ? fils : Math.round((fils * pct) / 100);
        return formatMoney(shown, status.settings.region.currency, { language, digits });
      },
      moneyExact: (fils) => formatMoney(fils, status.settings.region.currency, { language, digits }),
      moneySigned: (fils) => formatMoney(fils, status.settings.region.currency, { language, digits, signed: true }),
      num: (n) => localizeDigits(String(n), digits),
      run,
      toast,
      errorText,
    }),
    [status, refresh, language, t, digits, run, toast, errorText],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {approval && (
        <ApprovalDialog
          actionLabel={hasKey(`actions.${approval.action}`) ? t(`actions.${approval.action}` as MessageKey) : approval.action}
          onSubmit={approval.submit}
          onCancel={approval.cancel}
        />
      )}
      <Toasts toasts={toasts} />
    </Ctx.Provider>
  );
}
