import { useEffect, useState } from 'react';
import type { ActionKey, Level } from '../../../shared/permissions.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { StoreTab } from './StoreTab.tsx';
import { AppearanceTab } from './AppearanceTab.tsx';
import { UsersTab } from './UsersTab.tsx';
import { PermissionsTab } from './PermissionsTab.tsx';
import { SummaryAccountTab } from './SummaryAccountTab.tsx';
import { SecurityTab } from './SecurityTab.tsx';
import { ActivityTab } from './ActivityTab.tsx';
import { SalesTab } from './SalesTab.tsx';
import { PrinterTab } from './PrinterTab.tsx';
import { ReceiptDesignTab } from './ReceiptDesignTab.tsx';
import { BackupTab } from './BackupTab.tsx';
import { PhoneTab } from './PhoneTab.tsx';

type Tab = 'store' | 'sales' | 'printer' | 'receipt' | 'appearance' | 'users' | 'permissions' | 'special' | 'security' | 'backup' | 'phone' | 'activity';

const TABS: { id: Tab; label: MessageKey; actions: ActionKey[] }[] = [
  { id: 'store', label: 'settings.store', actions: ['settings.store'] },
  { id: 'sales', label: 'set.sales', actions: ['settings.store', 'settings.quick_buttons'] },
  { id: 'printer', label: 'set.printer', actions: ['hardware.configure', 'hardware.test_print'] },
  { id: 'receipt', label: 'rd.title', actions: ['settings.receipt'] },
  { id: 'appearance', label: 'settings.appearance', actions: ['settings.theme', 'settings.language'] },
  { id: 'users', label: 'settings.users', actions: ['user.manage'] },
  { id: 'permissions', label: 'settings.permissions', actions: ['permission.edit'] },
  { id: 'special', label: 'sum.tab', actions: ['special_codes.manage'] },
  { id: 'security', label: 'settings.security', actions: ['settings.store'] },
  { id: 'backup', label: 'bk.title', actions: ['backup.run', 'backup.configure', 'backup.restore'] },
  { id: 'phone', label: 'rm.title', actions: ['remote.configure', 'remote.view'] },
  { id: 'activity', label: 'settings.activity', actions: ['audit.view'] },
];

export function Settings() {
  const { t, run, status } = useApp();
  const [levels, setLevels] = useState<Record<string, Level> | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);

  useEffect(() => {
    void run('access.levels', { actions: TABS.flatMap((x) => x.actions) }).then(setLevels, () => setLevels({}));
  }, [run]);

  if (!levels) return <section className="page"><p className="muted">{t('common.loading')}</p></section>;
  // The summary account is Hosam Fashion's only.
  const visible = TABS.filter((x) => (x.id !== 'special' || status.store === 'hosam') && x.actions.some((a) => levels[a] && levels[a] !== 'denied'));
  const current = visible.find((x) => x.id === tab) ?? visible[0];

  if (!current) {
    return (
      <section className="page">
        <h1 className="page-title">{t('settings.title')}</h1>
        <p className="muted">{t('error.denied')}</p>
      </section>
    );
  }

  return (
    <section className="page page-settings">
      <h1 className="page-title">{t('settings.title')}</h1>
      <div className="settings-layout">
        <nav className="subnav" aria-label={t('settings.title')}>
          {visible.map((x) => (
            <button key={x.id} type="button" className={x.id === current.id ? 'subnav-item on' : 'subnav-item'} aria-current={x.id === current.id ? 'page' : undefined} onClick={() => setTab(x.id)}>
              {t(x.label)}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {current.id === 'store' && <StoreTab />}
          {current.id === 'sales' && <SalesTab />}
          {current.id === 'printer' && <PrinterTab canConfigure={levels['hardware.configure'] === 'allowed' || levels['hardware.configure'] === 'approval'} canTest={levels['hardware.test_print'] !== undefined && levels['hardware.test_print'] !== 'denied'} />}
          {current.id === 'receipt' && <ReceiptDesignTab />}
          {current.id === 'appearance' && <AppearanceTab />}
          {current.id === 'users' && <UsersTab />}
          {current.id === 'permissions' && <PermissionsTab />}
          {current.id === 'special' && <SummaryAccountTab />}
          {current.id === 'security' && <SecurityTab />}
          {current.id === 'backup' && (
            <BackupTab
              canRun={levels['backup.run'] !== undefined && levels['backup.run'] !== 'denied'}
              canConfigure={levels['backup.configure'] !== undefined && levels['backup.configure'] !== 'denied'}
              canRestore={levels['backup.restore'] !== undefined && levels['backup.restore'] !== 'denied'}
            />
          )}
          {current.id === 'phone' && <PhoneTab canConfigure={levels['remote.configure'] !== undefined && levels['remote.configure'] !== 'denied'} />}
          {current.id === 'activity' && <ActivityTab />}
        </div>
      </div>
    </section>
  );
}
