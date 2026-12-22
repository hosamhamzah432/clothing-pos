import { useState } from 'react';
import type { ApiErrorShape } from '../../shared/types.ts';
import { useApp } from '../AppContext.tsx';
import { CodePad } from './CodePad.tsx';
import { Modal } from './Modal.tsx';

interface Props {
  actionLabel: string;
  onSubmit(code: string): Promise<ApiErrorShape | null>;
  onCancel(): void;
}

export function ApprovalDialog({ actionLabel, onSubmit, onCancel }: Props) {
  const { t, errorText, status } = useApp();
  const assaf = status.store === 'assaf';
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={t('approval.title')} onClose={onCancel} size="sm">
      <p className="muted">{assaf ? t('st2.approvalBody', { action: actionLabel }) : t('approval.body', { action: actionLabel })}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <CodePad
        defaultUsername={assaf ? 'owner' : ''}
        submitLabel={t('approval.approve')}
        onSubmit={async (username, pin) => {
          // An approval is the approver's username and PIN together.
          const e = await onSubmit(`${username}:${pin}`);
          setError(e ? errorText(e) : null);
        }}
      />
    </Modal>
  );
}
