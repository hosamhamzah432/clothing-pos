import { useState } from 'react';
import type { AppSettings } from '../../../shared/types.ts';
import { formatMoney } from '../../../shared/money.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { THEMES, applyTheme } from '../../theme/themes.ts';
import type { MessageKey } from '../../i18n/i18n.ts';

export function AppearanceTab() {
  const { t, status, setStatus, run, toast, language } = useApp();
  const [look, setLook] = useState(status.settings.appearance);
  const [region, setRegion] = useState(status.settings.region);

  const saveLook = async (next: AppSettings['appearance']) => {
    setLook(next);
    applyTheme(next.themeId, next.accent);
    try {
      const settings = await run('settings.update', { key: 'appearance', value: next });
      setStatus({ ...status, settings });
    } catch {
      applyTheme(status.settings.appearance.themeId, status.settings.appearance.accent);
      setLook(status.settings.appearance);
    }
  };

  const saveRegion = async () => {
    try {
      const settings = await run('settings.update', { key: 'region', value: region });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const c = region.currency;

  return (
    <div className="stack">
      <div className="panel">
        <header className="panel-head"><h2>{t('appearance.theme')}</h2></header>
        <div className="theme-grid">
          {THEMES.filter((th) => !th.storeOnly).map((th) => (
            <button
              key={th.id}
              type="button"
              className={look.themeId === th.id ? 'theme-card on' : 'theme-card'}
              onClick={() => void saveLook({ ...look, themeId: th.id })}
              aria-pressed={look.themeId === th.id}
            >
              <span className="theme-swatch" style={{ background: th.tokens['--bg'] }}>
                <span style={{ background: th.tokens['--rail'] }} />
                <span style={{ background: th.tokens['--selvedge'], width: 3 }} />
                <span className="theme-swatch-main">
                  <i style={{ background: th.tokens['--surface'], borderColor: th.tokens['--line'] }} />
                  <i style={{ background: th.tokens['--accent'] }} />
                </span>
              </span>
              <span className="theme-name">{t(`theme.${th.id}` as MessageKey)}</span>
            </button>
          ))}
        </div>
        <div className="accent-row">
          <Field label={t('appearance.accent')} hint={t('appearance.accentHelp')}>
            <div className="row-actions">
              <input
                type="color"
                className="color-input"
                value={look.accent ?? THEMES.find((x) => x.id === look.themeId)?.tokens['--accent'] ?? '#23408E'}
                onChange={(e) => setLook({ ...look, accent: e.target.value.toUpperCase() })}
                onBlur={() => void saveLook(look)}
              />
              {look.accent && (
                <button type="button" className="btn btn-ghost" onClick={() => void saveLook({ ...look, accent: null })}>
                  {t('appearance.useThemeAccent')}
                </button>
              )}
            </div>
          </Field>
        </div>
      </div>

      <form className="panel" onSubmit={(e) => { e.preventDefault(); void saveRegion(); }}>
        <header className="panel-head"><h2>{t('appearance.language')}</h2><p className="muted">{t('appearance.languageHelp')}</p></header>
        <div className="grid-2">
          <Field label={t('appearance.language')}>
            <select className="input" value={region.language} onChange={(e) => setRegion({ ...region, language: e.target.value as 'en' | 'ar' })}>
              <option value="en">{t('common.english')}</option>
              <option value="ar">{t('common.arabic')}</option>
            </select>
          </Field>
          <Field label={t('appearance.digits')}>
            <select className="input" value={region.digits} onChange={(e) => setRegion({ ...region, digits: e.target.value as 'western' | 'arabic' })}>
              <option value="western">{t('appearance.digitsWestern')}</option>
              <option value="arabic">{t('appearance.digitsArabic')}</option>
            </select>
          </Field>
          <Field label={t('appearance.weekStart')}>
            <select className="input" value={region.weekStart ?? 6} onChange={(e) => setRegion({ ...region, weekStart: Number(e.target.value) as 0 | 1 | 6 })}>
              <option value={6}>{t('appearance.saturday')}</option>
              <option value={0}>{t('appearance.sunday')}</option>
              <option value={1}>{t('appearance.monday')}</option>
            </select>
          </Field>
        </div>
        <h3 className="sub-heading">{t('appearance.currency')}</h3>
        <div className="grid-2">
          <Field label={t('appearance.symbol')}>
            <input className="input" dir="ltr" maxLength={6} value={c.symbol} onChange={(e) => setRegion({ ...region, currency: { ...c, symbol: e.target.value } })} />
          </Field>
          <Field label={t('appearance.symbolAr')}>
            <input className="input" dir="rtl" maxLength={6} value={c.symbolAr} onChange={(e) => setRegion({ ...region, currency: { ...c, symbolAr: e.target.value } })} />
          </Field>
          <Field label={t('appearance.decimals')}>
            <select className="input" value={c.decimals} onChange={(e) => setRegion({ ...region, currency: { ...c, decimals: Number(e.target.value) } })}>
              {[0, 1, 2, 3].map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          <Field label={t('appearance.position')}>
            <select className="input" value={c.symbolPosition} onChange={(e) => setRegion({ ...region, currency: { ...c, symbolPosition: e.target.value as 'before' | 'after' } })}>
              <option value="after">{t('appearance.after')}</option>
              <option value="before">{t('appearance.before')}</option>
            </select>
          </Field>
        </div>
        <p className="preview-line">
          <span className="muted">{t('appearance.preview')}</span>
          <strong className="num">{formatMoney(12500, c, { language, digits: region.digits })}</strong>
        </p>
        <div className="form-actions">
          <button type="submit" className="btn btn-primary">{t('common.save')}</button>
        </div>
      </form>
    </div>
  );
}
