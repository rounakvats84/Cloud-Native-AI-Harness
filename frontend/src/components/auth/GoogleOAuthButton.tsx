import { useTheme } from "../../context/ThemeContext";

interface GoogleOAuthButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  label?: string;
}

export function GoogleOAuthButton({
  onClick,
  disabled = false,
  loading = false,
  label = "Continue with Google",
}: GoogleOAuthButtonProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      data-testid="google-oauth-btn"
      className={`w-full h-10 px-3.5 rounded-DEFAULT border text-[13.5px] font-medium flex items-center justify-center gap-2.5 transition-colors duration-state-change disabled:opacity-50 disabled:cursor-not-allowed ${
        isDark
          ? "bg-auth-dark-input border-auth-dark-border text-auth-dark-ivory hover:bg-[#222220] hover:border-auth-dark-muted/60"
          : "bg-surface border-border-hairline text-on-surface hover:bg-surface-sidebar hover:border-text-subtle"
      }`}
    >
      {loading ? (
        <>
          <span className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
          <span>Redirecting to Google...</span>
        </>
      ) : (
        <>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-4 w-4 shrink-0"
          >
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.11A12 12 0 0 0 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.27 14.27A7.21 7.21 0 0 1 4.9 12c0-.79.14-1.56.37-2.27V6.62H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.38l4.01-3.11Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.26 6.62l4.01 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
            />
          </svg>
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
