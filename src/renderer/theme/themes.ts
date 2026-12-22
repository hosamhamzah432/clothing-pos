// Built-in themes. Each sets the design tokens used by styles.css.
export interface Theme {
  id: string;
  dark: boolean;
  /** A shop's own brand theme: not offered in the theme picker, always used by that shop. */
  storeOnly?: boolean;
  tokens: Record<string, string>;
}

const base = {
  '--success': '#23794F',
  '--warn': '#A35F00',
  '--danger': '#B42318',
};

export const THEMES: Theme[] = [
  {
    // Assaf Sport: the deep green and gold of its logo.
    id: 'assaf',
    dark: false,
    storeOnly: true,
    tokens: {
      ...base,
      '--bg': '#F1F6F5',
      '--surface': '#FFFFFF',
      '--surface-2': '#E4EEEC',
      '--ink': '#0C2524',
      '--ink-2': '#2C4846',
      '--muted': '#587170',
      '--line': '#D0DEDC',
      '--accent': '#005859',
      '--accent-ink': '#FFFFFF',
      '--rail': '#004443',
      '--rail-ink': '#FFFFFF',
      '--rail-muted': '#A6C8C5',
      '--selvedge': '#FDCD01',
      '--brand-gold': '#FDCD01',
    },
  },
  {
    id: 'selvedge',
    dark: false,
    tokens: {
      ...base,
      '--bg': '#F3F5F8',
      '--surface': '#FFFFFF',
      '--surface-2': '#ECEFF4',
      '--ink': '#172033',
      '--ink-2': '#46506A',
      '--muted': '#6F788C',
      '--line': '#DCE1E8',
      '--accent': '#23408E',
      '--accent-ink': '#FFFFFF',
      '--rail': '#172033',
      '--rail-ink': '#E6EAF2',
      '--rail-muted': '#8D97AD',
      '--selvedge': '#C8363D',
    },
  },
  {
    id: 'indigo-night',
    dark: true,
    tokens: {
      '--success': '#4CC38A',
      '--warn': '#E6A23C',
      '--danger': '#F0716A',
      '--bg': '#0E1420',
      '--surface': '#161E2E',
      '--surface-2': '#1E283B',
      '--ink': '#E7ECF5',
      '--ink-2': '#B5BFD2',
      '--muted': '#8892A8',
      '--line': '#2A3550',
      '--accent': '#8EA8F0',
      '--accent-ink': '#0E1420',
      '--rail': '#0A0F19',
      '--rail-ink': '#E7ECF5',
      '--rail-muted': '#7D879C',
      '--selvedge': '#E0565C',
    },
  },
  {
    id: 'olive',
    dark: false,
    tokens: {
      ...base,
      '--bg': '#F4F4EF',
      '--surface': '#FFFFFF',
      '--surface-2': '#ECEDE4',
      '--ink': '#22261A',
      '--ink-2': '#4D533F',
      '--muted': '#747A66',
      '--line': '#DDDFD2',
      '--accent': '#4E5D23',
      '--accent-ink': '#FFFFFF',
      '--rail': '#262B1C',
      '--rail-ink': '#ECEEE3',
      '--rail-muted': '#9CA28B',
      '--selvedge': '#C9A13B',
    },
  },
  {
    id: 'rosewood',
    dark: false,
    tokens: {
      ...base,
      '--bg': '#F7F3F4',
      '--surface': '#FFFFFF',
      '--surface-2': '#F0E8EA',
      '--ink': '#2B1A20',
      '--ink-2': '#5A4249',
      '--muted': '#87707A',
      '--line': '#E6DADE',
      '--accent': '#8A2E4F',
      '--accent-ink': '#FFFFFF',
      '--rail': '#2B1A20',
      '--rail-ink': '#F4EBEE',
      '--rail-muted': '#A68C95',
      '--selvedge': '#D9B26A',
    },
  },
  {
    id: 'sand',
    dark: false,
    tokens: {
      ...base,
      '--bg': '#F6F3EE',
      '--surface': '#FFFFFF',
      '--surface-2': '#EFE9E0',
      '--ink': '#2A2219',
      '--ink-2': '#5B4E3E',
      '--muted': '#857864',
      '--line': '#E4DCCF',
      '--accent': '#875A1C',
      '--accent-ink': '#FFFFFF',
      '--rail': '#2E261C',
      '--rail-ink': '#F3EDE3',
      '--rail-muted': '#A99A84',
      '--selvedge': '#2F6E6A',
    },
  },
];

export function findTheme(id: string): Theme {
  // Never falls back to a shop's own brand theme.
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === 'selvedge')!;
}

export function applyTheme(themeId: string, accent: string | null): void {
  const theme = findTheme(themeId);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.tokens)) root.style.setProperty(k, v);
  if (accent) {
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-ink', readableInk(accent));
  }
  root.dataset.dark = theme.dark ? 'true' : 'false';
  root.style.colorScheme = theme.dark ? 'dark' : 'light';
}

/** White or near-black text, whichever reads better on the given color. */
export function readableInk(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  return lum > 0.4 ? '#101521' : '#FFFFFF';
}
