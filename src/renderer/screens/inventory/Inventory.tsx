import { useEffect, useState } from 'react';
import type { ActionKey, Level } from '../../../shared/permissions.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { ItemsTab } from './ItemsTab.tsx';
import { CategoriesTab } from './CategoriesTab.tsx';
import { ReceiveTab } from './ReceiveTab.tsx';
import { SuppliersTab } from './SuppliersTab.tsx';
import { ImportExportTab } from './ImportExportTab.tsx';
import { LabelsTab } from './LabelsTab.tsx';
import { CountTab } from './CountTab.tsx';
import { GeneratorTab } from './GeneratorTab.tsx';

type Tab = 'items' | 'categories' | 'receive' | 'count' | 'suppliers' | 'io' | 'labels' | 'generator';
const TABS: { id: Tab; label: MessageKey; actions: ActionKey[] | null }[] = [
  { id: 'items', label: 'inv.items', actions: null },
  { id: 'categories', label: 'inv.categories', actions: null },
  { id: 'receive', label: 'inv.receive', actions: ['stock.receive'] },
  { id: 'count', label: 'inv.count', actions: ['stock.count_start', 'stock.count_apply'] },
  { id: 'suppliers', label: 'inv.suppliers', actions: ['stock.receive'] },
  { id: 'labels', label: 'inv.labels', actions: ['barcode.print_labels'] },
  { id: 'generator', label: 'inv.generator', actions: ['barcode.print_labels'] },
  { id: 'io', label: 'inv.importExport', actions: ['inventory.import', 'inventory.export'] },
];

export const INVENTORY_ACTIONS: ActionKey[] = [
  'category.manage', 'product.create', 'product.edit', 'product.delete', 'stock.receive', 'stock.adjust',
  'barcode.print_labels', 'inventory.import', 'inventory.export', 'stock.count_start', 'stock.count_apply',
];

export function Inventory() {
  const { t, run } = useApp();
  const [levels, setLevels] = useState<Record<string, Level> | null>(null);
  const [tab, setTab] = useState<Tab>('items');

  useEffect(() => {
    run('access.levels', { actions: INVENTORY_ACTIONS }).then(setLevels, () => setLevels({}));
  }, [run]);

  if (!levels) return <section className="page"><p className="muted">{t('common.loading')}</p></section>;
  const can = (a: ActionKey) => levels[a] !== undefined && levels[a] !== 'denied';
  const visible = TABS.filter((x) => !x.actions || x.actions.some(can));

  return (
    <section className="page page-inventory">
      <header className="page-head">
        <h1 className="page-title">{t('inv.title')}</h1>
        <nav className="tabs" aria-label={t('inv.title')}>
          {visible.map((x) => (
            <button key={x.id} type="button" className={x.id === tab ? 'tab on' : 'tab'} aria-current={x.id === tab ? 'page' : undefined} onClick={() => setTab(x.id)}>
              {t(x.label)}
            </button>
          ))}
        </nav>
      </header>
      {tab === 'items' && <ItemsTab can={can} />}
      {tab === 'categories' && <CategoriesTab canManage={can('category.manage')} />}
      {tab === 'receive' && <ReceiveTab />}
      {tab === 'count' && <CountTab canStart={can('stock.count_start')} />}
      {tab === 'suppliers' && <SuppliersTab />}
      {tab === 'labels' && <LabelsTab />}
      {tab === 'generator' && <GeneratorTab canGenerate={can('product.create') || can('product.edit')} />}
      {tab === 'io' && <ImportExportTab canImport={can('inventory.import')} canExport={can('inventory.export')} />}
    </section>
  );
}
