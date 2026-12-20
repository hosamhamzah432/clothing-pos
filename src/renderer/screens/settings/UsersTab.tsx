import { useEffect, useState } from 'react';
import type { Language, RoleRow, UserRow } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { CodeInput, Field } from '../../components/Field.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Icon } from '../../components/Icon.tsx';

interface Draft {
  id: number | null;
  name: string;
  username: string;
  roleId: number;
  language: Language;
  commission: string;
  isActive: boolean;
  code: string;
  confirm: string;
}

function pctToBp(s: string): number {
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : -1;
}

export function UsersTab() {
  const { t, run, language, num, toast } = useApp();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [codeFor, setCodeFor] = useState<UserRow | null>(null);
  const [newCode, setNewCode] = useState({ code: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  // Shown once after the update that brought usernames, so the owner checks the ones that were made.
  const [notice, setNotice] = useState(() => {
    try {
      return localStorage.getItem('hfpos.usernamesChecked') !== '1';
    } catch {
      return false;
    }
  });
  const closeNotice = () => {
    setNotice(false);
    try {
      localStorage.setItem('hfpos.usernamesChecked', '1');
    } catch {
      /* nothing to remember it in */
    }
  };

  useEffect(() => {
    run('roles.list', {}, { quiet: true })
      .then(setRoles, () => setRoles([]))
      .then(() => run('users.list', {}))
      .then(setUsers, () => setUsers([]));
  }, [run]);

  const roleName = (r: { roleNameEn: string; roleNameAr: string }) => (language === 'ar' ? r.roleNameAr : r.roleNameEn);

  const openNew = () => {
    const rep = roles.find((r) => r.key === 'sales_rep') ?? roles[0];
    setError(null);
    setDraft({ id: null, name: '', username: '', roleId: rep?.id ?? 0, language, commission: '0', isActive: true, code: '', confirm: '' });
  };

  const openEdit = (u: UserRow) => {
    setError(null);
    setDraft({ id: u.id, name: u.name, username: u.username, roleId: u.roleId, language: u.language, commission: String(u.commissionBp / 100), isActive: u.isActive, code: '', confirm: '' });
  };

  const save = async () => {
    if (!draft) return;
    const commissionBp = pctToBp(draft.commission);
    if (draft.id === null && draft.code !== draft.confirm) return setError(t('setup.codesDiffer'));
    try {
      const base = { name: draft.name, username: draft.username.trim() || undefined, roleId: draft.roleId, language: draft.language, commissionBp };
      const list = draft.id === null
        ? await run('users.create', { ...base, code: draft.code })
        : await run('users.update', { ...base, id: draft.id, isActive: draft.isActive });
      setUsers(list);
      setDraft(null);
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const saveCode = async () => {
    if (!codeFor) return;
    if (newCode.code !== newCode.confirm) return setError(t('setup.codesDiffer'));
    try {
      setUsers(await run('users.changeCode', { id: codeFor.id, code: newCode.code }));
      setCodeFor(null);
      toast(t('users.codeChanged'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="panel">
      <header className="panel-head panel-head-row">
        <div>
          <h2>{t('users.heading')}</h2>
          <p className="muted">{t('users.help')}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew} disabled={!roles.length}>
          <Icon name="plus" size={18} />
          {t('users.add')}
        </button>
      </header>

      {notice && users && users.length > 0 && (
        <div className="callout callout-row">
          <Icon name="user" size={18} />
          <div>
            <p className="strong">{t('users.usernamesTitle')}</p>
            <p>{t('users.usernamesBody')}</p>
          </div>
          <button type="button" className="btn btn-sm" onClick={closeNotice}>{t('users.usernamesOk')}</button>
        </div>
      )}

      {!users ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t('users.name')}</th>
              <th>{t('login.username')}</th>
              <th>{t('users.role')}</th>
              <th>{t('users.language')}</th>
              <th className="num">{t('users.commission')}</th>
              <th>{t('users.lastLogin')}</th>
              <th>{t('users.status')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.isActive ? '' : 'row-dim'}>
                <td className="strong">{u.name}</td>
                <td dir="auto"><code>{u.username}</code></td>
                <td>{roleName(u)}</td>
                <td>{u.language === 'ar' ? t('common.arabic') : t('common.english')}</td>
                <td className="num">{num(u.commissionBp / 100)}</td>
                <td className="muted">{u.lastLoginAt ? num(new Date(u.lastLoginAt).toLocaleString(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB')) : t('common.never')}</td>
                <td><span className={u.isActive ? 'pill pill-ok' : 'pill'}>{u.isActive ? t('common.active') : t('common.inactive')}</span></td>
                <td className="row-actions-cell">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(u)}>{t('common.edit')}</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setError(null); setNewCode({ code: '', confirm: '' }); setCodeFor(u); }}>{t('users.changeCode')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {draft && (
        <Modal
          title={draft.id === null ? t('users.add') : t('users.edit')}
          onClose={() => setDraft(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button>
            </>
          }
        >
          <div className="grid-2">
            <Field label={t('users.name')}>
              <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label={t('login.username')} hint={t('users.usernameHint')}>
              <input
                className="input"
                dir="auto"
                autoCapitalize="off"
                spellCheck={false}
                value={draft.username}
                placeholder={draft.name.trim().toLowerCase().replace(/\s+/g, '.')}
                onChange={(e) => setDraft({ ...draft, username: e.target.value.replace(/\s/g, '').toLowerCase().slice(0, 30) })}
              />
            </Field>
            <Field label={t('users.role')}>
              <select className="input" value={draft.roleId} onChange={(e) => setDraft({ ...draft, roleId: Number(e.target.value) })}>
                {roles.map((r) => <option key={r.id} value={r.id}>{language === 'ar' ? r.nameAr : r.nameEn}</option>)}
              </select>
            </Field>
            <Field label={t('users.language')}>
              <select className="input" value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value as Language })}>
                <option value="en">{t('common.english')}</option>
                <option value="ar">{t('common.arabic')}</option>
              </select>
            </Field>
            <Field label={t('users.commission')}>
              <input className="input" inputMode="decimal" value={draft.commission} onChange={(e) => setDraft({ ...draft, commission: e.target.value })} />
            </Field>
            {draft.id === null ? (
              <>
                <Field label={t('users.code')} hint={t('setup.adminCodeHint')}>
                  <CodeInput value={draft.code} onChange={(v) => setDraft({ ...draft, code: v })} />
                </Field>
                <Field label={t('users.confirmCode')}>
                  <CodeInput value={draft.confirm} onChange={(v) => setDraft({ ...draft, confirm: v })} />
                </Field>
              </>
            ) : (
              <label className="check span-2">
                <input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
                <span>{t('common.active')}</span>
                <span className="field-hint">{t('users.deactivateHint')}</span>
              </label>
            )}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </Modal>
      )}

      {codeFor && (
        <Modal
          title={`${t('users.changeCode')}: ${codeFor.name}`}
          size="sm"
          onClose={() => setCodeFor(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCodeFor(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-primary" onClick={() => void saveCode()}>{t('common.save')}</button>
            </>
          }
        >
          <Field label={t('users.newCode')} hint={t('setup.adminCodeHint')}>
            <CodeInput value={newCode.code} onChange={(v) => setNewCode({ ...newCode, code: v })} />
          </Field>
          <Field label={t('users.confirmCode')}>
            <CodeInput value={newCode.confirm} onChange={(v) => setNewCode({ ...newCode, confirm: v })} />
          </Field>
          {error && <p className="form-error" role="alert">{error}</p>}
        </Modal>
      )}
    </div>
  );
}
