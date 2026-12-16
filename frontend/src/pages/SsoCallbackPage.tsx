import { AuthenticateWithRedirectCallback } from "@clerk/react";
import { AuthShell } from "../components/auth/AuthShell";
import { useTheme } from "../context/ThemeContext";

export function SsoCallbackPage() {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  return (
    <AuthShell>
      <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
        <span
          className={`h-5 w-5 rounded-full border-2 border-t-transparent animate-spin ${
            isDark ? "border-auth-dark-ivory" : "border-primary"
          }`}
        />
        <p
          className={`text-body-sm font-medium ${
            isDark ? "text-auth-dark-ivory" : "text-on-surface"
          }`}
        >
          Completing Google sign-in...
        </p>
        <div id="clerk-captcha" />
        <AuthenticateWithRedirectCallback
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          signInFallbackRedirectUrl="/workspaces"
          signUpFallbackRedirectUrl="/workspaces"
        />
      </div>
    </AuthShell>
  );
}
