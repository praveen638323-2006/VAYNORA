import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_CHAT_BG,
  THEMES,
  readStoredChatBg,
  readStoredTheme,
  resolveValidTheme,
  saveStoredChatBg,
  saveStoredTheme,
} from "../utils/theme";
import { ThemeContext } from "./contexts";

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => readStoredTheme());
  const [chatBackground, setChatBackgroundState] = useState(() => {
    try {
      const userJson =
        localStorage.getItem("user") || sessionStorage.getItem("user");
      const uid = userJson ? JSON.parse(userJson)?.id : null;
      return readStoredChatBg(uid);
    } catch {
      return { ...DEFAULT_CHAT_BG };
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    saveStoredTheme(theme);
  }, [theme]);

  const setTheme = useCallback((nextTheme) => {
    setThemeState(resolveValidTheme(nextTheme));
  }, []);

  const updateChatBackground = useCallback((nextConfig, userId = null) => {
    const resolvedUid = userId ?? (() => {
      try {
        const userJson =
          localStorage.getItem("user") || sessionStorage.getItem("user");
        return userJson ? JSON.parse(userJson)?.id : null;
      } catch {
        return null;
      }
    })();
    const result = saveStoredChatBg(nextConfig, resolvedUid);
    if (result.ok) {
      setChatBackgroundState(result.config);
    }
    return result;
  }, []);

  const resetChatBackground = useCallback(
    (userId = null) => updateChatBackground({ ...DEFAULT_CHAT_BG }, userId),
    [updateChatBackground]
  );

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      themes: THEMES,
      chatBackground,
      updateChatBackground,
      resetChatBackground,
    }),
    [theme, setTheme, chatBackground, updateChatBackground, resetChatBackground]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
