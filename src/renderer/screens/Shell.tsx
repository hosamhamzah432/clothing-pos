import { useEffect, useState } from 'react';
import { useApp } from '../AppContext.tsx';
import { Icon } from '../components/Icon.tsx';
import { callRaw } from '../api.ts';
import { StoreMark } from './Login.tsx';
import { Reports } from './reports/Reports.tsx';
import { Expenses } from './expenses/Expenses.tsx';
import { Settings } from './settings/Settings.tsx';
import { Inventory } from './inventory/Inventory.tsx';
import { Sell } from './sell/Sell.tsx';
import type { MessageKey } from '../i18n/i18n.ts';
import { EXTERNAL_REMINDER_DAYS } from '../../shared/backup.ts';
import type { Level } from '../../shared/permissions.ts';
import { SummaryView } from './SummaryView.tsx';
import { ASSAF_LOGO, AssafButton, AssafMark, HosamButton } from './stores.tsx';
import { RETURN_EVENT } from './sell/returnRequest.ts';

type Page = 'sell' | 'inventory' | 'reports' | 'expenses' | 'settings';
const PAGES: { id: Page; label: MessageKey }[] = [
  { id: 'sell', label: 'nav.sell' },
  { id: 'inventory', label: 'nav.inventory' },
  { id: 'reports', label: 'nav.reports' },
  { id: 'expenses', label: 'nav.expenses' },
  { id: 'settings', label: 'nav.settings' },
];

/** Keeps the session alive while people use the till, and returns to sign-in when it locks. */
function useIdleLock() {
  const { refresh } = useApp();
  useEffect(() => {
    let last = 0;
    const touch = async () => {
      const r = await callRaw('session.touch', undefined);
      if (r.ok && !r.data.session) await refresh();
    };
    const onActivity = () => {
      const now = Date.now();
      if (now - last > 20_000) {
        last = now;
        void touch();
      }
    };
    window.addEventListener('pointerdown', onActivity);
    window.addEventListener('keydown', onActivity);
    // Checks whether the idle time has passed even when nobody touches the screen.
    const id = window.setInterval(async () => {
      const r = await callRaw('app.status', undefined);
      if (r.ok && !r.data.session) await refresh();
    }, 30_000);
    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.clearInterval(id);
    };
  }, [refresh]);
}

/** Once per sign-in, people who look after backups hear when the drive copy is getting old. */
function useBackupReminder(userId: number) {
  const { t, toast, num } = useApp();
  useEffect(() => {
    // Only the backup screen's people get an answer here; everyone else is refused quietly.
    void callRaw('backup.status', undefined).then((r) => {
      if (!r.ok || !r.data.externalDir) return;
      const last = r.data.lastExternal?.at;
      const days = last ? Math.floor((Date.now() - Date.parse(last)) / 86_400_000) : Infinity;
      if (days > EXTERNAL_REMINDER_DAYS) toast(last ? t('bk.remind', { days: num(days) }) : t('bk.remindNever'), 'error');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);
}

export function Shell() {
  const { t, status, setStatus, run, language, setLanguage } = useApp();
  const session = status.session!;
  const [page, setPage] = useState<Page>('sell');
  const [levels, setLevels] = useState<Record<string, Level>>({});
  useIdleLock();
  useBackupReminder(session.userId);
  // "Return items" on a receipt in Reports takes the person to the till.
  useEffect(() => {
    const go = () => setPage('sell');
    window.addEventListener(RETURN_EVENT, go);
    return () => window.removeEventListener(RETURN_EVENT, go);
  }, []);
  useEffect(() => {
    if (session.mode === 'privacy') return;
    void callRaw('access.levels', { actions: ['inventory.view', 'barcode.print_labels', 'storage.manage'] }).then((r) => r.ok && setLevels(r.data));
  }, [session.mode, session.userId]);

  // The hidden summary account sees its own screen and nothing else.
  if (session.mode === 'privacy') return <SummaryView />;
  const assaf = status.store === 'assaf';

  // The stock room is the owner's by default; it shows for anyone who may use part of it.
  const pages = PAGES.filter((p) => p.id !== 'inventory' || ['inventory.view', 'barcode.print_labels', 'storage.manage'].some((a) => levels[a] === 'allowed'));

  return (
    <div className="shell">
      <nav className="rail" aria-label={t('app.name')}>
        <div className="selvedge" aria-hidden="true" />
        {assaf ? <AssafMark /> : <StoreMark size="sm" />}
        <ul className="rail-nav">
          {pages.map((p) => (
            <li key={p.id}>
              <button type="button" className={page === p.id ? 'rail-item on' : 'rail-item'} aria-current={page === p.id ? 'page' : undefined} onClick={() => setPage(p.id)}>
                <Icon name={p.id} />
                <span>{t(p.label)}</span>
              </button>
            </li>
          ))}
        </ul>
        {!assaf && (
          <div className="rail-switch">
            <AssafButton variant="rail" />
          </div>
        )}
        <div className="rail-foot">
          {assaf && <HosamButton />}
          <div className="rail-user">
            <span className="rail-user-name">{session.userName}</span>
            <span className="rail-user-role">{language === 'ar' ? session.roleNameAr : session.roleNameEn}</span>
          </div>
          <button type="button" className="rail-item" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
            <Icon name="globe" />
            <span>{t('nav.switchLanguage')}</span>
          </button>
          <button type="button" className="rail-item" onClick={async () => setStatus(await run('auth.logout', undefined))}>
            <Icon name="lock" />
            <span>{t('nav.lock')}</span>
          </button>
        </div>
      </nav>
      <div className={assaf ? 'content content-assaf' : 'content'}>
        {/* Assaf Sport: its name and colours across the top of every page, so the shops can't be confused. */}
        {assaf && (
          <div className="assaf-band" role="note">
            <img src={ASSAF_LOGO} alt="" />
            <strong>ASSAF SPORT</strong>
            <span lang="ar" dir="rtl">عساف سبورت</span>
          </div>
        )}
        {/* The till stays open in the background so a sale in progress is kept while checking stock. */}
        <div className="page-keep" hidden={page !== 'sell'}>
          <Sell active={page === 'sell'} />
        </div>
        {page === 'inventory' && <Inventory />}
        {page === 'reports' && <Reports />}
        {page === 'expenses' && <Expenses />}
        {page === 'settings' && <Settings />}
      </div>
    </div>
  );
}
