import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Light Workspace & Shared Brand Tokens
        primary: "#1C1B19",
        "on-primary": "#FFFFFF",
        surface: "#FFFFFF",
        "on-surface": "#1C1B19",
        "surface-sidebar": "#F8F7F4",
        "surface-code": "#F2F0EB",
        "surface-pill-active": "#ECEAE4",
        "surface-user-bubble": "#F3F1EC",
        "border-hairline": "#E6E3DC",
        "text-muted": "#6E6B65",
        "text-subtle": "#9E9B95",
        terracotta: "#D96B43",
        "terracotta-hover": "#C45832",
        "terracotta-tint": "#FCECE6",
        success: "#1C7E53",
        "success-bg": "#ECF7F1",
        error: "#C93B3B",
        "error-bg": "#FDF0F0",
        "neutral-action": "#2B2A27",

        // Dark Workspace Tokens (Claude-inspired Warm Obsidian/Charcoal)
        "dark-surface-sidebar": "#181816",
        "dark-surface": "#201F1D",
        "dark-surface-elevated": "#262522",
        "dark-border-hairline": "#353430",
        "dark-surface-code": "#2E2D29",
        "dark-on-surface": "#F2EFE9",
        "dark-text-muted": "#9A968E",
        "dark-neutral-muted": "#3A3935",
        "dark-success": "#4ADE80",
        "dark-success-bg": "#173325",
        "dark-terracotta-tint": "#332018",

        // Dark Auth Tokens (Monochrome-First Dark — Zero Orange Fog)
        "auth-dark-canvas": "#111110",
        "auth-dark-card": "#191918",
        "auth-dark-input": "#121211",
        "auth-dark-border": "#2C2B28",
        "auth-dark-subtle-border": "#242321",
        "auth-dark-ivory": "#F4F2ED",
        "auth-dark-ivory-text": "#141413",
        "auth-dark-muted": "#8C8982",
        "auth-dark-accent": "#D97757",
        "auth-dark-emerald": "#6EE7B7",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        title: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        body: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        label: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        "title-lg": ["18px", { lineHeight: "1.35", fontWeight: "600", letterSpacing: "-0.015em" }],
        "title-md": ["15px", { lineHeight: "1.4", fontWeight: "600", letterSpacing: "-0.01em" }],
        "body-md": ["14px", { lineHeight: "1.6", fontWeight: "400" }],
        "body-sm": ["13px", { lineHeight: "1.5", fontWeight: "400" }],
        "label-sm": ["12px", { lineHeight: "1.35", fontWeight: "500" }],
        "label-xs": ["11px", { lineHeight: "1.3", fontWeight: "500" }],
        "mono-sm": ["12.5px", { lineHeight: "1.55" }],
        "mono-xs": ["11px", { lineHeight: "1.45" }],
      },
      borderRadius: {
        sm: "6px",
        DEFAULT: "8px",
        md: "12px",
        lg: "16px",
        full: "9999px",
      },
      transitionDuration: {
        "state-change": "120ms",
        "surface-enter": "200ms",
        "surface-exit": "150ms",
      },
    },
  },
  plugins: [],
};

export default config;
