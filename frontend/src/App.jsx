import { useEffect, useState } from "react";

import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import AuthPage from "./pages/AuthPage";
import Dashboard from "./pages/Dashboard";
import API from "./api";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./context/ToastContext";
import { SocketProvider } from "./context/SocketContext";
import Button from "./components/ui/Button";

import "./pages/Dashboard.css";

function ProtectedRoute({ children }) {
  const [authStatus, setAuthStatus] = useState("loading");

  useEffect(() => {
    const validateToken = async () => {
      const token =
        localStorage.getItem("access_token") ||
        sessionStorage.getItem("access_token");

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
          localStorage.removeItem("access_token");
          localStorage.removeItem("user");
          sessionStorage.removeItem("access_token");
          sessionStorage.removeItem("user");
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
        localStorage.removeItem("access_token");
        localStorage.removeItem("user");
        sessionStorage.removeItem("access_token");
        sessionStorage.removeItem("user");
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
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
