/** @type {import('tailwindcss').Config} */
// Colours are CSS variables (src/index.css), so light and dark switch together.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: { DEFAULT: v('canvas'), sunk: v('canvas-sunk') },
        panel: v('panel'),
        line: 'var(--line)',
        fg: { DEFAULT: v('fg'), soft: 'var(--fg-soft)', faint: 'var(--fg-faint)' },
        muted: 'var(--fg-soft)',
        accent: { DEFAULT: v('accent'), deep: v('accent-deep') },
        'on-accent': v('on-accent'),
      },
      fontFamily: {
        sans: ['"DM Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Fraunces', 'Georgia', 'serif'],
        technical: ['"DM Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '1.25rem', panel: '1.5rem' },
      boxShadow: {
        card: '0 1px 2px #3b2a1d0d, 0 6px 16px -10px #3b2a1d1f',
        pop: '0 2px 6px #3b2a1d12, 0 18px 44px -18px #3b2a1d3d',
      },
    },
  },
  plugins: [],
};
