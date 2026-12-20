import { useCallback, useEffect, useState } from 'react';
import type { PairingInfo, RemoteStatus } from '../../../shared/phone.ts';
import { dayOf } from '../../../shared/reports.ts';
import { formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Icon } from '../../components/Icon.tsx';

export function PhoneTab({ canConfigure }: { canConfigure: boolean }) {
  return (
    <div className="stack">
      <MyPin />
      {canConfigure && <PhoneServer />}
    </div>
  );
}

/** Each person's own phone PIN: what they type on the phone (never their till code). */
function MyPin() {
  const { t, run, toast } = useApp();
  const [me, setMe] = useState<{ allowed: boolean; hasPin: boolean } | null>(null);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    run('remote.myPin', undefined).then(setMe, () => setMe(null));
  }, [run]);
  if (!me || !me.allowed) return null;
  const digitsOnly = (v: string) => v.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '').slice(0, 8);
  const save = async (value: string | null) => {
    if (value !== null && (value.length < 6 || value !== again)) return setError(value.length < 6 ? t('rm.pinShort') : t('rm.pinMismatch'));
    setError(null);
    try {
      setMe(await run('remote.setMyPin', { pin: value }));
      toast(value === null ? t('rm.pinRemoved') : t('rm.pinSaved'), 'success');
      setEditing(false);
      setPin('');
      setAgain('');
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <section className="panel">
      <header className="panel-head panel-head-row">
        <div>
          <h2>{t('rm.myPin')}</h2>
          <p className="muted">{t('rm.myPinHelp')}</p>
        </div>
        <span className={me.hasPin ? 'pill pill-ok' : 'pill'}>{me.hasPin ? t('rm.pinSet') : t('rm.pinNotSet')}</span>
      </header>
      {editing ? (
        <form className="grid-2" onSubmit={(e) => { e.preventDefault(); void save(pin); }}>
          <label className="field"><span className="field-label">{t('rm.pinNew')}</span><input className="input input-num" type="password" inputMode="numeric" dir="ltr" autoComplete="off" value={pin} onChange={(e) => setPin(digitsOnly(e.target.value))} autoFocus /></label>
          <label className="field"><span className="field-label">{t('rm.pinAgain')}</span><input className="input input-num" type="password" inputMode="numeric" dir="ltr" autoComplete="off" value={again} onChange={(e) => setAgain(digitsOnly(e.target.value))} /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary">{t('common.save')}</button>
          </div>
        </form>
      ) : (
        <div className="form-actions">
          {me.hasPin && <button type="button" className="btn btn-ghost" onClick={() => void save(null)}>{t('rm.pinRemove')}</button>}
          <button type="button" className="btn" onClick={() => setEditing(true)}>{me.hasPin ? t('rm.pinChange') : t('rm.pinSetBtn')}</button>
        </div>
      )}
    </section>
  );
}

function PhoneServer() {
  const { t, run, toast, language, status: app, num } = useApp();
  const digits = app.settings.region.digits;
  const [st, setSt] = useState<RemoteStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [port, setPort] = useState('');

  const load = useCallback(() => {
    setFailed(false);
    run('remote.status', {}).then(
      (s) => {
        setSt(s);
        setPort(String(s.port));
      },
      () => setFailed(true),
    );
  }, [run]);
  useEffect(load, [load]);
  const savePort = async () => {
    setBusy(true);
    try {
      setSt(await run('remote.configure', { port: Number(port) }));
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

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
  const addPhone = async (address?: string) => {
    try {
      setPairing(await run('remote.pair', { address: address ?? null }));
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

  if (!st) {
    return failed ? (
      <section className="panel"><p className="muted">{t('rpt.couldNotLoad')}</p><div className="form-actions"><button type="button" className="btn" onClick={load}>{t('ph.tryAgain')}</button></div></section>
    ) : (
      <p className="muted">{t('common.loading')}</p>
    );
  }
  const address = st.addresses[0];
  const shopAddress = st.addresses.find((a) => a !== st.tailscale);
  const errorText = st.error === 'port_in_use' ? t('rm.err.port_in_use', { port: String(st.port) }) : st.error ? t('rm.err.start_failed') : null;

  return (
    <>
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
        {errorText && <p className="form-error" role="alert">{errorText}</p>}
        {st.enabled && (
          <form className="port-row" onSubmit={(e) => { e.preventDefault(); void savePort(); }}>
            <label className="field-label" htmlFor="rm-port">{t('rm.port')}</label>
            <input id="rm-port" className="input input-num" inputMode="numeric" dir="ltr" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} />
            <button type="submit" className="btn btn-sm" disabled={busy || port === String(st.port)}>{t('common.save')}</button>
          </form>
        )}
        {st.running && (
          <>
            <dl className="figures backup-facts">
              <div>
                <dt>{t('rm.anywhere')}</dt>
                <dd>{st.tailscale ? <code className="path" dir="ltr">https://{st.tailscale}:{st.port}</code> : <span className="muted">{t('rm.tsOff')}</span>}</dd>
              </div>
              <div>
                <dt>{t('rm.address')}</dt>
                <dd>{shopAddress ? <code className="path" dir="ltr">https://{shopAddress}:{st.port}</code> : t('rm.noNetwork')}</dd>
              </div>
              {st.fingerprint && (
                <div>
                  <dt>{t('rm.fingerprint')}</dt>
                  <dd><code className="path fingerprint" dir="ltr">{st.fingerprint.split(':').slice(0, 8).join(':')}…</code></dd>
                </div>
              )}
            </dl>
            <p className="field-hint">{t('rm.fingerprintHelp')} {t('rm.firewall')}</p>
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
            <div className="toolbar">
              {st.tailscale && shopAddress && <button type="button" className="btn" onClick={() => void addPhone(shopAddress)}>{t('rm.addShopOnly')}</button>}
              <button type="button" className="btn btn-primary" disabled={!address} onClick={() => void addPhone()}><Icon name="plus" size={18} />{st.tailscale ? t('rm.addAnywhere') : t('rm.addPhone')}</button>
            </div>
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
          <p className="field-hint">{st.tailscale ? t('rm.tsReady') : t('rm.away')} {t('rm.guestWifi')}</p>
        </section>
      )}

      {st.running && <TailscaleGuide on={st.tailscale !== null} port={st.port} />}

      {pairing && (
        <PairDialog
          info={pairing}
          fingerprint={st.fingerprint}
          onClose={() => {
            setPairing(null);
            // An unused link must not outlive the window it was shown in.
            void run('remote.cancelPair', {}).catch(() => undefined);
            load();
          }}
        />
      )}
    </>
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
      <p className="field-hint">{info.anywhere ? t('rm.pairAnywhere') : t('rm.pairShop')} {t('rm.expires', { time: until })}</p>
    </Modal>
  );
}

/** Step by step: Tailscale lets the phones reach the till from anywhere, without opening the shop's router. */
function TailscaleGuide({ on, port }: { on: boolean; port: number }) {
  const { t, num } = useApp();
  const [open, setOpen] = useState(!on);
  return (
    <section className="panel">
      <header className="panel-head panel-head-row">
        <div>
          <h2>{t('rm.tsTitle')}</h2>
          <p className="muted">{on ? t('rm.tsOn') : t('rm.tsWhy')}</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? t('rm.tsHide') : t('rm.tsShow')}</button>
      </header>
      {open && (
        <ol className="guide-steps">
          <li>{t('rm.ts1')}</li>
          <li>{t('rm.ts2')}</li>
          <li>{t('rm.ts3')}</li>
          <li>{t('rm.ts4')}</li>
          <li>{t('rm.ts5', { port: num(port) })}</li>
          <li>{t('rm.ts6')}</li>
        </ol>
      )}
      <p className="field-hint">{t('rm.tsSafe')}</p>
    </section>
  );
}
