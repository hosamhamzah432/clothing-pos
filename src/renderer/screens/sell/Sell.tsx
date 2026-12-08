import { useCallback, useEffect, useState } from 'react';
import type { ActionKey, Level } from '../../../shared/permissions.ts';
import type { OpenShiftInfo } from '../../../shared/api.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Checkout } from './Checkout.tsx';

export const SELL_ACTIONS: ActionKey[] = [
  'sale.create', 'sale.hold', 'sale.quick_button', 'sale.attach_customer', 'sale.void_line', 'sale.void_sale',
  'sale.discount_line', 'sale.discount_cart', 'sale.discount_over_limit', 'sale.price_override', 'sale.reprint_receipt',
  'refund.create', 'exchange.create', 'cash.back', 'cash.pay_out', 'cash.pay_in', 'cash.open_drawer_no_sale',
  'shift.open', 'shift.x_report', 'shift.close_z',
];

export function Sell({ active = true }: { active?: boolean }) {
  const { t, run } = useApp();
  const [levels, setLevels] = useState<Record<string, Level> | null>(null);
  const [shift, setShift] = useState<OpenShiftInfo | null | undefined>(undefined);
  const [cash, setCash] = useState<number | null>(null);

  const loadShift = useCallback(() => {
    run('shift.current', undefined).then((r) => setShift(r.shift), () => setShift(null));
  }, [run]);

  useEffect(() => {
    run('access.levels', { actions: SELL_ACTIONS }).then(setLevels, () => setLevels({}));
    loadShift();
  }, [run, loadShift]);

  if (!levels || shift === undefined) return <section className="page"><p className="muted">{t('common.loading')}</p></section>;
  if (levels['sale.create'] === 'denied' || !levels['sale.create']) {
    return <section className="page"><p className="muted">{t('pos.noAccess')}</p></section>;
  }

  if (!shift) {
    return (
      <section className="page">
        <form
          className="panel open-shift"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              setShift((await run('shift.open', { openingCashFils: cash ?? 0 })).shift);
            } catch {
              /* shown as a toast */
            }
          }}
        >
          <header className="panel-head">
            <h2>{t('pos.openShift')}</h2>
            <p className="muted">{t('pos.openShiftHelp')}</p>
          </header>
          <Field label={t('pos.startingCash')}>
            <MoneyInput value={cash} onChange={setCash} placeholder="0" />
          </Field>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-xl">{t('pos.openShift')}</button>
          </div>
        </form>
      </section>
    );
  }

  return <Checkout levels={levels} shift={shift} active={active} onShiftClosed={loadShift} />;
}
