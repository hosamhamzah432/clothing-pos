import { useEffect, useMemo, useState } from 'react';
import type { Category } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { CategoryBadge, ClothingGlyph } from '../../components/ClothingGlyph.tsx';
import { CLOTHING_ICONS } from '../../icons/clothing.ts';
import { localName } from './names.ts';

const COLORS = ['#23408E', '#2F6E6A', '#4E5D23', '#875A1C', '#8A2E4F', '#6A3D9A', '#C8363D', '#1F2A4D', '#5B6577', '#B4561F'];

interface Draft {
  id: number | null;
  parentId: number | null;
  nameEn: string;
  nameAr: string;
  iconKey: string;
  color: string;
  sortOrder: number;
}

export function CategoriesTab({ canManage }: { canManage: boolean }) {
  const { t, run, language, num, toast } = useApp();
  const [cats, setCats] = useState<Category[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    run('inv.categories', { includeArchived: canManage }).then(setCats, () => setCats([]));
  }, [run, canManage]);

  const save = async () => {
    if (!draft) return;
    try {
      setCats(await run('inv.saveCategory', draft));
      setDraft(null);
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const toggle = async (c: Category) => {
    if (c.isActive && !window.confirm(t('cat.archiveConfirm', { name: localName(c, language) }))) return;
    try {
      setCats(await run('inv.setCategoryActive', { id: c.id, active: !c.isActive }));
      setDraft(null);
    } catch {
      /* shown as a toast */
    }
  };

  if (!cats) return <p className="muted">{t('common.loading')}</p>;
  const top = cats.filter((c) => !c.parentId);
  const childrenOf = (id: number) => cats.filter((c) => c.parentId === id);

  const tile = (c: Category) => (
    <button key={c.id} type="button" className={c.isActive ? 'cat-tile' : 'cat-tile row-dim'} disabled={!canManage}
      onClick={() => setDraft({ id: c.id, parentId: c.parentId, nameEn: c.nameEn, nameAr: c.nameAr, iconKey: c.iconKey, color: c.color, sortOrder: c.sortOrder })}>
      <CategoryBadge iconKey={c.iconKey} color={c.color} size={52} />
      <span className="cat-tile-name">{localName(c, language)}</span>
      <span className="muted small">{c.isActive ? t('cat.items', { count: num(c.productCount) }) : t('inv.archived')}</span>
    </button>
  );

  return (
    <div className="stack">
      {canManage && (
        <div className="toolbar">
          <span className="toolbar-spacer" />
          <button type="button" className="btn btn-primary" onClick={() => setDraft({ id: null, parentId: null, nameEn: '', nameAr: '', iconKey: 'tshirt', color: COLORS[0], sortOrder: cats.length })}>
            <Icon name="plus" size={18} />
            {t('cat.add')}
          </button>
        </div>
      )}
      {cats.length === 0 ? (
        <p className="muted empty">{t('cat.empty')}</p>
      ) : (
        <div className="cat-grid">
          {top.map((c) => [tile(c), ...childrenOf(c.id).map((k) => <div key={`w${k.id}`} className="cat-child">{tile(k)}</div>)])}
        </div>
      )}

      {draft && (
        <CategoryDialog
          draft={draft}
          setDraft={setDraft}
          parents={top.filter((c) => c.id !== draft.id && c.isActive)}
          existing={cats.find((c) => c.id === draft.id) ?? null}
          onSave={save}
          onToggle={toggle}
        />
      )}
    </div>
  );
}

function CategoryDialog({ draft, setDraft, parents, existing, onSave, onToggle }: {
  draft: Draft;
  setDraft(d: Draft | null): void;
  parents: Category[];
  existing: Category | null;
  onSave(): void;
  onToggle(c: Category): void;
}) {
  const { t, language } = useApp();
  const [iconSearch, setIconSearch] = useState('');
  const icons = useMemo(() => {
    const q = iconSearch.trim().toLowerCase();
    return q ? CLOTHING_ICONS.filter((i) => i.en.toLowerCase().includes(q) || i.ar.includes(q)) : CLOTHING_ICONS;
  }, [iconSearch]);

  return (
    <Modal
      title={draft.id === null ? t('cat.add') : t('cat.edit')}
      size="lg"
      onClose={() => setDraft(null)}
      footer={
        <>
          {existing && (
            <button type="button" className="btn btn-ghost foot-start" onClick={() => onToggle(existing)}>
              {existing.isActive ? t('inv.archive') : t('inv.restore')}
            </button>
          )}
          <button type="button" className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={onSave}>{t('common.save')}</button>
        </>
      }
    >
      <div className="cat-editor">
        <div className="cat-preview">
          <CategoryBadge iconKey={draft.iconKey} color={draft.color} size={88} />
          <span className="strong">{localName(draft, language) || '—'}</span>
        </div>
        <div className="stack">
          <div className="grid-2">
            <Field label={t('cat.nameEn')}><input className="input" dir="ltr" value={draft.nameEn} onChange={(e) => setDraft({ ...draft, nameEn: e.target.value })} autoFocus /></Field>
            <Field label={t('cat.nameAr')}><input className="input" dir="rtl" value={draft.nameAr} onChange={(e) => setDraft({ ...draft, nameAr: e.target.value })} /></Field>
            <Field label={t('cat.parent')}>
              <select className="input" value={draft.parentId ?? ''} onChange={(e) => setDraft({ ...draft, parentId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('cat.noParent')}</option>
                {parents.map((p) => <option key={p.id} value={p.id}>{localName(p, language)}</option>)}
              </select>
            </Field>
            <Field label={t('cat.color')}>
              <div className="swatches">
                {COLORS.map((c) => (
                  <button key={c} type="button" className={draft.color === c ? 'swatch-btn on' : 'swatch-btn'} style={{ background: c }} aria-label={c} aria-pressed={draft.color === c} onClick={() => setDraft({ ...draft, color: c })} />
                ))}
                <input type="color" className="color-input color-input-sm" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value.toUpperCase() })} aria-label={t('cat.color')} />
              </div>
            </Field>
          </div>
        </div>
      </div>
      <Field label={t('cat.icon')}>
        <div className="search">
          <Icon name="search" size={18} />
          <input className="input" type="search" placeholder={t('cat.searchIcons')} value={iconSearch} onChange={(e) => setIconSearch(e.target.value)} />
        </div>
      </Field>
      <div className="icon-grid" role="radiogroup" aria-label={t('cat.icon')}>
        {icons.map((i) => (
          <button key={i.key} type="button" role="radio" aria-checked={draft.iconKey === i.key} className={draft.iconKey === i.key ? 'icon-choice on' : 'icon-choice'} onClick={() => setDraft({ ...draft, iconKey: i.key })}>
            <ClothingGlyph iconKey={i.key} size={30} />
            <span>{language === 'ar' ? i.ar : i.en}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
