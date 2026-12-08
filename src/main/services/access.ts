import type { Db } from '../db/db.ts';
import type { Session } from '../../shared/types.ts';
import { DURESS_BLOCKED_ACTIONS, PRIVACY_VIEW_ACTIONS, type ActionKey, type Level } from '../../shared/permissions.ts';
import { AppError } from './errors.ts';
import type { Actor } from './audit.ts';
import type { Auth } from './auth.ts';
import { roleLevel } from './roles.ts';

/** The level this session has for an action, taking the session mode into account. */
export function sessionLevel(db: Db, session: Session, action: ActionKey): Level {
  if (session.mode === 'privacy') return PRIVACY_VIEW_ACTIONS.has(action) ? 'allowed' : 'denied';
  if (session.mode === 'duress' && DURESS_BLOCKED_ACTIONS.has(action)) return 'denied';
  return roleLevel(db, { id: session.roleId, key: session.roleKey, isAdmin: session.isAdmin }, action);
}

/**
 * Throws unless the session may do the action now. For "needs approval" actions, an approval
 * code must come with the request; the approver is returned so it can be recorded.
 */
export function guard(db: Db, auth: Auth, session: Session, action: ActionKey, approvalCode?: string | null): Actor {
  const level = sessionLevel(db, session, action);
  const actor: Actor = { userId: session.userId, mode: session.mode };
  if (level === 'allowed') return actor;
  if (level === 'denied') throw new AppError('denied', 'You don’t have access to this.', { action });
  if (!approvalCode) throw new AppError('approval_required', 'This needs approval.', { action });
  const { approverId } = auth.approve(approvalCode, action);
  return { ...actor, approverId };
}

/** On-screen figure for this session. Privacy view shows a share of the real amount; nothing stored changes. */
export function displayAmount(session: Session, fils: number, privacyPct: number): number {
  if (session.mode !== 'privacy') return fils;
  return Math.round((fils * privacyPct) / 100);
}
