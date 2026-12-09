import { useCallback, useEffect, useState } from 'react';
import type { PairingInfo, RemoteStatus } from '../../../shared/phone.ts';
import { dayOf } from '../../../shared/reports.ts';
import { formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Icon } from '../../components/Icon.tsx';

export function PhoneTab() {
  const { t, run, toast, language, status: app, num } = useApp();
  const digits = app.settings.region.digits;
  const [st, setSt] = useState<RemoteStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);

  const load = useCallback(() => {
    run('remote.status', undefined).then(setSt, () => setSt(null));
  }, [run]);
  useEffect(load, [load]);

  const when = (iso: string) => {
    const d = new Date(iso);
    const time = new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(d);
    return `${formatDay(dayOf(d), { language, digits })}, ${num(time)}`;
  };

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      setSt(await run('remote.configure', { enabled }));
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };
  const addPhone = async () => {
    try {
      setPairing(await run('remote.pair', {}));
    } catch {
      /* shown as a toast */
    }
  };
  const remove = async (id: number) => {
    try {
      setSt(await run('remote.revoke', { id }));
      toast(t('rm.removed'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  if (!st) return <p className="muted">{t('common.loading')}</p>;
  const address = st.addresses[0];

  return (
    <div className="stack">
      <section className={`panel backup-health tone-${st.running ? 'ok' : 'warn'}`}>
        <div className="backup-health-main">
          <Icon name={st.running ? 'check' : 'alert'} size={28} />
          <div>
            <h2>{st.running ? t('rm.on') : t('rm.off')}</h2>
            <p>{t('rm.help')}</p>
          </div>
          {st.enabled ? (
            <button type="button" className="btn" disabled={busy} onClick={() => void toggle(false)}>{t('rm.turnOff')}</button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void toggle(true)}>{t('rm.turnOn')}</button>
          )}
        </div>
        {st.error && <p className="form-error" role="alert">{st.error}</p>}
        {st.running && (
          <>
            <dl className="figures backup-facts">
              <div>
                <dt>{t('rm.address')}</dt>
                <dd>{address ? <code className="path" dir="ltr">https://{address}:{st.port}</code> : t('rm.noNetwork')}</dd>
              </div>
              {st.fingerprint && (
                <div>
                  <dt>{t('rm.fingerprint')}</dt>
                  <dd><code className="path fingerprint" dir="ltr">{st.fingerprint.split(':').slice(0, 8).join(':')}…</code></dd>
                </div>
              )}
            </dl>
            <p className="field-hint">{t('rm.firewall')}</p>
          </>
        )}
      </section>

      {st.running && (
        <section className="panel panel-wide">
          <header className="panel-head panel-head-row">
            <div>
              <h2>{t('rm.phones')}</h2>
              <p className="muted">{t('rm.who')}</p>
            </div>
            <button type="button" className="btn btn-primary" disabled={!address} onClick={() => void addPhone()}><Icon name="plus" size={18} />{t('rm.addPhone')}</button>
          </header>
          {st.devices.filter((d) => !d.revoked).length === 0 ? (
            <p className="muted">{t('rm.noPhones')}</p>
          ) : (
            <table className="table table-dense">
              <tbody>
                {st.devices.filter((d) => !d.revoked).map((d) => (
                  <tr key={d.id}>
                    <td className="strong">{d.name}</td>
                    <td className="muted">{d.lastSeenAt ? t('rm.lastUsed', { date: when(d.lastSeenAt), name: d.lastUser ?? '—' }) : t('rm.neverUsed')}</td>
                    <td className="row-actions-cell"><button type="button" className="btn btn-sm btn-ghost danger-text" onClick={() => void remove(d.id)}>{t('rm.remove')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="field-hint">{t('rm.away')}</p>
        </section>
      )}

      {pairing && <PairDialog info={pairing} fingerprint={st.fingerprint} onClose={() => { setPairing(null); load(); }} />}
    </div>
  );
}

function PairDialog({ info, fingerprint, onClose }: { info: PairingInfo; fingerprint: string | null; onClose(): void }) {
  const { t, language, num } = useApp();
  const n = info.qr.length + 8;
  let d = '';
  info.qr.forEach((row, y) => row.forEach((v, x) => v && (d += `M${x + 4} ${y + 4}h1v1h-1z`)));
  const until = num(new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(info.expiresAt)));
  return (
    <Modal title={t('rm.pairTitle')} onClose={onClose} footer={<button type="button" className="btn btn-primary" onClick={onClose}>{t('common.close')}</button>}>
      <div className="pair-layout">
        <svg className="pair-qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label={info.url} shapeRendering="crispEdges">
          <rect width={n} height={n} fill="#fff" />
          <path d={d} fill="#000" />
        </svg>
        <ol className="pair-steps">
          <li>{t('rm.step1')}</li>
          <li>{t('rm.step2')}</li>
          <li>{t('rm.step3')}{fingerprint && <> <code className="path" dir="ltr">{fingerprint.split(':').slice(0, 4).join(':')}…</code></>}</li>
          <li>{t('rm.step4')}</li>
        </ol>
      </div>
      <p className="field-hint">{t('rm.expires', { time: until })}</p>
    </Modal>
  );
}
