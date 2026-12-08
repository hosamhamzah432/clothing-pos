// Interface icons: 24px grid, 1.75 stroke, drawn for this app.
const PATHS: Record<string, string> = {
  sell: 'M4 7h16l-1.3 11.2a2 2 0 0 1-2 1.8H7.3a2 2 0 0 1-2-1.8L4 7Zm4 0V6a4 4 0 0 1 8 0v1',
  inventory: 'M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3Zm0 0v18M3.5 7.5 12 12l8.5-4.5',
  reports: 'M5 20V10m7 10V4m7 16v-7',
  expenses: 'M4 6.5h16v11H4zM4 10h16M8 14.5h3',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Zm7.4-1.7.9.7-1.6 2.8-1.1-.3a7.6 7.6 0 0 1-1.6.9l-.3 1.2h-3.2l-.3-1.2a7.6 7.6 0 0 1-1.6-.9l-1.1.3-1.6-2.8.9-.7a7.4 7.4 0 0 1 0-1.9l-.9-.7 1.6-2.8 1.1.3c.5-.4 1-.7 1.6-.9l.3-1.2h3.2l.3 1.2c.6.2 1.1.5 1.6.9l1.1-.3 1.6 2.8-.9.7a7.4 7.4 0 0 1 0 1.9Z',
  lock: 'M7 10.5V8a5 5 0 0 1 10 0v2.5M5.5 10.5h13v9h-13z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z',
  close: 'M6 6l12 12M18 6 6 18',
  backspace: 'M9 5h11v14H9l-6-7 6-7Zm3 4 5 6m0-6-5 6',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5 10 17l9-10',
  image: 'M4 5h16v14H4zM4 15l4.5-4.5L13 15l2.5-2.5L20 17M15.5 9.5h.01',
  search: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
};

export function Icon({ name, size = 22 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
