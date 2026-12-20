import { Fragment, useEffect, useState } from 'react';
import { ACTIONS, ACTION_GROUPS, LEVELS, OWNER_ONLY_ACTIONS, type ActionKey, type Level } from '../../../shared/permissions.ts';
import type { RoleRow } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';

const LEVEL_LABEL: Record<Level, MessageKey> = { allowed: 'perm.allowed', approval: 'perm.approval', denied: 'perm.denied' };

export function PermissionsTab() {
  const { t, run, language, toast } = useApp();
  const [roles, setRoles] = useState<RoleRow[] | null>(null);
  const [roleForm, setRoleForm] = useState<{ id: number | null; nameEn: string; nameAr: string; copyFrom: number | null } | null>(null);

  useEffect(() => {
    run('roles.list', {}).then(setRoles, () => setRoles([]));
  }, [run]);

  if (!roles) return <div className="panel"><p className="muted">{t('common.loading')}</p></div>;
  const editable = roles.filter((r) => !r.isAdmin);
  const name = (r: RoleRow) => (language === 'ar' ? r.nameAr : r.nameEn);

  const setLevel = async (roleId: number, action: ActionKey, level: Level) => {
    try {
      setRoles(await run('roles.setLevel', { roleId, action, level }));
    } catch {
      /* shown as a toast */
    }
  };

  const saveRole = async () => {
    if (!roleForm) return;
    try {
      setRoles(
        roleForm.id === null
          ? await run('roles.create', { nameEn: roleForm.nameEn, nameAr: roleForm.nameAr, copyFromRoleId: roleForm.copyFrom })
          : await run('roles.rename', { id: roleForm.id, nameEn: roleForm.nameEn, nameAr: roleForm.nameAr }),
      );
      setRoleForm(null);
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const deleteRole = async (r: RoleRow) => {
    if (!window.confirm(t('perm.deleteRoleConfirm', { name: name(r) }))) return;
    try {
      setRoles(await run('roles.delete', { id: r.id }));
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="panel panel-wide">
      <header className="panel-head panel-head-row">
        <div>
          <h2>{t('perm.heading')}</h2>
          <p className="muted">{t('perm.help')}</p>
          <p className="field-hint">{t('perm.adminNote')}</p>
        </div>
        <button type="button" className="btn" onClick={() => setRoleForm({ id: null, nameEn: '', nameAr: '', copyFrom: editable.find((r) => r.key === 'sales_rep')?.id ?? null })}>
          <Icon name="plus" size={18} />
          {t('perm.addRole')}
        </button>
      </header>

      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="matrix-action">{t('perm.action')}</th>
              {editable.map((r) => (
                <th key={r.id} className="matrix-role">
                  <span className="strong">{name(r)}</span>
                  <span className="muted small">{t('perm.users', { count: r.userCount })}</span>
                  <span className="matrix-role-actions">
                    <button type="button" className="link-btn" onClick={() => setRoleForm({ id: r.id, nameEn: r.nameEn, nameAr: r.nameAr, copyFrom: null })}>{t('common.edit')}</button>
                    {!r.isBuiltin && <button type="button" className="link-btn danger" onClick={() => void deleteRole(r)}>{t('common.delete')}</button>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ACTION_GROUPS.map((g) => (
              <Fragment key={g}>
                <tr className="matrix-group">
                  <th colSpan={editable.length + 1}>{t(`group.${g}` as MessageKey)}</th>
                </tr>
                {/* Payroll and the summary account are the owner's alone: nothing to choose for other roles. */}
                {ACTIONS.filter((a) => a.group === g && !OWNER_ONLY_ACTIONS.has(a.key)).map((a) => (
                  <tr key={a.key}>
                    <td className="matrix-action">{t(`actions.${a.key}` as MessageKey)}</td>
                    {editable.map((r) => (
                      <td key={r.id}>
                        <div className="level-picker" role="radiogroup" aria-label={`${name(r)}: ${t(`actions.${a.key}` as MessageKey)}`}>
                          {LEVELS.map((lv) => (
                            <button
                              key={lv}
                              type="button"
                              role="radio"
                              aria-checked={r.levels[a.key] === lv}
                              className={`level level-${lv}${r.levels[a.key] === lv ? ' on' : ''}`}
                              onClick={() => r.levels[a.key] !== lv && void setLevel(r.id, a.key, lv)}
                            >
                              {t(LEVEL_LABEL[lv])}
                            </button>
                          ))}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {roleForm && (
        <Modal
          title={roleForm.id === null ? t('perm.addRole') : t('perm.renameRole')}
          size="sm"
          onClose={() => setRoleForm(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRoleForm(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-primary" onClick={() => void saveRole()}>{t('common.save')}</button>
            </>
          }
        >
          <Field label={t('perm.roleNameEn')}>
            <input className="input" dir="ltr" value={roleForm.nameEn} onChange={(e) => setRoleForm({ ...roleForm, nameEn: e.target.value })} />
          </Field>
          <Field label={t('perm.roleNameAr')}>
            <input className="input" dir="rtl" value={roleForm.nameAr} onChange={(e) => setRoleForm({ ...roleForm, nameAr: e.target.value })} />
          </Field>
          {roleForm.id === null && (
            <Field label={t('perm.copyFrom')}>
              <select className="input" value={roleForm.copyFrom ?? ''} onChange={(e) => setRoleForm({ ...roleForm, copyFrom: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('perm.startEmpty')}</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{name(r)}</option>)}
              </select>
            </Field>
          )}
        </Modal>
      )}
    </div>
  );
}
