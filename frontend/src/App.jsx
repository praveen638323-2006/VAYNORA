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
          // Token is invalid or expired
          localStorage.removeItem("access_token");
          localStorage.removeItem("user");

          sessionStorage.removeItem("access_token");
          sessionStorage.removeItem("user");

          setAuthStatus("unauthenticated");
        } else {
          // Backend unavailable or another server error
          setAuthStatus("error");
        }
      }
    };

    validateToken();
  }, []);

  if (authStatus === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>Verifying authentication...</p>
      </div>
    );
  }

  if (authStatus === "error") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p>Unable to verify your session.</p>

        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-lg bg-blue-600 text-white"
        >
          Try Again
        </button>
      </div>
    );
  }

  return authStatus === "authenticated"
    ? children
    : <Navigate to="/" replace />;
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={<AuthPage />}
        />

        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />

        <Route
          path="*"
          element={<Navigate to="/" replace />}
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;