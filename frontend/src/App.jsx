import { Suspense, cloneElement, isValidElement, lazy, useEffect, useState } from "react";

import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import API, { clearStoredAuthSession, refreshAccessToken } from "./api";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./context/ToastContext";
import { SocketProvider } from "./context/SocketContext";
import Button from "./components/ui/Button";

import "./pages/Dashboard.css";

const AuthPage = lazy(() => import("./pages/AuthPage"));
const Dashboard = lazy(() => import("./pages/Dashboard"));

function ProtectedRoute({ children }) {
  const [authStatus, setAuthStatus] = useState("loading");
  const [verifiedUser, setVerifiedUser] = useState(null);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    const validateToken = async () => {
      let token =
        localStorage.getItem("access_token") ||
        sessionStorage.getItem("access_token");

      if (!token && localStorage.getItem("vaynora_remember") === "1") {
        try {
          token = await refreshAccessToken();
        } catch {
          clearStoredAuthSession();
          setAuthStatus("unauthenticated");
          return;
        }
      }

      if (!token) {
        setAuthStatus("unauthenticated");
        return;
      }

      try {
        // Verify token with Flask backend once and pass user down to avoid duplicate /auth/me
        const res = await API.get("/auth/me");
        setVerifiedUser(res?.data?.user || null);
        setStatusError("");
        setAuthStatus("authenticated");
      } catch (error) {
        if (error.response?.status === 401) {
          clearStoredAuthSession();
          setAuthStatus("unauthenticated");
        } else if (error?.code === "ECONNABORTED" || /timeout/i.test(error?.message || "")) {
          setStatusError(
            "The server is taking longer than expected to wake up. Please try again in a moment."
          );
          setAuthStatus("error");
        } else {
          setStatusError(
            "Unable to verify your session. Please check your connection and try again."
          );
          setAuthStatus("error");
        }
      }
    };

    validateToken();
  }, []);

  if (authStatus === "loading") {
    return (
      <div className="vn-status-screen">
        <p>Verifying your VAYNORA session...</p>
      </div>
    );
  }

  if (authStatus === "error") {
    return (
      <div className="vn-status-screen">
        <p>{statusError || "Unable to verify your session. Please try again."}</p>
        <Button onClick={() => window.location.reload()}>Try Again</Button>
      </div>
    );
  }

  return authStatus === "authenticated" ? (
    <SocketProvider
      enabled
      onAuthFailure={() => {
        clearStoredAuthSession();
        setAuthStatus("unauthenticated");
      }}
    >
      {isValidElement(children)
        ? cloneElement(children, { initialUser: verifiedUser })
        : children}
    </SocketProvider>
  ) : (
    <Navigate to="/" replace />
  );
}

function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense
            fallback={
              <div className="vn-status-screen">
                <p>Loading VAYNORA...</p>
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<AuthPage />} />

              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <Dashboard />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
