import { useEffect, useState } from 'react';
import type { ActionKey, Level } from '../../../shared/permissions.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { ItemsTab } from './ItemsTab.tsx';
import { CategoriesTab } from './CategoriesTab.tsx';
import { ReceiveTab } from './ReceiveTab.tsx';
import { SuppliersTab } from './SuppliersTab.tsx';
import { ImportExportTab } from './ImportExportTab.tsx';
import { LabelsTab, type LabelRequest } from './LabelsTab.tsx';
import { CountTab } from './CountTab.tsx';
import { GeneratorTab } from './GeneratorTab.tsx';
import { StorageTab } from './StorageTab.tsx';

type Tab = 'items' | 'categories' | 'storage' | 'receive' | 'count' | 'suppliers' | 'io' | 'labels' | 'generator';
const TABS: { id: Tab; label: MessageKey; actions: ActionKey[] }[] = [
  { id: 'items', label: 'inv.items', actions: ['inventory.view'] },
  { id: 'categories', label: 'inv.categories', actions: ['inventory.view'] },
  { id: 'storage', label: 'st.tab', actions: ['storage.manage'] },
  { id: 'receive', label: 'inv.receive', actions: ['stock.receive'] },
  { id: 'count', label: 'inv.count', actions: ['stock.count_start', 'stock.count_apply'] },
  { id: 'suppliers', label: 'inv.suppliers', actions: ['stock.receive'] },
  { id: 'labels', label: 'inv.labels', actions: ['barcode.print_labels'] },
  { id: 'generator', label: 'inv.generator', actions: ['barcode.print_labels'] },
  { id: 'io', label: 'inv.importExport', actions: ['inventory.import', 'inventory.export'] },
];

export const INVENTORY_ACTIONS: ActionKey[] = [
  'inventory.view', 'storage.manage', 'category.manage', 'product.create', 'product.edit', 'product.delete', 'stock.receive', 'stock.adjust',
  'barcode.print_labels', 'inventory.import', 'inventory.export', 'stock.count_start', 'stock.count_apply',
];

export function Inventory() {
  const { t, run } = useApp();
  const [levels, setLevels] = useState<Record<string, Level> | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  // Labels handed over from receiving or the outside storage; a new hand-over starts a new list.
  const [labels, setLabels] = useState<{ key: number; items: LabelRequest } | null>(null);

  useEffect(() => {
    run('access.levels', { actions: INVENTORY_ACTIONS }).then(setLevels, () => setLevels({}));
  }, [run]);

  if (!levels) return <section className="page"><p className="muted">{t('common.loading')}</p></section>;
  const can = (a: ActionKey) => levels[a] !== undefined && levels[a] !== 'denied';
  // The stock room itself is the owner's by default; others may still have label printing.
  // Label printing browses the item list, so it needs the permission outright (not just with approval).
  const visible = TABS.filter((x) => x.actions.some((a) => (a === 'inventory.view' || a === 'barcode.print_labels' ? levels[a] === 'allowed' : can(a))));
  const current = visible.find((x) => x.id === tab)?.id ?? visible[0]?.id ?? null;
  const toLabels = can('barcode.print_labels')
    ? (items: LabelRequest) => {
        setLabels({ key: Date.now(), items });
        setTab('labels');
      }
    : undefined;
  if (!current) return <section className="page"><h1 className="page-title">{t('inv.title')}</h1><p className="muted">{t('error.denied')}</p></section>;

  return (
    <section className="page page-inventory">
      <header className="page-head">
        <h1 className="page-title">{t('inv.title')}</h1>
        <nav className="tabs" aria-label={t('inv.title')}>
          {visible.map((x) => (
            <button key={x.id} type="button" className={x.id === current ? 'tab on' : 'tab'} aria-current={x.id === current ? 'page' : undefined} onClick={() => setTab(x.id)}>
              {t(x.label)}
            </button>
          ))}
        </nav>
      </header>
      {current === 'items' && <ItemsTab can={can} onPrintLabels={toLabels} />}
      {current === 'categories' && <CategoriesTab canManage={can('category.manage')} />}
      {current === 'storage' && <StorageTab onPrintLabels={toLabels} />}
      {current === 'receive' && <ReceiveTab onPrintLabels={toLabels} />}
      {current === 'count' && <CountTab canStart={can('stock.count_start')} />}
      {current === 'suppliers' && <SuppliersTab />}
      {current === 'labels' && <LabelsTab key={labels?.key ?? 0} initial={labels?.items} />}
      {current === 'generator' && <GeneratorTab canGenerate={can('product.create') || can('product.edit')} />}
      {current === 'io' && <ImportExportTab canImport={can('inventory.import')} canExport={can('inventory.export')} />}
    </section>
  );
}
