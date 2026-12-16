import type { ReactNode } from "react";
import { useTheme } from "../../context/ThemeContext";

interface AuthShellProps {
  children: ReactNode;
}

export function AuthShell({ children }: AuthShellProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <div
      className={`relative min-h-screen w-full overflow-hidden flex flex-col justify-between transition-colors duration-surface-enter ${
        isDark
          ? "bg-auth-dark-canvas text-auth-dark-ivory"
          : "bg-surface-sidebar text-on-surface"
      }`}
    >
      {/* Architectural Crosshair Grid Background */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 ${
          isDark ? "arch-grid-dark" : "arch-grid-canvas"
        }`}
      />

      {/* Theme-Specific Ambient Lighting (Warm Terracotta Breath in Light; Neutral Silver Sheen in Dark — ZERO orange fog) */}
      {isDark ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 top-silver-sheen"
        />
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 h-[720px] w-[720px] rounded-full ambient-warmth"
        />
      )}

      {/* 3 Curved SVG Signal Pathways */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full opacity-90"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <path
          id="auth-arc-1"
          d="M -60 220 C 310 150, 560 440, 1500 280"
          stroke={isDark ? "#242321" : "#E2DFD7"}
          strokeWidth="1.25"
        />
        <path
          id="auth-arc-2"
          d="M -80 650 C 420 510, 880 780, 1520 580"
          stroke={isDark ? "#242321" : "#E2DFD7"}
          strokeWidth="1.25"
        />
        <path
          id="auth-arc-3"
          d="M 220 -40 C 520 260, 960 620, 1260 940"
          stroke={isDark ? "#242321" : "#E2DFD7"}
          strokeWidth="1"
          strokeDasharray="4 6"
        />
        <circle r="3" fill={isDark ? "#8C8982" : "#D96B43"}>
          <animateMotion dur="14s" repeatCount="indefinite">
            <mpath href="#auth-arc-1" />
          </animateMotion>
        </circle>
        <circle r="2.75" fill={isDark ? "#8C8982" : "#D96B43"} opacity="0.85">
          <animateMotion dur="18s" repeatCount="indefinite" begin="3s">
            <mpath href="#auth-arc-2" />
          </animateMotion>
        </circle>
        <circle r="2.5" fill={isDark ? "#6EE7B7" : "#D96B43"} opacity="0.7">
          <animateMotion dur="21s" repeatCount="indefinite" begin="6s">
            <mpath href="#auth-arc-3" />
          </animateMotion>
        </circle>
      </svg>

      {/* Top Navigation Header */}
      <header className="relative z-20 flex items-center justify-between px-6 sm:px-8 py-5">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-DEFAULT border ${
              isDark
                ? "bg-auth-dark-card border-auth-dark-border text-auth-dark-accent"
                : "bg-surface border-border-hairline text-terracotta shadow-sm"
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">
              terminal
            </span>
          </div>
          <span
            className={`text-[15px] font-semibold tracking-tight ${
              isDark ? "text-auth-dark-ivory" : "text-on-surface"
            }`}
          >
            Harness
          </span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          data-testid="auth-theme-toggle"
          title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-DEFAULT border transition-colors duration-state-change ${
            isDark
              ? "bg-auth-dark-card border-auth-dark-border text-auth-dark-muted hover:text-auth-dark-ivory hover:border-auth-dark-muted/60"
              : "bg-surface border-border-hairline text-text-muted hover:text-on-surface hover:bg-surface-pill-active"
          }`}
          aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          <span className="material-symbols-outlined text-[18px]">
            {isDark ? "light_mode" : "dark_mode"}
          </span>
        </button>
      </header>

      {/* Floating Telemetry Cards (Desktop Only) */}
      <aside
        aria-hidden="true"
        className={`hidden lg:block fixed left-10 xl:left-16 top-[32%] z-10 w-[238px] rounded-md p-3.5 font-mono text-mono-xs float-slow ${
          isDark ? "telemetry-glass-dark" : "telemetry-glass"
        }`}
      >
        <div className="flex items-center justify-between mb-2">
          <span
            className={`font-medium ${
              isDark ? "text-auth-dark-ivory" : "text-on-surface"
            }`}
          >
            sandbox · node:26-alpine
          </span>
          <span
            className={`h-2 w-2 rounded-full animate-pulse ${
              isDark ? "bg-auth-dark-emerald" : "bg-success"
            }`}
          />
        </div>
        <div
          className={`space-y-1 ${
            isDark ? "text-auth-dark-muted" : "text-text-muted"
          }`}
        >
          <div className="flex items-center justify-between">
            <span>isolation</span>
            <span className={isDark ? "text-auth-dark-ivory/80" : "text-on-surface/80"}>
              non-root · net: none
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>snapshot</span>
            <span className={isDark ? "text-auth-dark-emerald" : "text-success"}>
              synced
            </span>
          </div>
        </div>
      </aside>

      <aside
        aria-hidden="true"
        className={`hidden lg:block fixed right-10 xl:right-16 bottom-[26%] z-10 w-[246px] rounded-md p-3.5 font-mono text-mono-xs float-slow-delayed ${
          isDark ? "telemetry-glass-dark" : "telemetry-glass"
        }`}
      >
        <div className="space-y-1.5 mb-2.5">
          <div className="flex items-center justify-between">
            <span className={isDark ? "text-auth-dark-accent" : "text-terracotta"}>
              edit_file
            </span>
            <span className={isDark ? "text-auth-dark-muted" : "text-text-muted"}>
              workspace/src
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={isDark ? "text-auth-dark-ivory" : "text-on-surface"}>
              run_command
            </span>
            <span className={isDark ? "text-auth-dark-muted" : "text-text-muted"}>
              node --test
            </span>
          </div>
        </div>
        <div
          className={`flex items-center justify-between pt-2 border-t ${
            isDark ? "border-auth-dark-subtle-border" : "border-border-hairline"
          }`}
        >
          <span className={isDark ? "text-auth-dark-muted" : "text-text-muted"}>
            sse stream
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
              isDark
                ? "bg-dark-success-bg text-auth-dark-emerald"
                : "bg-success-bg text-success"
            }`}
          >
            exit 0 · 42ms
          </span>
        </div>
      </aside>

      {/* Centered Auth Card Host */}
      <main className="relative z-20 flex flex-1 items-center justify-center px-4 py-6">
        <div
          className={`clerk-auth-host w-full max-w-[400px] rounded-lg border transition-all duration-surface-enter ${
            isDark
              ? "bg-auth-dark-card border-auth-dark-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_48px_rgba(0,0,0,0.45)]"
              : "bg-surface border-border-hairline shadow-[0_12px_36px_rgba(28,27,25,0.06)]"
          }`}
        >
          {children}
        </div>
      </main>

      {/* Bottom Caption */}
      <footer className="relative z-20 py-5 text-center px-4">
        <p
          className={`font-mono text-mono-xs tracking-wide ${
            isDark ? "text-auth-dark-muted" : "text-text-muted"
          }`}
        >
          Isolated Docker Sandboxes · Persistent Workspaces · Live SSE Streams
        </p>
      </footer>
    </div>
  );
}
