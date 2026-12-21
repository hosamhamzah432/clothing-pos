import { useCallback, useEffect, useState } from 'react';
import type { ActionKey } from '../../../shared/permissions.ts';
import type { Category, Movement, StockRow } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Icon } from '../../components/Icon.tsx';
import { CategoryBadge } from '../../components/ClothingGlyph.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { ItemEditor } from './ItemEditor.tsx';
import { ItemDetailsDialog } from './ItemDetails.tsx';
import type { LabelRequest } from './LabelsTab.tsx';
import { localName, variantLabel } from './names.ts';

const PAGE = 100;

export function ItemsTab({ can, onPrintLabels }: { can(a: ActionKey): boolean; onPrintLabels?(req: LabelRequest): void }) {
  const { t, run, language, money, num } = useApp();
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [lowStock, setLowStock] = useState(false);
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: StockRow[]; total: number; canSeeCost: boolean } | null>(null);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const [history, setHistory] = useState<StockRow | null>(null);
  const [details, setDetails] = useState<number | null>(null);
  const [sort, setSort] = useState<{ by: 'name' | 'qty' | 'sold' | 'price'; desc: boolean }>({ by: 'name', desc: false });
  const sortBy = (by: 'name' | 'qty' | 'sold' | 'price') => {
    setSort((cur) => (cur.by === by ? { by, desc: !cur.desc } : { by, desc: by !== 'name' }));
    setOffset(0);
  };
  const sortHead = (by: 'name' | 'qty' | 'sold' | 'price', label: string, num = true) => (
    <th className={num ? 'num' : ''} aria-sort={sort.by === by ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="th-sort" onClick={() => sortBy(by)}>
        {label}
        {sort.by === by && <span aria-hidden="true">{sort.desc ? ' ▾' : ' ▴'}</span>}
      </button>
    </th>
  );

  const load = useCallback(() => {
    run('inv.stock', { search: query, categoryId, lowStock, includeArchived: archived, limit: PAGE, offset, sort: sort.by, desc: sort.desc }).then(setData, () => setData({ rows: [], total: 0, canSeeCost: false }));
  }, [run, query, categoryId, lowStock, archived, offset, sort.by, sort.desc]);

  useEffect(load, [load]);
  useEffect(() => {
    run('inv.categories', {}).then(setCategories, () => setCategories([]));
  }, [run]);

  // Typing filters after a short pause; Enter (or a scanner) searches straight away.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(id);
  }, [search]);

  const catOf = (id: number) => categories.find((c) => c.id === id);
  const canEdit = can('product.edit') || can('product.create');
  const showOutside = can('storage.manage') || !!data?.rows.some((r) => r.qtyOutside > 0);

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={18} />
          <input
            className="input"
            type="search"
            placeholder={t('inv.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setQuery(search.trim());
                setOffset(0);
              }
            }}
            autoFocus
          />
        </div>
        <label className="check">
          <input type="checkbox" checked={lowStock} onChange={(e) => { setLowStock(e.target.checked); setOffset(0); }} />
          <span>{t('inv.lowStock')}</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={archived} onChange={(e) => { setArchived(e.target.checked); setOffset(0); }} />
          <span>{t('inv.showArchived')}</span>
        </label>
        <span className="toolbar-spacer" />
        {can('product.create') && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} />
            {t('inv.addItem')}
          </button>
        )}
      </div>

      {categories.length > 0 && (
        <div className="chips" role="tablist">
          <button type="button" role="tab" aria-selected={categoryId === null} className={categoryId === null ? 'chip on' : 'chip'} onClick={() => { setCategoryId(null); setOffset(0); }}>
            {t('inv.allCategories')}
          </button>
          {categories.filter((c) => !c.parentId).map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={categoryId === c.id} className={categoryId === c.id ? 'chip on' : 'chip'} onClick={() => { setCategoryId(c.id); setOffset(0); }}>
              <CategoryBadge iconKey={c.iconKey} color={c.color} size={22} />
              {localName(c, language)}
            </button>
          ))}
        </div>
      )}

      <div className="panel panel-wide panel-flush">
        {!data ? (
          <p className="muted pad">{t('common.loading')}</p>
        ) : data.rows.length === 0 ? (
          <p className="muted empty pad">{query || categoryId || lowStock ? t('inv.noMatch') : t('inv.noItems')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                {sortHead('name', t('inv.item'), false)}
                <th>{t('inv.size')} · {t('inv.color')}</th>
                <th>{t('inv.barcode')}</th>
                {sortHead('price', t('inv.price'))}
                {data.canSeeCost && <th className="num">{t('inv.cost')}</th>}
                {sortHead('qty', t('inv.qty'))}
                {sortHead('sold', t('hs.soldSince'))}
                {showOutside && <th className="num">{t('st.outside')}</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => {
                const first = i === 0 || data.rows[i - 1].productId !== r.productId;
                const cat = catOf(r.categoryId);
                const low = r.qtyOnHand <= r.reorderLevel;
                return (
                  <tr key={r.variantId} className={`${r.isActive ? '' : 'row-dim'} ${first ? 'row-group' : 'row-cont'}`}>
                    <td>
                      {first && (
                        <button type="button" className="item-cell" onClick={() => setDetails(r.productId)} title={t('hs.openDetails')}>
                          {cat && <CategoryBadge iconKey={cat.iconKey} color={cat.color} size={32} />}
                          <span>
                            <span className="strong">{localName(r, language)}</span>
                            <span className="muted small block">{[r.brand, r.type].filter(Boolean).join(' · ')}</span>
                          </span>
                        </button>
                      )}
                    </td>
                    <td>{variantLabel(r) || '—'}{!r.isActive && <span className="pill pill-sm">{t('inv.archived')}</span>}</td>
                    <td className="mono muted">{r.barcode}</td>
                    <td className="num">{money(r.priceFils)}</td>
                    {data.canSeeCost && <td className="num muted">{r.costFils === null ? '' : money(r.costFils)}</td>}
                    <td className="num">
                      <span className={low ? 'qty qty-low' : 'qty'}>{num(r.qtyOnHand)}</span>
                    </td>
                    <td className="num muted">{num(r.soldQty ?? 0)}</td>
                    {showOutside && <td className="num muted">{r.qtyOutside ? num(r.qtyOutside) : '—'}</td>}
                    <td className="row-actions-cell">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistory(r)}>{t('inv.history')}</button>
                      {can('stock.adjust') && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdjusting(r)}>{t('inv.adjust')}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {data && data.total > PAGE && (
        <div className="pager">
          <button type="button" className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('activity.newer')}</button>
          <span className="muted">{t('activity.page', { from: offset + 1, to: offset + data.rows.length, total: data.total })}</span>
          <button type="button" className="btn btn-sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>{t('activity.older')}</button>
        </div>
      )}

      {editing !== null && (
        <ItemEditor
          productId={editing === 'new' ? null : editing}
          categories={categories}
          canArchive={can('product.delete')}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {adjusting && <AdjustDialog row={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); load(); }} />}
      {history && <HistoryDialog row={history} onClose={() => setHistory(null)} />}
      {details !== null && (
        <ItemDetailsDialog
          productId={details}
          onClose={() => setDetails(null)}
          onEdit={canEdit ? () => { setEditing(details); setDetails(null); } : undefined}
          onPrintLabels={onPrintLabels}
        />
      )}
    </div>
  );
}

function AdjustDialog({ row, onClose, onDone }: { row: StockRow; onClose(): void; onDone(): void }) {
  const { t, run, language, num, toast } = useApp();
  const [reason, setReason] = useState<'adjust' | 'damaged' | 'lost'>('adjust');
  const [qty, setQty] = useState(String(row.qtyOnHand));
  const [note, setNote] = useState('');

  const save = async () => {
    const n = Number(qty);
    try {
      await run('inv.adjust', reason === 'adjust' ? { variantId: row.variantId, reason, newQty: n, note } : { variantId: row.variantId, reason, qty: n, note });
      toast(t('inv.adjusted'), 'success');
      onDone();
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <Modal
      title={t('inv.adjustTitle', { name: `${localName(row, language)} ${variantLabel(row)}` })}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></>}
    >
      <p className="muted">{t('inv.currentQty', { qty: num(row.qtyOnHand) })}</p>
      <Field label={t('inv.reason')}>
        <div className="segmented">
          {(['adjust', 'damaged', 'lost'] as const).map((r) => (
            <button key={r} type="button" className={reason === r ? 'on' : ''} onClick={() => { setReason(r); setQty(r === 'adjust' ? String(row.qtyOnHand) : '1'); }}>
              {t(r === 'adjust' ? 'inv.reasonAdjust' : r === 'damaged' ? 'inv.reasonDamaged' : 'inv.reasonLost')}
            </button>
          ))}
        </div>
      </Field>
      <Field label={reason === 'adjust' ? t('inv.newQty') : t('inv.removeQty')}>
        <input className="input input-num" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 6))} />
      </Field>
      <Field label={`${t('inv.note')} (${t('common.optional')})`}>
        <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function HistoryDialog({ row, onClose }: { row: StockRow; onClose(): void }) {
  const { t, run, language, num } = useApp();
  const [moves, setMoves] = useState<Movement[] | null>(null);
  useEffect(() => {
    run('inv.movements', { variantId: row.variantId }).then(setMoves, () => setMoves([]));
  }, [run, row.variantId]);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  return (
    <Modal title={t('inv.historyTitle', { name: `${localName(row, language)} ${variantLabel(row)}` })} size="lg" onClose={onClose}>
      {!moves ? (
        <p className="muted">{t('common.loading')}</p>
      ) : moves.length === 0 ? (
        <p className="muted">{t('inv.noHistory')}</p>
      ) : (
        <table className="table table-dense">
          <thead>
            <tr>
              <th>{t('inv.when')}</th>
              <th>{t('st.where')}</th>
              <th>{t('inv.reason')}</th>
              <th className="num">{t('inv.change')}</th>
              <th className="num">{t('inv.after')}</th>
              <th>{t('inv.by')}</th>
              <th>{t('inv.note')}</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id}>
                <td className="nowrap muted">{num(new Date(m.at).toLocaleString(locale))}</td>
                <td>{m.location === 'outside' ? t('st.outside') : t('st.store')}</td>
                <td>{m.refType === 'outside_storage' ? t('reason.from_storage') : t(`reason.${m.reason}` as MessageKey)}</td>
                <td className={`num strong ${m.qtyChange > 0 ? 'pos' : 'neg'}`}>{num(m.qtyChange > 0 ? `+${m.qtyChange}` : m.qtyChange)}</td>
                <td className="num">{num(m.qtyAfter)}</td>
                <td>{m.userName ?? ''}{m.approverName ? ` (${m.approverName})` : ''}</td>
                <td className="muted">{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
