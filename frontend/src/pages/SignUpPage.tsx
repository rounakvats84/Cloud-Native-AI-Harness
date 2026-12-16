import { useClerk, useSignUp } from "@clerk/react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthShell } from "../components/auth/AuthShell";
import { GoogleOAuthButton } from "../components/auth/GoogleOAuthButton";
import { useTheme } from "../context/ThemeContext";

export function SignUpPage() {
  const clerk = useClerk();
  const { signUp, errors, fetchStatus } = useSignUp();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === "dark";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const isBusy = fetchStatus === "fetching" || ssoLoading;

  const finalizeSession = async () => {
    const { error } = await signUp.finalize({
      navigate: ({ session, decorateUrl }) => {
        if (session?.currentTask) {
          const taskUrl = decorateUrl(`/sign-up/tasks/${session.currentTask.key}`);
          if (taskUrl.startsWith("http")) {
            window.location.href = taskUrl;
          } else {
            navigate(taskUrl, { replace: true });
          }
          return;
        }
        const url = decorateUrl("/workspaces");
        if (url.startsWith("http")) {
          window.location.href = url;
        } else {
          navigate(url, { replace: true });
        }
      },
    });
    if (error) {
      setLocalError(error.longMessage || error.message || "Could not complete sign-up.");
    }
  };

  const handleGoogleSignUp = async () => {
    setLocalError(null);
    setResendMessage(null);

    if (!clerk.loaded || !clerk.client) {
      setLocalError("Authentication service is still loading. Please try again.");
      return;
    }

    setSsoLoading(true);
    try {
      await clerk.client.signUp.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: `${window.location.origin}/sso-callback`,
        redirectUrlComplete: `${window.location.origin}/workspaces`,
      });
    } catch (err: unknown) {
      const clerkErr = err as {
        errors?: Array<{ longMessage?: string; message?: string }>;
        message?: string;
      };
      const message =
        clerkErr?.errors?.[0]?.longMessage ||
        clerkErr?.errors?.[0]?.message ||
        clerkErr?.message ||
        "Google sign-up failed. Please try again.";
      setLocalError(message);
      setSsoLoading(false);
    }
  };

  const handleSignUpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResendMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setLocalError("Please enter both your email address and password.");
      return;
    }

    const { error } = await signUp.password({
      emailAddress: trimmedEmail,
      password,
    });

    if (error) {
      setLocalError(error.longMessage || error.message || "Could not create account.");
      return;
    }

    if (signUp.status === "complete") {
      await finalizeSession();
      return;
    }

    if (
      signUp.status === "missing_requirements" &&
      signUp.unverifiedFields.includes("email_address")
    ) {
      const { error: sendErr } = await signUp.verifications.sendEmailCode();
      if (sendErr) {
        setLocalError(
          sendErr.longMessage || sendErr.message || "Could not send verification email."
        );
        return;
      }
      setCode("");
      setVerifyingEmail(true);
      return;
    }

    setLocalError("Additional information is required to finish creating your account.");
  };

  const handleVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setLocalError("Please enter the verification code sent to your email.");
      return;
    }

    const { error } = await signUp.verifications.verifyEmailCode({
      code: trimmedCode,
    });

    if (error) {
      setLocalError(error.longMessage || error.message || "Invalid verification code.");
      return;
    }

    if (signUp.status === "complete") {
      await finalizeSession();
    }
  };

  const handleResendCode = async () => {
    setLocalError(null);
    setResendMessage(null);
    const { error } = await signUp.verifications.sendEmailCode();
    if (error) {
      setLocalError(error.longMessage || error.message || "Failed to resend code.");
    } else {
      setResendMessage("A fresh verification code was sent to your inbox.");
    }
  };

  const handleBack = async () => {
    setLocalError(null);
    setResendMessage(null);
    setCode("");
    setVerifyingEmail(false);
    await signUp.reset();
  };

  const globalError =
    localError ||
    errors?.global?.[0]?.longMessage ||
    errors?.global?.[0]?.message ||
    null;

  const inputCls = isDark
    ? "w-full h-10 px-3 rounded-DEFAULT border bg-auth-dark-input border-auth-dark-border text-auth-dark-ivory placeholder:text-auth-dark-muted/70 text-[13.5px] focus:outline-none focus:border-auth-dark-accent focus:ring-2 focus:ring-auth-dark-accent/20 transition-colors"
    : "w-full h-10 px-3 rounded-DEFAULT border bg-surface border-border-hairline text-on-surface placeholder:text-text-subtle text-[13.5px] focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/15 transition-colors";

  const labelCls = isDark
    ? "block text-[12.5px] font-medium text-auth-dark-ivory/90 mb-1.5"
    : "block text-[12.5px] font-medium text-on-surface mb-1.5";

  const primaryBtnCls = isDark
    ? "w-full h-10 rounded-DEFAULT bg-auth-dark-ivory text-auth-dark-ivory-text hover:bg-white text-[13.5px] font-medium transition-colors duration-state-change disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
    : "w-full h-10 rounded-DEFAULT bg-primary text-on-primary hover:bg-terracotta text-[13.5px] font-medium transition-colors duration-state-change disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2";

  const isWaitingForEmailCode =
    verifyingEmail ||
    (signUp.status === "missing_requirements" &&
      signUp.unverifiedFields.includes("email_address") &&
      signUp.missingFields.length === 0);

  return (
    <AuthShell>
      <div className="p-7 sm:p-8">
        {!isWaitingForEmailCode ? (
          <>
            <div className="mb-6">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Create your account
              </h1>
              <p
                className={`mt-1 text-body-sm ${
                  isDark ? "text-auth-dark-muted" : "text-text-muted"
                }`}
              >
                Start building in isolated cloud sandboxes.
              </p>
            </div>

            <GoogleOAuthButton
              onClick={handleGoogleSignUp}
              disabled={isBusy}
              loading={ssoLoading}
              label="Continue with Google"
            />

            <div className="my-5 flex items-center gap-3">
              <div
                className={`h-px flex-1 ${
                  isDark ? "bg-auth-dark-subtle-border" : "bg-border-hairline"
                }`}
              />
              <span
                className={`text-[11.5px] uppercase tracking-wider font-medium ${
                  isDark ? "text-auth-dark-muted" : "text-text-subtle"
                }`}
              >
                or
              </span>
              <div
                className={`h-px flex-1 ${
                  isDark ? "bg-auth-dark-subtle-border" : "bg-border-hairline"
                }`}
              />
            </div>

            {globalError && (
              <div
                role="alert"
                data-testid="auth-error"
                className={`mb-4 rounded-DEFAULT px-3 py-2.5 text-[12.5px] leading-snug border ${
                  isDark
                    ? "bg-[#2C1818] border-[#592929] text-[#FCA5A5]"
                    : "bg-error-bg border-error/25 text-error"
                }`}
              >
                {globalError}
              </div>
            )}

            <form onSubmit={handleSignUpSubmit} className="space-y-4" noValidate>
              <div>
                <label htmlFor="signup-email" className={labelCls}>
                  Email address
                </label>
                <input
                  id="signup-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  data-testid="signup-email-input"
                  className={inputCls}
                />
                {errors?.fields?.emailAddress && (
                  <p className="mt-1 text-[12px] text-error dark:text-[#FCA5A5]">
                    {errors.fields.emailAddress.message}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="signup-password"
                    className={`text-[12.5px] font-medium ${
                      isDark ? "text-auth-dark-ivory/90" : "text-on-surface"
                    }`}
                  >
                    Password
                  </label>
                  <span
                    className={`text-[11.5px] ${
                      isDark ? "text-auth-dark-muted" : "text-text-subtle"
                    }`}
                  >
                    Min. 15 characters
                  </span>
                </div>
                <div className="relative">
                  <input
                    id="signup-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    data-testid="signup-password-input"
                    className={`${inputCls} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded transition-colors ${
                      isDark
                        ? "text-auth-dark-muted hover:text-auth-dark-ivory"
                        : "text-text-subtle hover:text-on-surface"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[17px]">
                      {showPassword ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
                {errors?.fields?.password && (
                  <p className="mt-1 text-[12px] text-error dark:text-[#FCA5A5]">
                    {errors.fields.password.message}
                  </p>
                )}
              </div>

              {/* Required by Clerk bot sign-up protection */}
              <div id="clerk-captcha" />

              <button
                type="submit"
                disabled={isBusy}
                data-testid="signup-submit-btn"
                className={primaryBtnCls}
              >
                {isBusy ? (
                  <>
                    <span className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                    <span>Creating account...</span>
                  </>
                ) : (
                  <span>Create account</span>
                )}
              </button>
            </form>

            <p
              className={`mt-6 text-center text-[13px] ${
                isDark ? "text-auth-dark-muted" : "text-text-muted"
              }`}
            >
              Already have an account?{" "}
              <Link
                to="/sign-in"
                className={`font-medium transition-colors ${
                  isDark
                    ? "text-auth-dark-accent hover:text-auth-dark-ivory"
                    : "text-terracotta hover:text-terracotta-hover"
                }`}
              >
                Sign in
              </Link>
            </p>
          </>
        ) : (
          <>
            <div className="mb-5">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Verify your email
              </h1>
              <p
                className={`mt-1 text-body-sm ${
                  isDark ? "text-auth-dark-muted" : "text-text-muted"
                }`}
              >
                Enter the verification code sent to{" "}
                <span className={isDark ? "text-auth-dark-ivory" : "text-on-surface"}>
                  {email || "your email"}
                </span>
                .
              </p>
            </div>

            {globalError && (
              <div
                role="alert"
                className={`mb-4 rounded-DEFAULT px-3 py-2.5 text-[12.5px] border ${
                  isDark
                    ? "bg-[#2C1818] border-[#592929] text-[#FCA5A5]"
                    : "bg-error-bg border-error/25 text-error"
                }`}
              >
                {globalError}
              </div>
            )}

            {resendMessage && (
              <div
                className={`mb-4 rounded-DEFAULT px-3 py-2 text-[12.5px] border ${
                  isDark
                    ? "bg-dark-success-bg border-dark-success/25 text-auth-dark-emerald"
                    : "bg-success-bg border-success/25 text-success"
                }`}
              >
                {resendMessage}
              </div>
            )}

            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <div>
                <label htmlFor="signup-code" className={labelCls}>
                  Verification code
                </label>
                <input
                  id="signup-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  data-testid="signup-code-input"
                  className={`${inputCls} font-mono tracking-widest`}
                />
                {errors?.fields?.code && (
                  <p className="mt-1 text-[12px] text-error dark:text-[#FCA5A5]">
                    {errors.fields.code.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                data-testid="signup-verify-btn"
                className={primaryBtnCls}
              >
                {isBusy ? "Verifying..." : "Verify & Continue"}
              </button>

              <div className="flex items-center justify-between pt-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={handleBack}
                  className={
                    isDark
                      ? "text-auth-dark-muted hover:text-auth-dark-ivory"
                      : "text-text-muted hover:text-on-surface"
                  }
                >
                  ← Back
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleResendCode}
                  className={
                    isDark
                      ? "text-auth-dark-accent hover:underline"
                      : "text-terracotta hover:underline"
                  }
                >
                  Resend code
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </AuthShell>
  );
}
