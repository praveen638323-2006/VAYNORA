import { useCallback, useEffect, useMemo, useState } from "react";
import {
  THEMES,
  readStoredTheme,
  resolveValidTheme,
  saveStoredTheme,
} from "../utils/theme";
import { ThemeContext } from "./contexts";

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => readStoredTheme());

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    saveStoredTheme(theme);
  }, [theme]);

  const setTheme = useCallback((nextTheme) => {
    setThemeState(resolveValidTheme(nextTheme));
  }, []);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      themes: THEMES,
    }),
    [theme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
