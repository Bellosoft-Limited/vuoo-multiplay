// Colour tokens of the game, in a light and a dark theme that follow `prefers-color-scheme` like the platform does
// (light by default). The screens use only the semantic tokens (`--vm-*`); the scales below are the raw ramps they
// are picked from. Neutrals carry the structure; the two team colours are reserved for marks, the identity stripe
// and the side cards, so no screen is dominated by them. Every text and mark pair is checked for contrast in
// `palette.test.ts` (WCAG AA).

/** Raw ramps (Tailwind-compatible values): slate neutrals, sky for X, orange for O, amber and red for states. */
export const RAMPS = {
  slate: {
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
    950: '#020617',
  },
  sky: {
    100: '#e0f2fe',
    300: '#7dd3fc',
    400: '#38bdf8',
    600: '#0284c7',
    700: '#0369a1',
    900: '#0c4a6e',
  },
  orange: {
    100: '#ffedd5',
    800: '#9a3412',
    300: '#fdba74',
    400: '#fb923c',
    600: '#ea580c',
    700: '#c2410c',
    900: '#7c2d12',
  },
  amber: {
    100: '#fef3c7',
    200: '#fde68a',
    400: '#fbbf24',
    700: '#b45309',
    900: '#78350f',
    950: '#451a03',
  },
  red: { 50: '#fef2f2', 100: '#fee2e2', 400: '#f87171', 700: '#b91c1c', 950: '#450a0a' },
} as const;

const { slate, sky, orange, amber, red } = RAMPS;

export type Theme = Record<string, string>;

export const LIGHT: Theme = {
  bg: slate[100],
  surface: '#ffffff',
  cell: slate[100],
  raised: '#ffffff',
  hover: slate[100],
  press: slate[200],
  border: slate[300],
  borderStrong: slate[500],
  text: slate[900],
  textMuted: slate[600],
  x: sky[700],
  o: orange[800],
  xSoft: sky[100],
  oSoft: orange[100],
  stripeX: sky[600],
  stripeO: orange[600],
  highlight: amber[700],
  highlightSoft: amber[100],
  winSoft: amber[200],
  line: slate[200],
  danger: red[700],
  dangerSoft: red[100],
  primary: slate[900],
  onPrimary: slate[50],
  scrim: 'rgb(15 23 42 / .5)',
  shadow: 'rgb(15 23 42 / .18)',
  edge: slate[300],
  success: '#15803d',
  successEdge: '#166534',
  onSuccess: '#ffffff',
  gold: amber[400],
  goldEdge: amber[700],
  onGold: amber[950],
  bannerX: sky[700],
  bannerXEdge: sky[900],
  bannerO: orange[700],
  bannerOEdge: orange[900],
  onBanner: '#ffffff',
};

export const DARK: Theme = {
  bg: slate[900],
  surface: '#111c33',
  cell: '#27354d',
  raised: slate[800],
  hover: slate[700],
  press: slate[900],
  border: slate[600],
  borderStrong: slate[400],
  text: slate[50],
  textMuted: slate[400],
  x: sky[400],
  o: orange[400],
  xSoft: sky[900],
  oSoft: orange[900],
  stripeX: sky[400],
  stripeO: orange[400],
  highlight: amber[400],
  highlightSoft: slate[700],
  winSoft: '#854d0e',
  line: slate[700],
  danger: red[400],
  dangerSoft: red[950],
  primary: slate[50],
  onPrimary: slate[900],
  scrim: 'rgb(2 6 23 / .72)',
  shadow: 'rgb(0 0 0 / .45)',
  edge: slate[950],
  success: '#22c55e',
  successEdge: '#15803d',
  onSuccess: '#052e16',
  gold: amber[400],
  goldEdge: amber[700],
  onGold: amber[950],
  bannerX: sky[700],
  bannerXEdge: sky[900],
  bannerO: orange[700],
  bannerOEdge: orange[900],
  onBanner: '#ffffff',
};

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const declarations = (theme: Theme) =>
  Object.entries(theme)
    .map(([name, value]) => `--vm-${kebab(name)}: ${value};`)
    .join(' ');

/** Light tokens on `.vm-root` and `.vm-dialog-backdrop`, dark ones when the system asks for them. */
export const PALETTE_CSS = `
.vm-root, .vm-dialog-backdrop, .vm-reaction-feed { ${declarations(LIGHT)} color-scheme: light; }
@media (prefers-color-scheme: dark) {
  .vm-root, .vm-dialog-backdrop, .vm-reaction-feed { ${declarations(DARK)} color-scheme: dark; }
}
`;
