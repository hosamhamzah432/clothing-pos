import { useApp } from './AppContext.tsx';
import { Setup } from './screens/Setup.tsx';
import { Login } from './screens/Login.tsx';
import { Shell } from './screens/Shell.tsx';
import { AssafGate, AssafSetup } from './screens/stores.tsx';

export function App() {
  const { status } = useApp();
  // Assaf Sport has its own setup and opening screen (no username or PIN needed to sell).
  if (status.store === 'assaf') {
    if (status.setupNeeded) return <AssafSetup />;
    if (!status.session) return <AssafGate />;
  }
  if (status.setupNeeded) return <Setup />;
  if (!status.session) return <Login key={status.store} />;
  // Keyed by shop and session, so nothing on screen carries over from one shop to the other.
  return <Shell key={`${status.store}-${status.session.id}`} />;
}
