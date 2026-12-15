import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#AA0082', 600: '#A82181', 50: '#FBEEF8', 100: '#F6D9EF' },
        ink: '#1E1A1D',
        mist: '#F4F2F4',
      },
      fontFamily: { sans: ['Cairo', 'Tajawal', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
};
export default config;
