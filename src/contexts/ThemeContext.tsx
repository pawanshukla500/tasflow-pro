import { createContext, useContext, useEffect, useState } from "react";

type Theme = "light" | "dark";
export type FontScale = "compact" | "normal" | "large";

interface ThemeCtx {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  fontScale: FontScale;
  setFontScale: (s: FontScale) => void;
}

const ThemeContext = createContext<ThemeCtx | undefined>(undefined);

function readInitialFontScale(): FontScale {
  if (typeof window === "undefined") return "normal";
  try {
    const stored = localStorage.getItem("app-font-size");
    if (stored === "small" || stored === "compact") return "compact";
    if (stored === "large") return "large";
  } catch {
    /* ignore */
  }
  return "normal";
}

export const ThemeProvider = ({ children }: { children: React.ReactNode }) => {
  const [theme, setTheme] = useState<Theme>(() => {
    if (typeof window === "undefined") return "light";
    try {
      const stored = localStorage.getItem("app-theme") as Theme | null;
      if (stored === "light" || stored === "dark") return stored;
    } catch {
      /* ignore */
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  const [fontScale, setFontScale] = useState<FontScale>(readInitialFontScale);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("app-theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("font-compact", "font-normal", "font-large", "text-sm", "text-base", "text-lg");
    root.classList.add(`font-${fontScale}`);
    try {
      localStorage.setItem("app-font-size", fontScale);
    } catch {
      /* ignore */
    }
  }, [fontScale]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
        fontScale,
        setFontScale,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
};
