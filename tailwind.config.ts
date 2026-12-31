import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        // Exact Huly Platform font stack (self-hosted WOFF2 in /public/fonts)
        sans: ['"IBM Plex Sans"', "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "Roboto", "sans-serif"],
        display: ['"IBM Plex Sans"', "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "Roboto", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      fontWeight: {
        normal: "400",
        medium: "500",
        semibold: "600",
        bold: "700",
      },
      // Exact Huly Platform typography scale (packages/theme/styles/common.scss)
      // IBM Plex Sans is optically engineered — keep neutral tracking on UI text!
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.01em" }],          // 11px — font-regular-11
        xs: ["0.75rem", { lineHeight: "1.0625rem", letterSpacing: "0em" }],            // 12px — font-regular-12
        "nav": ["0.8125rem", { lineHeight: "1.1875rem", letterSpacing: "0em" }],       // 13px — .an-element__label
        sm: ["0.875rem", { lineHeight: "1.25rem", letterSpacing: "0em" }],             // 14px — --body-font-size
        base: ["0.875rem", { lineHeight: "1.375rem", letterSpacing: "0em" }],          // 14px — Huly default base
        lg: ["1rem", { lineHeight: "1.375rem", letterSpacing: "-0.005em" }],           // 16px — heading-medium-16
        xl: ["1.125rem", { lineHeight: "1.375rem", letterSpacing: "-0.01em" }],        // 18px — heading-ui-H2
        "2xl": ["1.25rem", { lineHeight: "1.5rem", letterSpacing: "-0.014em" }],       // 20px — heading-medium-20
        "3xl": ["1.5rem", { lineHeight: "1.875rem", letterSpacing: "-0.018em" }],      // 24px
        "4xl": ["2rem", { lineHeight: "2.375rem", letterSpacing: "-0.022em" }],        // 32px
      },
      letterSpacing: {
        tighter: "-0.02em",
        tight: "-0.01em",
        snug: "-0.004em",
        normal: "0em",
        wide: "0.04em",
        wider: "0.07em",
        widest: "0.1em",
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        rail: {
          DEFAULT: "hsl(var(--rail-background))",
          foreground: "hsl(var(--rail-foreground))",
          icon: "hsl(var(--rail-icon))",
          border: "hsl(var(--rail-border))",
          active: "hsl(var(--rail-active))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        inbox: {
          notify: "hsl(var(--inbox-notify))",
        },
        auth: {
          canvas: "hsl(var(--auth-canvas))",
          ink: "hsl(var(--auth-ink))",
          muted: "hsl(var(--auth-ink-muted))",
          subtle: "hsl(var(--auth-ink-subtle))",
          accent: "hsl(var(--auth-accent))",
          border: "hsl(var(--auth-border))",
        },
        huly: {
          p0: "var(--huly-priority-urgent)",
          p1: "var(--huly-priority-high)",
          p2: "var(--huly-priority-medium)",
          p3: "var(--huly-priority-low)",
          none: "var(--huly-priority-none)",
          row: "var(--huly-row-bg)",
        },
        chart: {
          indigo: "hsl(var(--chart-indigo))",
          green: "hsl(var(--chart-green))",
          amber: "hsl(var(--chart-amber))",
          red: "hsl(var(--chart-red))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "slide-in-right": {
          from: { transform: "translateX(100%)" },
          to: { transform: "translateX(0)" },
        },
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "slide-in-right": "slide-in-right 0.24s cubic-bezier(0.25, 0.46, 0.45, 0.94)",
        "fade-in": "fade-in 0.16s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
