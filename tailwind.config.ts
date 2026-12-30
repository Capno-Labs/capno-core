import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

// Semantic theme colors route through the CSS variables in globals.css
// (dark default, [data-theme='light'] override). RGB-triple vars keep
// Tailwind alpha modifiers (`bg-surface/95`) working.
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // The run screen's three columns (monitor, panel, Controls). 1440
      // keeps iPad Pro 12.9" landscape (1366 CSS px) on the two-column
      // layout — `xl` would cramp it.
      screens: {
        desk: '1440px',
      },
      colors: {
        surface: v('surface'),
        panel: v('panel'),
        'panel-2': v('panel-2'),
        'panel-3': v('panel-3'),
        line: v('line'),
        'line-2': v('line-2'),
        ink: v('ink'),
        'ink-2': v('ink-2'),
        muted: v('muted'),
        faint: v('faint'),
        // Brand blue — the one interactive accent, continued from capno.app.
        // `brand` is for FILLS (white text on it); `brand-strong` is the
        // text/link colour (plain brand is only 3.1:1 on the dark surface).
        brand: {
          DEFAULT: v('brand'),
          strong: v('brand-strong'),
          soft: v('brand-soft'),
          hover: v('brand-hover'),
        },
        'on-brand': '#ffffff',
        'on-brand-hover': v('on-brand-hover'),
        focus: v('focus'),
        // The logo's colour on the app surface: white in the dark theme,
        // cobalt in the light one (docs/brand.md). On blue posters use white.
        logo: v('logo'),
        // Caution states (orange). Amber is deliberately NOT a UI colour: it
        // is reserved for EtCO2 (`vital-etco2`). The guard
        // in src/lib/designGuard.test.ts fails on any `*-amber` class, because
        // with no DEFAULT here a stray `bg-amber` would compile to nothing.
        warn: { DEFAULT: v('warn'), strong: v('warn-strong'), soft: v('warn-soft') },
        'on-warn': '#0d1725',
        // Ink for text on a green fill ("Observed" marks).
        'on-green': '#0d1a10',
        // Note: `extend` DEEP-merges these into Tailwind's built-in
        // green/red/cyan/violet scales, so numeric classes (`red-300`) still
        // compile with the default palette values and are NOT theme-aware.
        green: { DEFAULT: v('green'), soft: v('green-soft') },
        red: { DEFAULT: v('red'), solid: v('red-solid'), soft: v('red-soft') },
        cyan: { DEFAULT: v('cyan'), soft: v('cyan-soft') },
        violet: { DEFAULT: v('violet'), soft: v('violet-soft') },
        // Event categories: a fixed colour language shared by the run screen
        // and the editor. Mid-weight hues that read in both themes; always
        // paired with the category label, never used for text.
        cat: {
          physiology: '#ef4444',
          airway: '#0ea5e9',
          circulation: '#f43f5e',
          drug: '#10b981',
          equipment: '#f59e0b',
          surgical: '#f97316',
          resolution: '#14b8a6',
        },
        // Poster surfaces (.surface-blue / .surface-ink): theme-invariant
        // literals from the landing page.
        poster: {
          blue: '#0754f8',
          ink: '#0d1725',
          raised: '#142338',
          tint: '#f6f9fc',
          muted: '#dce7ff',
          line: '#8daeed',
        },
        // Always-dark monitor domain: literal hex on purpose — the patient
        // monitor is theme-invariant in both light and dark app themes.
        monitor: {
          bg: '#080a08',
          panel: '#11140f',
          grid: '#293027',
          ink: '#dce3d9',
          // "Connection lost" banner over the monitor.
          'stale-bg': '#452020',
          'stale-ink': '#ff9999',
          'stale-line': '#7f1d1d',
        },
        vital: {
          ecg: '#73ef82',
          spo2: '#38bdf8',
          nibp: '#f87171',
          etco2: '#facc15',
          temp: '#e879f9',
          agent: '#fb923c',
        },
      },
      borderRadius: {
        card: 'var(--radius-card)',
        ctl: 'var(--radius-ctl)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        lift: 'var(--shadow-lift)',
        pop: 'var(--shadow-pop)',
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
        // Inter Tight 900 caps subset, loaded in src/app/layout.tsx. Use via
        // the `.display` class; see the usage rule in globals.css.
        display: ['var(--font-display-face)', 'Arial Black', 'Arial', 'sans-serif'],
      },
      transitionTimingFunction: {
        // The landing page's single motion token.
        brand: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
      },
      keyframes: {
        'alarm-flash': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
        // One twitch of a train-of-four: the bar jumps up from the baseline.
        twitch: {
          '0%': { transform: 'scaleY(0)' },
          '100%': { transform: 'scaleY(1)' },
        },
        'char-pop': {
          '0%': { transform: 'scale(0.7)', opacity: '0' },
          '60%': { transform: 'scale(1.12)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%': { transform: 'translateX(-6px)' },
          '40%': { transform: 'translateX(6px)' },
          '60%': { transform: 'translateX(-4px)' },
          '80%': { transform: 'translateX(4px)' },
        },
        'crt-line': {
          '0%': { transform: 'scaleX(0)', opacity: '0' },
          '30%': { opacity: '1' },
          '100%': { transform: 'scaleX(1)', opacity: '1' },
        },
        'crt-fade': {
          '0%': { opacity: '1' },
          '40%': { opacity: '0.6' },
          '60%': { opacity: '1' },
          '100%': { opacity: '0', visibility: 'hidden' },
        },
        'pop-in': {
          '0%': { transform: 'scale(0.9)', opacity: '0' },
          '70%': { transform: 'scale(1.04)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        // One-time headline reveal on entry screens (the landing poster's).
        'poster-rise': {
          '0%': { opacity: '0', transform: 'translateY(0.3em)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'event-fire': {
          '0%': { transform: 'scale(0.97)', boxShadow: '0 0 0 0 rgba(122, 167, 255, 0.55)' },
          '100%': { transform: 'scale(1)', boxShadow: '0 0 0 10px rgba(122, 167, 255, 0)' },
        },
      },
      animation: {
        'alarm-flash': 'alarm-flash 1s ease-in-out infinite',
        twitch: 'twitch 120ms ease-out backwards',
        'char-pop': 'char-pop 180ms ease-out',
        shake: 'shake 350ms ease-in-out',
        'crt-line': 'crt-line 450ms ease-out both',
        'crt-fade': 'crt-fade 450ms ease-in 750ms both',
        'pop-in': 'pop-in 400ms ease-out both',
        'event-fire': 'event-fire 350ms ease-out',
        'poster-rise': 'poster-rise 380ms cubic-bezier(0.215, 0.61, 0.355, 1) both',
      },
    },
  },
  plugins: [
    // Viewport-fit cockpit (the live controller only). When the window has
    // room, the run page stops scrolling and each column scrolls on its
    // own, so the monitor preview never leaves the screen. `fit3` is the
    // three-column `desk` layout, `fit2` the two-column layout; `fit` is
    // either (FitMonitor.tsx's FITTED_WINDOW says the same in a script).
    // Anything smaller — windows under 640 px tall or 1024 px wide, a
    // tablet held upright, phones — and print keep ordinary page scroll.
    // These sort BEFORE the screen variants: to override `md:`/`desk:` on
    // the same element, stack them (`desk:fit3:self-stretch`).
    plugin(({ addVariant }) => {
      const three = 'screen and (min-width: 1440px) and (min-height: 640px)';
      // Both need the window 640 px tall: the monitor preview scales itself
      // to the height its column has (FitMonitor.tsx), so a tablet on its
      // side and a laptop fit as well as a desktop.
      const two =
        'screen and (min-width: 1024px) and (max-width: 1439.98px) and (min-height: 640px)';
      addVariant('fit', `@media ${three}, ${two}`);
      addVariant('fit2', `@media ${two}`);
      addVariant('fit3', `@media ${three}`);
      // Height to spare in a fitted window: more than one line of what has
      // just happened, larger traces beside the run sheet.
      addVariant('roomy', '@media screen and (min-width: 1024px) and (min-height: 840px)');
    }),
  ],
};

export default config;
