import { useAuth } from "@clerk/react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { SignInPage } from "./pages/SignInPage";
import { SignUpPage } from "./pages/SignUpPage";
import { SsoCallbackPage } from "./pages/SsoCallbackPage";
import { WorkspacePage } from "./pages/WorkspacePage";

function ProtectedRoute() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-surface text-body-sm text-text-muted dark:bg-dark-surface dark:text-dark-text-muted">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-terracotta animate-pulse" />
          <span>Loading session...</span>
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return <Navigate to="/sign-in" replace />;
  }

  return <Outlet />;
}

function PublicAuthRoute() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-surface-sidebar text-body-sm text-text-muted dark:bg-auth-dark-canvas dark:text-auth-dark-muted">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-terracotta animate-pulse" />
          <span>Loading...</span>
        </div>
      </div>
    );
  }

  if (isSignedIn) {
    return <Navigate to="/workspaces" replace />;
  }

  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/sso-callback" element={<SsoCallbackPage />} />

      <Route element={<PublicAuthRoute />}>
        <Route path="/sign-in/*" element={<SignInPage />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route path="/workspaces" element={<WorkspacePage />} />
        <Route path="/workspaces/:workspaceSlug" element={<WorkspacePage />} />
        <Route
          path="/workspaces/:workspaceSlug/threads/:threadId"
          element={<WorkspacePage />}
        />
      </Route>

      <Route path="*" element={<Navigate to="/workspaces" replace />} />
    </Routes>
  );
}
