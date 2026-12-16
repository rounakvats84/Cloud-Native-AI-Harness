import { useClerk, useSignIn } from "@clerk/react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthShell } from "../components/auth/AuthShell";
import { GoogleOAuthButton } from "../components/auth/GoogleOAuthButton";
import { useTheme } from "../context/ThemeContext";

type SignInMode = "credentials" | "verify_second_factor" | "reset_request" | "reset_verify";

export function SignInPage() {
  const clerk = useClerk();
  const { signIn, errors, fetchStatus } = useSignIn();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === "dark";

  const [mode, setMode] = useState<SignInMode>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [ssoLoading, setSsoLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  const isBusy = fetchStatus === "fetching" || ssoLoading;

  const finalizeSession = async () => {
    const { error } = await signIn.finalize({
      navigate: ({ session, decorateUrl }) => {
        if (session?.currentTask) {
          const taskUrl = decorateUrl(`/sign-in/tasks/${session.currentTask.key}`);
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
      setLocalError(error.longMessage || error.message || "Could not complete sign-in.");
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setInfoNote(null);

    if (!clerk.loaded || !clerk.client) {
      setLocalError("Authentication service is still loading. Please try again.");
      return;
    }

    setSsoLoading(true);
    try {
      await clerk.client.signIn.authenticateWithRedirect({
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
        "Google sign-in failed. Please try again.";
      setLocalError(message);
      setSsoLoading(false);
    }
  };

  const handleCredentialsSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoNote(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setLocalError("Please enter both your email address and password.");
      return;
    }

    const { error } = await signIn.password({
      emailAddress: trimmedEmail,
      password,
    });

    if (error) {
      setLocalError(error.longMessage || error.message || "Invalid email or password.");
      return;
    }

    if (signIn.status === "complete") {
      await finalizeSession();
      return;
    }

    if (
      signIn.status === "needs_client_trust" ||
      signIn.status === "needs_second_factor"
    ) {
      const hasEmailCode = signIn.supportedSecondFactors.some(
        (f) => f.strategy === "email_code"
      );
      if (hasEmailCode) {
        const { error: sendErr } = await signIn.mfa.sendEmailCode();
        if (sendErr) {
          setLocalError(sendErr.longMessage || sendErr.message || "Failed to send verification code.");
          return;
        }
        setInfoNote(`We sent a verification code to ${trimmedEmail} to confirm this device.`);
      } else {
        setInfoNote("Enter the verification code from your authenticator app.");
      }
      setCode("");
      setMode("verify_second_factor");
      return;
    }

    setLocalError("Additional verification is required to complete sign-in.");
  };

  const handleVerifySecondFactor = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setLocalError("Please enter the verification code.");
      return;
    }

    const hasEmailCode = signIn.supportedSecondFactors.some(
      (f) => f.strategy === "email_code"
    );
    const { error } = hasEmailCode
      ? await signIn.mfa.verifyEmailCode({ code: trimmedCode })
      : await signIn.mfa.verifyTOTP({ code: trimmedCode });

    if (error) {
      setLocalError(error.longMessage || error.message || "Invalid verification code.");
      return;
    }

    if (signIn.status === "complete") {
      await finalizeSession();
    }
  };

  const handleSendResetCode = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoNote(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setLocalError("Enter your email address to reset your password.");
      return;
    }

    const { error: createErr } = await signIn.create({ identifier: trimmedEmail });
    if (createErr) {
      setLocalError(createErr.longMessage || createErr.message || "Could not start password reset.");
      return;
    }

    const { error: sendErr } = await signIn.resetPasswordEmailCode.sendCode();
    if (sendErr) {
      setLocalError(sendErr.longMessage || sendErr.message || "Could not send reset code.");
      return;
    }

    setCode("");
    setNewPassword("");
    setInfoNote(`Password reset code sent to ${trimmedEmail}.`);
    setMode("reset_verify");
  };

  const handleCompleteReset = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!code.trim() || !newPassword) {
      setLocalError("Enter both the reset code and your new password.");
      return;
    }

    const { error: verifyErr } = await signIn.resetPasswordEmailCode.verifyCode({
      code: code.trim(),
    });
    if (verifyErr) {
      setLocalError(verifyErr.longMessage || verifyErr.message || "Invalid reset code.");
      return;
    }

    const { error: submitErr } = await signIn.resetPasswordEmailCode.submitPassword({
      password: newPassword,
    });
    if (submitErr) {
      setLocalError(submitErr.longMessage || submitErr.message || "Could not update password.");
      return;
    }

    if (signIn.status === "complete") {
      await finalizeSession();
    }
  };

  const handleBackToCredentials = async () => {
    setLocalError(null);
    setInfoNote(null);
    setCode("");
    setNewPassword("");
    await signIn.reset();
    setMode("credentials");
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

  return (
    <AuthShell>
      <div className="p-7 sm:p-8">
        {mode === "credentials" && (
          <>
            <div className="mb-6">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Sign in to Harness
              </h1>
              <p
                className={`mt-1 text-body-sm ${
                  isDark ? "text-auth-dark-muted" : "text-text-muted"
                }`}
              >
                Enter your email and password or continue with Google.
              </p>
            </div>

            <GoogleOAuthButton
              onClick={handleGoogleSignIn}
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

            <form onSubmit={handleCredentialsSubmit} className="space-y-4" noValidate>
              <div>
                <label htmlFor="signin-email" className={labelCls}>
                  Email address
                </label>
                <input
                  id="signin-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  data-testid="signin-email-input"
                  className={inputCls}
                />
                {errors?.fields?.identifier && (
                  <p className="mt-1 text-[12px] text-error dark:text-[#FCA5A5]">
                    {errors.fields.identifier.message}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="signin-password"
                    className={`text-[12.5px] font-medium ${
                      isDark ? "text-auth-dark-ivory/90" : "text-on-surface"
                    }`}
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setInfoNote(null);
                      setMode("reset_request");
                    }}
                    className={`text-[12px] font-medium transition-colors ${
                      isDark
                        ? "text-auth-dark-muted hover:text-auth-dark-accent"
                        : "text-text-muted hover:text-terracotta"
                    }`}
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="signin-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    data-testid="signin-password-input"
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

              <button
                type="submit"
                disabled={isBusy}
                data-testid="signin-submit-btn"
                className={primaryBtnCls}
              >
                {isBusy ? (
                  <>
                    <span className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <span>Sign in</span>
                )}
              </button>
            </form>

            <p
              className={`mt-6 text-center text-[13px] ${
                isDark ? "text-auth-dark-muted" : "text-text-muted"
              }`}
            >
              Don&apos;t have an account?{" "}
              <Link
                to="/sign-up"
                className={`font-medium transition-colors ${
                  isDark
                    ? "text-auth-dark-accent hover:text-auth-dark-ivory"
                    : "text-terracotta hover:text-terracotta-hover"
                }`}
              >
                Sign up
              </Link>
            </p>
          </>
        )}

        {mode === "verify_second_factor" && (
          <>
            <div className="mb-5">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Verify your device
              </h1>
              {infoNote && (
                <p
                  className={`mt-1 text-body-sm ${
                    isDark ? "text-auth-dark-muted" : "text-text-muted"
                  }`}
                >
                  {infoNote}
                </p>
              )}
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

            <form onSubmit={handleVerifySecondFactor} className="space-y-4">
              <div>
                <label htmlFor="signin-mfa-code" className={labelCls}>
                  Verification code
                </label>
                <input
                  id="signin-mfa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className={`${inputCls} font-mono tracking-widest`}
                />
              </div>

              <button type="submit" disabled={isBusy} className={primaryBtnCls}>
                {isBusy ? "Verifying..." : "Verify & Sign in"}
              </button>

              <div className="flex items-center justify-between pt-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={handleBackToCredentials}
                  className={
                    isDark
                      ? "text-auth-dark-muted hover:text-auth-dark-ivory"
                      : "text-text-muted hover:text-on-surface"
                  }
                >
                  ← Back
                </button>
                {signIn.supportedSecondFactors.some(
                  (f) => f.strategy === "email_code"
                ) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => signIn.mfa.sendEmailCode()}
                    className={
                      isDark
                        ? "text-auth-dark-accent hover:underline"
                        : "text-terracotta hover:underline"
                    }
                  >
                    Resend code
                  </button>
                )}
              </div>
            </form>
          </>
        )}

        {mode === "reset_request" && (
          <>
            <div className="mb-5">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Reset your password
              </h1>
              <p
                className={`mt-1 text-body-sm ${
                  isDark ? "text-auth-dark-muted" : "text-text-muted"
                }`}
              >
                We&apos;ll email you a one-time code to choose a new password.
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

            <form onSubmit={handleSendResetCode} className="space-y-4">
              <div>
                <label htmlFor="reset-email" className={labelCls}>
                  Email address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={inputCls}
                />
              </div>

              <button type="submit" disabled={isBusy} className={primaryBtnCls}>
                {isBusy ? "Sending code..." : "Send reset code"}
              </button>

              <button
                type="button"
                onClick={handleBackToCredentials}
                className={`w-full text-center text-[12.5px] pt-1 ${
                  isDark
                    ? "text-auth-dark-muted hover:text-auth-dark-ivory"
                    : "text-text-muted hover:text-on-surface"
                }`}
              >
                ← Back to sign in
              </button>
            </form>
          </>
        )}

        {mode === "reset_verify" && (
          <>
            <div className="mb-5">
              <h1
                className={`text-title-lg font-semibold tracking-tight ${
                  isDark ? "text-auth-dark-ivory" : "text-on-surface"
                }`}
              >
                Set a new password
              </h1>
              {infoNote && (
                <p
                  className={`mt-1 text-body-sm ${
                    isDark ? "text-auth-dark-muted" : "text-text-muted"
                  }`}
                >
                  {infoNote}
                </p>
              )}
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

            <form onSubmit={handleCompleteReset} className="space-y-4">
              <div>
                <label htmlFor="reset-code" className={labelCls}>
                  Email verification code
                </label>
                <input
                  id="reset-code"
                  type="text"
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className={`${inputCls} font-mono tracking-widest`}
                />
              </div>

              <div>
                <label htmlFor="reset-new-password" className={labelCls}>
                  New password
                </label>
                <input
                  id="reset-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 15 characters"
                  className={inputCls}
                />
              </div>

              <button type="submit" disabled={isBusy} className={primaryBtnCls}>
                {isBusy ? "Updating password..." : "Update password & Sign in"}
              </button>

              <button
                type="button"
                onClick={handleBackToCredentials}
                className={`w-full text-center text-[12.5px] pt-1 ${
                  isDark
                    ? "text-auth-dark-muted hover:text-auth-dark-ivory"
                    : "text-text-muted hover:text-on-surface"
                }`}
              >
                ← Back to sign in
              </button>
            </form>
          </>
        )}
      </div>
    </AuthShell>
  );
}
