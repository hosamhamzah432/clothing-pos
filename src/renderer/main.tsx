import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import './styles.css';
import { AppProvider } from './AppContext.tsx';
import { App } from './App.tsx';
import { callRaw } from './api.ts';

async function start() {
  const root = createRoot(document.getElementById('root')!);
  const r = await callRaw('app.status', undefined);
  if (!r.ok) {
    root.render(<p className="fatal">{r.error.message}</p>);
    return;
  }
  root.render(
    <AppProvider initial={r.data}>
      <App />
    </AppProvider>,
  );
}

void start();
