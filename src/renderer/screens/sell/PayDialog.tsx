import { useEffect, useState } from 'react';
import type { PaymentInput, PaymentMethod } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';

const NOTES = [1000, 5000, 10000, 20000, 50000];

/** Cash amounts a customer is likely to hand over for this amount. */
function likelyTenders(amount: number): number[] {
  const out = new Set<number>([amount]);
  out.add(Math.ceil(amount / 1000) * 1000);
  for (const n of NOTES) out.add(Math.ceil(amount / n) * n);
  return [...out].filter((x) => x >= amount).sort((a, b) => a - b).slice(0, 5);
}

export function PayDialog({ total, methods, credit, onPaid, onClose }: {
  total: number;
  methods: PaymentMethod[];
  credit: { code: string; balanceFils: number } | null;
  onPaid(payments: PaymentInput[]): Promise<boolean>;
  onClose(): void;
}) {
  const { t, run, money } = useApp();
  const [payments, setPayments] = useState<PaymentInput[]>([]);
  const [method, setMethod] = useState<PaymentMethod>(credit ? 'credit' : 'cash');
  const [amount, setAmount] = useState<number | null>(null);
  const [received, setReceived] = useState<number | null>(null);
  const [code, setCode] = useState(credit?.code ?? '');
  const [balance, setBalance] = useState<number | null>(credit?.balanceFils ?? null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const paid = payments.reduce((s, p) => s + p.amountFils, 0);
  const remaining = total - paid;
  const change = payments.reduce((s, p) => s + (p.method === 'cash' ? (p.tenderedFils ?? p.amountFils) - p.amountFils : 0), 0);

  useEffect(() => {
    setAmount(remaining);
    setReceived(null);
  }, [remaining, method]);

  const finish = async (list: PaymentInput[]) => {
    setBusy(true);
    await onPaid(list);
    setBusy(false);
  };

  const add = (p: PaymentInput) => {
    const list = [...payments, p];
    setPayments(list);
    setReference('');
    if (list.reduce((s, x) => s + x.amountFils, 0) === total) void finish(list);
  };

  const payCash = (tendered: number) => {
    const applied = Math.min(tendered, remaining);
    if (applied <= 0) return;
    add({ method: 'cash', amountFils: applied, tenderedFils: tendered });
  };

  const checkCode = async () => {
    setCodeError(null);
    try {
      const r = await run('credit.check', { code: code.trim() });
      if (!r) setCodeError(t('pay.notFound'));
      setBalance(r?.balanceFils ?? null);
    } catch {
      setBalance(null);
    }
  };

  const creditUsed = payments.filter((p) => p.method === 'credit' && p.creditCode === code.trim()).reduce((s, p) => s + p.amountFils, 0);
  const usable = method === 'credit' ? Math.max(0, Math.min((balance ?? 0) - creditUsed, remaining)) : Math.min(amount ?? 0, remaining);

  return (
    <Modal title={t('pay.title')} size="lg" onClose={onClose}>
      <div className="pay-head">
        <div>
          <span className="stat-label">{t('pos.total')}</span>
          <span className="pay-total num">{money(total)}</span>
        </div>
        <div>
          <span className="stat-label">{t('pay.remaining')}</span>
          <span className={`pay-total num ${remaining === 0 ? 'pos' : ''}`}>{money(remaining)}</span>
        </div>
      </div>

      {payments.length > 0 && (
        <ul className="pay-list">
          {payments.map((p, i) => (
            <li key={i}>
              <span>{t(`pay.method.${p.method}` as MessageKey)}</span>
              <span className="num strong">{money(p.amountFils)}</span>
              {p.method === 'cash' && p.tenderedFils && p.tenderedFils > p.amountFils ? <span className="muted small">{t('pay.received')} {money(p.tenderedFils)}</span> : <span />}
              <button type="button" className="icon-btn" aria-label={t('common.remove')} disabled={busy} onClick={() => setPayments(payments.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>
            </li>
          ))}
        </ul>
      )}

      {total === 0 ? (
        <button type="button" className="btn btn-primary btn-xl" disabled={busy} onClick={() => void finish([])}>{t('pay.complete')}</button>
      ) : remaining > 0 ? (
        <>
          <div className="method-row">
            {methods.map((m) => (
              <button key={m} type="button" className={method === m ? 'method-btn on' : 'method-btn'} onClick={() => setMethod(m)}>
                {t(`pay.method.${m}` as MessageKey)}
              </button>
            ))}
          </div>

          {method === 'cash' && (
            <div className="stack">
              <div className="tender-row">
                {likelyTenders(remaining).map((v, i) => (
                  <button key={v} type="button" className="tender-btn" disabled={busy} onClick={() => payCash(v)}>
                    {i === 0 ? t('pay.exact') : ''}
                    <span className="num">{money(v)}</span>
                  </button>
                ))}
              </div>
              <form className="inline-field" onSubmit={(e) => { e.preventDefault(); if (received) payCash(received); }}>
                <Field label={t('pay.received')}>
                  <MoneyInput value={received} onChange={setReceived} />
                </Field>
                {received !== null && received >= remaining && <span className="change-preview">{t('pay.change')}: <span className="num strong">{money(received - remaining)}</span></span>}
                <button type="submit" className="btn btn-primary" disabled={!received || busy}>{t('pay.add')}</button>
              </form>
            </div>
          )}

          {(method === 'card' || method === 'cliq' || method === 'wallet') && (
            <form className="inline-field" onSubmit={(e) => { e.preventDefault(); if (usable > 0) add({ method, amountFils: usable, reference }); }}>
              <Field label={t('pay.amount')}><MoneyInput value={amount} onChange={setAmount} /></Field>
              <Field label={t('pay.reference')}><input className="input" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} /></Field>
              <button type="submit" className="btn btn-primary btn-lg" disabled={usable <= 0 || busy}>{t('pay.add')} {money(usable)}</button>
            </form>
          )}

          {method === 'credit' && (
            <div className="stack">
              <form className="inline-field" onSubmit={(e) => { e.preventDefault(); void checkCode(); }}>
                <Field label={t('pay.creditCode')} error={codeError}>
                  <input className="input mono" dir="ltr" inputMode="numeric" value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 12)); setBalance(null); }} />
                </Field>
                <button type="submit" className="btn">{t('pay.check')}</button>
                {balance !== null && <span className="muted">{t('pay.balance', { amount: money(balance) })}</span>}
              </form>
              <button type="button" className="btn btn-primary btn-lg" disabled={usable <= 0 || busy} onClick={() => add({ method: 'credit', amountFils: usable, creditCode: code.trim() })}>
                {t('pay.add')} {money(usable)}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="stack">
          {change > 0 && <p className="change-big">{t('pay.change')}: <span className="num">{money(change)}</span></p>}
          <button type="button" className="btn btn-primary btn-xl" disabled={busy} onClick={() => void finish(payments)}>{t('pay.complete')}</button>
        </div>
      )}
      {busy && <p className="muted">{t('common.loading')}</p>}
    </Modal>
  );
}
