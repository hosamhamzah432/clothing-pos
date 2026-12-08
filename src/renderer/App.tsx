import { useApp } from './AppContext.tsx';
import { Setup } from './screens/Setup.tsx';
import { Login } from './screens/Login.tsx';
import { Shell } from './screens/Shell.tsx';

export function App() {
  const { status } = useApp();
  if (status.setupNeeded) return <Setup />;
  if (!status.session) return <Login />;
  return <Shell key={status.session.id} />;
}
