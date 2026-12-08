import { useApp } from '../AppContext.tsx';
import type { MessageKey } from '../i18n/i18n.ts';

export function ComingSoon({ phase, textKey }: { phase: number; textKey: MessageKey }) {
  const { t } = useApp();
  return (
    <section className="page">
      <div className="soon">
        <h2>{t('soon.title', { phase })}</h2>
        <p className="muted">{t(textKey)}</p>
      </div>
    </section>
  );
}
