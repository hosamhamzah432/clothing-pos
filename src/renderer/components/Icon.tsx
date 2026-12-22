// Interface icons: 24px grid, 1.75 stroke, drawn for this app.
const PATHS: Record<string, string> = {
  sell: 'M4 7h16l-1.3 11.2a2 2 0 0 1-2 1.8H7.3a2 2 0 0 1-2-1.8L4 7Zm4 0V6a4 4 0 0 1 8 0v1',
  store: 'M4 9.5 5.5 4h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12v8h13v-8M10 20v-5h4v5',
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
  chevronLeft: 'M14.5 6 8.5 12l6 6',
  alert: 'M12 4 2.8 19.5h18.4L12 4Zm0 6v4.5m0 2.5h.01',
  drive: 'M3.5 13.5h17v5h-17zM5 13.5l2-7.5h10l2 7.5M16.5 16h.01M14 16h.01',
  chevronRight: 'M9.5 6l6 6-6 6',
  // Expense categories
  x_rent: 'M4 11 12 4.5 20 11M6 9.5V20h12V9.5M10 20v-5h4v5',
  x_salary: 'M3.5 7h17v10h-17zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6.5 10v4M17.5 10v4',
  x_power: 'M13 3 5.5 13.5H12L11 21l7.5-10.5H12L13 3Z',
  x_phone: 'M7.5 3.5h9v17h-9zM11 17.5h2',
  x_bag: 'M5.5 8h13l-1 12h-11l-1-12Zm3.5 0V6.5a3 3 0 0 1 6 0V8',
  x_tools: 'M14.5 5.5a4 4 0 0 0 4.9 4.9l-8.8 8.8a2 2 0 0 1-2.8-2.8l8.8-8.8a4 4 0 0 0-2.1-2.1Z',
  x_megaphone: 'M4 10v4h3l8 4.5v-13L7 10H4Zm3 4 1.5 5.5h2L9.5 14.6M18 9.5a3 3 0 0 1 0 5',
  x_truck: 'M3 6.5h11v9H3zM14 9.5h3.5l3 3v3H14M7 18.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Zm10 0a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
  x_receipt: 'M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4v-17ZM9 8h6M9 11.5h6M9 15h3.5',
  x_other: 'M6 13.25a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5Zm6 0a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5Zm6 0a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5Z',
};

export function Icon({ name, size = 22 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
