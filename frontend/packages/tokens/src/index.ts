// Design tokens shared by the desktop web UI and the mobile app (roadmap F12).
// Values only; each app turns them into its own styling (CSS variables on the web).
// Look: "Day Sky · Navy & Mint" (see DESIGN.md).

export type ColorSet = {
  ground: string;
  surface: string;
  surfaceSoft: string;
  ink: string;
  inkMuted: string;
  inkSubtle: string;
  line: string;
  // Edge of form controls (inputs, checkboxes): at least 3:1 against the surfaces.
  controlBorder: string;
  navy: string;
  onNavy: string;
  onNavyMuted: string;
  mint: string;
  mintStrong: string;
  onMint: string;
  onMintBright: string;
  mintTint: string;
  coral: string;
  coralBar: string;
  coralTint: string;
  teal: string;
  tealBar: string;
  tealTint: string;
  indigo: string;
  indigoBar: string;
  indigoTint: string;
  warning: string;
  warningTint: string;
  danger: string;
  dangerTint: string;
  focusRing: string;
  shadow: string;
};

export const color: ColorSet = {
  ground: '#f2f5f8',
  surface: '#ffffff',
  surfaceSoft: '#edf1f6',
  ink: '#14233a',
  inkMuted: '#53627a',
  inkSubtle: '#5e6b7e',
  line: '#d6dde7',
  controlBorder: '#7a889d',
  navy: '#14233a',
  onNavy: '#ffffff',
  onNavyMuted: '#b4c2d6',
  mint: '#12b39b',
  mintStrong: '#0a796a',
  onMint: '#ffffff',
  onMintBright: '#06231e',
  mintTint: '#dcf3ee',
  coral: '#a8401f',
  coralBar: '#d9663f',
  coralTint: '#fbe9e1',
  teal: '#14695d',
  tealBar: '#1a9c86',
  tealTint: '#dcf3ee',
  indigo: '#3a50b0',
  indigoBar: '#5b72d6',
  indigoTint: '#e4e9fa',
  warning: '#8a5300',
  warningTint: '#fff3dc',
  danger: '#b42323',
  dangerTint: '#fdeaea',
  focusRing: '#0a796a',
  shadow: 'rgba(20, 35, 58, 0.08)',
};

// The same roles at night (follows the system's dark setting).
export const darkColor: ColorSet = {
  ground: '#0d1522',
  surface: '#162132',
  surfaceSoft: '#1d2a3f',
  ink: '#e8eef6',
  inkMuted: '#a3b1c6',
  inkSubtle: '#8f9db3',
  line: '#2a3850',
  controlBorder: '#66768f',
  navy: '#1e3150',
  onNavy: '#ffffff',
  onNavyMuted: '#b4c2d6',
  mint: '#2fd0b5',
  mintStrong: '#2fd0b5',
  onMint: '#06231e',
  onMintBright: '#06231e',
  mintTint: '#163a37',
  coral: '#ff9a7a',
  coralBar: '#ff9a7a',
  coralTint: '#3a2422',
  teal: '#4fd1bd',
  tealBar: '#4fd1bd',
  tealTint: '#173835',
  indigo: '#9fb0ff',
  indigoBar: '#9fb0ff',
  indigoTint: '#232d52',
  warning: '#ffcf7a',
  warningTint: '#3a2f17',
  danger: '#ff8a8a',
  dangerTint: '#3d1c1f',
  focusRing: '#2fd0b5',
  shadow: 'rgba(0, 0, 0, 0.35)',
};

// Spacing steps in pixels.
export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

// Corner radius in pixels. Cards are soft; buttons and navigation are pills.
export const radius = {
  xs: 7,
  sm: 10,
  md: 14,
  lg: 24,
  pill: 999,
} as const;

export const font = {
  text: "'Manrope', 'Segoe UI', system-ui, -apple-system, sans-serif",
} as const;

// Font sizes in pixels.
export const fontSize = {
  label: 12,
  small: 13,
  body: 15,
  lead: 18,
  title: 22,
  heading: 30,
  display: 60,
} as const;

export const motion = {
  fast: 140,
  base: 220,
  easeOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
} as const;

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function colorVariables(set: ColorSet): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(set)) vars[`--color-${kebab(name)}`] = value;
  return vars;
}

// All light-theme tokens as CSS custom properties, for example { '--color-mint': '#12b39b' }.
export function cssVariables(): Record<string, string> {
  const vars: Record<string, string> = colorVariables(color);
  for (const [name, value] of Object.entries(space)) vars[`--space-${name}`] = `${value}px`;
  for (const [name, value] of Object.entries(fontSize)) vars[`--font-size-${name}`] = `${value}px`;
  for (const [name, value] of Object.entries(radius)) vars[`--radius-${name}`] = `${value}px`;
  vars['--font-text'] = font.text;
  vars['--motion-fast'] = `${motion.fast}ms`;
  vars['--motion-base'] = `${motion.base}ms`;
  vars['--ease-out'] = motion.easeOut;
  return vars;
}

const block = (vars: Record<string, string>) =>
  Object.entries(vars)
    .map(([name, value]) => `${name}:${value};`)
    .join('');

// A stylesheet with the light tokens on :root, the dark colours when the system is in dark mode,
// and data-theme="light" / "dark" on <html> to force one of them.
export function cssText(): string {
  const dark = block(colorVariables(darkColor));
  return (
    `:root{${block(cssVariables())}}` +
    `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}` +
    `:root[data-theme="dark"]{${dark}}`
  );
}
