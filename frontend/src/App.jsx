import { Suspense, lazy, useEffect, useState } from "react";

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
        // Verify token with Flask backend
        await API.get("/auth/me");
        setAuthStatus("authenticated");
      } catch (error) {
        if (error.response?.status === 401) {
          clearStoredAuthSession();
          setAuthStatus("unauthenticated");
        } else {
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
        <p>Unable to verify your session. Please check that the server is running.</p>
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
      {children}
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
