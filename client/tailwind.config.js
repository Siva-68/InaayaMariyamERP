/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // INAAYA ENTERPRISES red-brown, white, and black theme
        primary:   '#8B1E1E',
        'primary-dark':  '#5C1414',
        'primary-light': '#FDF4F4',
        background: '#FAF8F7',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'Arial', 'sans-serif'],
        serif: ['"Times New Roman"', 'Times', 'Baskerville', 'Georgia', 'serif'],
        mono: ['"Courier New"', 'Courier', 'monospace'],
        georgia: ['Georgia', '"Times New Roman"', 'serif'],
      },
      minHeight: {
        touch: '44px',   // minimum accessible touch target
      },
      minWidth: {
        touch: '44px',
      },
    },
  },
  plugins: [],
};
