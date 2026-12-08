import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, 'App.tsx'),
    path.join(__dirname, 'main.tsx'),
    path.join(__dirname, 'components/**/*.{ts,tsx}'),
    path.join(__dirname, 'pages/**/*.{ts,tsx}'),
    path.join(__dirname, 'lib/**/*.{ts,tsx}'),
    path.join(__dirname, 'auth/**/*.{ts,tsx}'),
  ],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        'body-foreground': 'hsl(var(--body-foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        warning: {
          DEFAULT: 'hsl(var(--warning))',
          foreground: 'hsl(var(--warning-foreground))',
        },
        success: {
          DEFAULT: 'hsl(var(--success))',
          foreground: 'hsl(var(--success-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        sidebar: 'hsl(var(--sidebar))',
        slate: 'hsl(var(--slate))',
        gold: {
          DEFAULT: 'hsl(var(--gold))',
          ink: 'hsl(var(--gold-ink))',
          soft: 'hsl(var(--gold-soft))',
        },
        stone: 'hsl(var(--stone))',
        info: {
          DEFAULT: 'hsl(var(--info))',
          soft: 'hsl(var(--info-soft))',
        },
        'success-soft': 'hsl(var(--success-soft))',
        'warning-soft': 'hsl(var(--warning-soft))',
        'destructive-soft': 'hsl(var(--destructive-soft))',
        rail: {
          DEFAULT: 'hsl(var(--rail))',
          raised: 'hsl(var(--rail-raised))',
          border: 'hsl(var(--rail-border))',
          foreground: 'hsl(var(--rail-foreground))',
          muted: 'hsl(var(--rail-muted))',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
        display: ['var(--font-display)'],
      },
      boxShadow: {
        sheet: 'var(--shadow-sheet)',
        float: 'var(--shadow-float)',
      },
      transitionTimingFunction: {
        knight: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
    },
  },
  plugins: [],
}
