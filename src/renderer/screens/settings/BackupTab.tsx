import { useCallback, useEffect, useState } from 'react';
import { EXTERNAL_REMINDER_DAYS, type BackupInfo, type BackupReasonKey, type BackupSource, type BackupStatus } from '../../../shared/backup.ts';
import { dayOf } from '../../../shared/reports.ts';
import { formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import { ApiError } from '../../api.ts';
import type { MessageKey } from '../../i18n/i18n.ts';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';

const REASON_KEY: Record<BackupReasonKey, MessageKey> = {
  auto: 'bk.r.auto',
  manual: 'bk.r.manual',
  shift_close: 'bk.r.shift_close',
  before_restore: 'bk.r.before_restore',
  quit: 'bk.r.quit',
};

const DAY = 86_400_000;

/** Whole numbers typed with Western or Arabic-Indic digits. */
const digitsOnly = (v: string) =>
  v
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .slice(0, 3);

export function BackupTab({ canRun, canConfigure, canRestore }: { canRun: boolean; canConfigure: boolean; canRestore: boolean }) {
  const { t, run, toast, language, status: app, num } = useApp();
  const digits = app.settings.region.digits;
  const [st, setSt] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<BackupInfo | null>(null);
  const [pw, setPw] = useState<'set' | 'remove' | null>(null);
  const [keep, setKeep] = useState({ local: '', external: '' });

  const load = useCallback(() => {
    run('backup.status', undefined).then(
      (s) => {
        setSt(s);
        // Fill the "keep" fields once; later refreshes mustn't wipe what someone is typing.
        setKeep((k) => (k.local === '' && k.external === '' ? { local: String(s.keepLocal), external: String(s.keepExternal) } : k));
      },
      () => setSt(null),
    );
  }, [run]);
  useEffect(load, [load]);

  const when = (iso: string) => {
    const d = new Date(iso);
    const time = new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(d);
    return `${formatDay(dayOf(d), { language, digits })}, ${num(time)}`;
  };
  const size = (b: number) => (b >= 1_048_576 ? `${num((b / 1_048_576).toFixed(1))} MB` : `${num(Math.max(1, Math.round(b / 1024)))} KB`);
  const ageDays = (iso: string | undefined) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : Infinity);

  const backUpNow = async () => {
    setBusy(true);
    try {
      const r = await run('backup.run', {});
      const msg: Record<typeof r.external, MessageKey> = {
        copied: 'bk.doneBoth',
        not_set: 'bk.doneLocal',
        not_connected: 'bk.doneNoDrive',
        failed: 'bk.doneDriveFailed',
      };
      if (!r.local) toast(t('bk.doneDriveOnly'), 'error');
      else toast(t(msg[r.external]), r.external === 'copied' || r.external === 'not_set' ? 'success' : 'error');
      load();
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  const chooseDrive = async () => {
    try {
      setSt(await run('backup.chooseFolder', {}));
    } catch {
      /* shown as a toast */
    }
  };
  const forgetDrive = async () => {
    try {
      setSt(await run('backup.configure', { externalDir: null }));
    } catch {
      /* shown as a toast */
    }
  };
  const saveKeep = async () => {
    try {
      setSt(await run('backup.configure', { keepLocal: keep.local ? Number(keep.local) : undefined, keepExternal: keep.external ? Number(keep.external) : undefined }));
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };
  const pickFile = async () => {
    try {
      const info = await run('backup.pickFile', {});
      if (info) setRestoring(info);
    } catch {
      /* shown as a toast */
    }
  };

  if (!st) return <p className="muted">{t('common.loading')}</p>;

  // Overall health, said plainly.
  const driveAge = ageDays(st.lastExternal?.at);
  const health: { tone: 'ok' | 'warn'; title: MessageKey; text: string } = st.localProblem
    ? { tone: 'warn', title: 'bk.h.localFailed', text: t('bk.h.localFailedText') }
    : !st.lastLocal
    ? { tone: 'warn', title: 'bk.h.none', text: t('bk.h.noneText') }
    : !st.externalDir
      ? { tone: 'warn', title: 'bk.h.onlyHere', text: t('bk.h.onlyHereText') }
      : driveAge > EXTERNAL_REMINDER_DAYS
        ? { tone: 'warn', title: 'bk.h.driveOld', text: st.lastExternal ? t('bk.h.driveOldText', { days: num(driveAge) }) : t('bk.h.driveNeverText') }
        : { tone: 'ok', title: 'bk.h.good', text: t('bk.h.goodText') };

  return (
    <div className="stack">
      <section className={`panel backup-health tone-${health.tone}`}>
        <div className="backup-health-main">
          <Icon name={health.tone === 'ok' ? 'check' : 'alert'} size={28} />
          <div>
            <h2>{t(health.title)}</h2>
            <p>{health.text}</p>
          </div>
          {canRun && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void backUpNow()}>
              {busy ? t('bk.working') : t('bk.now')}
            </button>
          )}
        </div>
        <dl className="figures backup-facts">
          <div>
            <dt>{t('bk.lastHere')}</dt>
            <dd>{st.lastLocal ? `${when(st.lastLocal.at)} (${t(REASON_KEY[st.lastLocal.reason])})` : t('bk.never')}</dd>
          </div>
          <div>
            <dt>{t('bk.lastDrive')}</dt>
            <dd>{st.lastExternal ? when(st.lastExternal.at) : st.externalDir ? t('bk.never') : t('bk.noDrive')}</dd>
          </div>
        </dl>
        <p className="field-hint">{t('bk.autoHelp')}</p>
      </section>

      {canConfigure && (
        <section className="panel">
          <header className="panel-head">
            <h2>{t('bk.drive')}</h2>
            <p className="muted">{t('bk.driveHelp')}</p>
          </header>
          {st.externalDir ? (
            <div className="drive-row">
              <Icon name="drive" size={22} />
              <code className="path" dir="ltr">{st.externalDir}</code>
              <span className={st.externalConnected ? 'pill pill-ok' : 'pill pill-warn'}>{st.externalConnected ? t('bk.connected') : t('bk.notConnected')}</span>
            </div>
          ) : (
            <p className="muted">{t('bk.noDriveYet')}</p>
          )}
          {st.externalProblem && st.externalProblem.kind === 'failed' && (
            <p className="form-error" role="alert">{t('bk.driveFailed', { date: when(st.externalProblem.at) })}</p>
          )}
          <div className="form-actions">
            {st.externalDir && <button type="button" className="btn btn-ghost" onClick={() => void forgetDrive()}>{t('bk.forgetDrive')}</button>}
            <button type="button" className="btn" onClick={() => void chooseDrive()}>{st.externalDir ? t('bk.changeDrive') : t('bk.chooseDrive')}</button>
          </div>
        </section>
      )}

      {canConfigure && (
        <section className="panel">
          <header className="panel-head panel-head-row">
            <div>
              <h2>{t('bk.password')}</h2>
              <p className="muted">{st.protected ? t('bk.protectedHelp') : t('bk.unprotectedHelp')}</p>
            </div>
            <span className={st.protected ? 'pill pill-ok' : 'pill'}>{st.protected ? t('bk.protected') : t('bk.unprotected')}</span>
          </header>
          <div className="form-actions">
            {st.protected && <button type="button" className="btn btn-ghost" onClick={() => setPw('remove')}>{t('bk.removePassword')}</button>}
            <button type="button" className="btn" onClick={() => setPw('set')}>{st.protected ? t('bk.changePassword') : t('bk.setPassword')}</button>
          </div>
        </section>
      )}

      {(canRestore || canRun) && (
        <section className="panel panel-wide">
          <header className="panel-head panel-head-row">
            <div>
              <h2>{t('bk.list')}</h2>
              <p className="muted">{t('bk.listHelp')}</p>
            </div>
            {canRestore && <button type="button" className="btn" onClick={() => void pickFile()}>{t('bk.fromFile')}</button>}
          </header>
          <BackupList title={t('bk.onThisComputer')} rows={st.local} when={when} size={size} canRestore={canRestore} onRestore={setRestoring} />
          {st.externalDir && st.externalConnected && (
            <BackupList title={t('bk.onDrive')} rows={st.external} when={when} size={size} canRestore={canRestore} onRestore={setRestoring} />
          )}
          <p className="field-hint">{t('bk.where')} <code className="path" dir="ltr">{st.localDir}</code></p>
        </section>
      )}

      {canConfigure && (
        <form className="panel" onSubmit={(e) => { e.preventDefault(); void saveKeep(); }}>
          <header className="panel-head"><h2>{t('bk.keep')}</h2><p className="muted">{t('bk.keepHelp')}</p></header>
          <div className="grid-2">
            <Field label={t('bk.keepHere')}><input className="input input-num" inputMode="numeric" value={keep.local} onChange={(e) => setKeep({ ...keep, local: digitsOnly(e.target.value) })} /></Field>
            <Field label={t('bk.keepDrive')}><input className="input input-num" inputMode="numeric" value={keep.external} onChange={(e) => setKeep({ ...keep, external: digitsOnly(e.target.value) })} /></Field>
          </div>
          <div className="form-actions"><button type="submit" className="btn btn-primary">{t('common.save')}</button></div>
        </form>
      )}

      {pw && <PasswordDialog mode={pw} onClose={() => setPw(null)} onDone={(s) => { setPw(null); setSt(s); }} />}
      {restoring && <RestoreDialog backup={restoring} when={when} onClose={() => setRestoring(null)} />}
    </div>
  );
}

function BackupList({ title, rows, when, size, canRestore, onRestore }: {
  title: string;
  rows: BackupInfo[];
  when(iso: string): string;
  size(b: number): string;
  canRestore: boolean;
  onRestore(b: BackupInfo): void;
}) {
  const { t } = useApp();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <div className="backup-list">
      <h3 className="sub-heading">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">{t('bk.noneYet')}</p>
      ) : (
        <table className="table table-dense">
          <tbody>
            {shown.map((b) => (
              <tr key={`${b.where}:${b.name}`}>
                <td className="nowrap">{when(b.createdAt)}</td>
                <td>{t(REASON_KEY[b.reason] ?? 'bk.r.manual')}</td>
                <td className="muted">{b.encrypted && <Icon name="lock" size={14} />} {size(b.size)}</td>
                <td className="row-actions-cell">
                  {canRestore && (
                    <button type="button" className="btn btn-sm btn-ghost" disabled={b.tooNew} title={b.tooNew ? t('bk.tooNew') : undefined} onClick={() => onRestore(b)}>
                      {t('bk.restore')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 8 && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>{all ? t('bk.showFewer') : t('bk.showAll', { n: rows.length })}</button>
      )}
    </div>
  );
}

function PasswordDialog({ mode, onClose, onDone }: { mode: 'set' | 'remove'; onClose(): void; onDone(s: BackupStatus): void }) {
  const { t, run, toast } = useApp();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (mode === 'set') {
      if (a.length < 8) return setError(t('bk.pwShort'));
      if (a !== b) return setError(t('bk.pwMismatch'));
    }
    setError(null);
    setBusy(true);
    try {
      const s = await run('backup.setPassword', { password: mode === 'set' ? a : null });
      toast(mode === 'set' ? t('bk.pwSaved') : t('bk.pwRemoved'), 'success');
      onDone(s);
    } catch {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={mode === 'set' ? t('bk.setPassword') : t('bk.removePassword')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{mode === 'set' ? t('common.save') : t('bk.removePassword')}</button></>}
    >
      {mode === 'set' ? (
        <>
          <p className="muted">{t('bk.pwWarn')}</p>
          <Field label={t('bk.pwNew')}><input className="input" type="password" dir="ltr" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} autoFocus /></Field>
          <Field label={t('bk.pwAgain')}><input className="input" type="password" dir="ltr" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></Field>
        </>
      ) : (
        <p>{t('bk.pwRemoveText')}</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}

function RestoreDialog({ backup, when, onClose }: { backup: BackupInfo; when(iso: string): string; onClose(): void }) {
  const { t, run } = useApp();
  const source: BackupSource = backup.where === 'picked' ? { where: 'picked' } : { where: backup.where, name: backup.name };
  const [password, setPassword] = useState('');
  const [needPw, setNeedPw] = useState(backup.needsPassword);
  const [checked, setChecked] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const word = t('bk.confirmWord');

  // Open and check the whole file first, so nothing is replaced with a backup that won't work.
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      await run('backup.check', { source, password: needPw ? password : null }, { quiet: true });
      setChecked(true);
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.shape.code === 'password_needed') setNeedPw(true);
        setError(e.shape.code === 'password_needed' ? t('bk.pwNeeded') : e.shape.code === 'wrong_password' ? t('bk.pwWrong') : e.shape.message);
      } else {
        // Approval cancelled: nothing was checked.
        setError(t('bk.notChecked'));
      }
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!backup.needsPassword) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = async () => {
    setBusy(true);
    try {
      await run('backup.restore', { source, password: needPw ? password : null });
      // The app restarts by itself in a moment.
    } catch {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('bk.restoreTitle')}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
          {checked ? (
            <button type="button" className="btn btn-danger" disabled={busy || confirm.trim().toLowerCase() !== word.toLowerCase()} onClick={() => void go()}>
              {busy ? t('bk.restoring') : t('bk.restoreGo')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy || (needPw && !password)} onClick={() => void check()}>{t('bk.check')}</button>
          )}
        </>
      }
    >
      <dl className="figures">
        <div><dt>{t('bk.made')}</dt><dd>{when(backup.createdAt)}</dd></div>
        {backup.store && <div><dt>{t('bk.store')}</dt><dd>{backup.store}</dd></div>}
      </dl>
      {needPw && !checked && (
        <Field label={t('bk.pwThis')} hint={t('bk.pwThisHint')}>
          <input className="input" type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && password && !busy && void check()} autoFocus />
        </Field>
      )}
      {checked && (
        <>
          <p className="callout callout-warn">{t('bk.restoreWarn', { date: when(backup.createdAt) })}</p>
          <Field label={t('bk.typeToConfirm', { word })}>
            <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus />
          </Field>
        </>
      )}
      {!checked && busy && <p className="muted">{t('bk.checking')}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
