/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./index.html', './app.js'],
  theme: {
    extend: {
      colors: {
        knavy: '#0B1B3F',
        ksky: '#38BDF8',
        kskyDark: '#0284C7',
        kmint: '#5EEAD4',
        kyellow: '#FDE047',
        kcoral: '#FB7185'
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace']
      }
    }
  },
  plugins: []
};
