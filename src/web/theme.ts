// Light and dark themes (R7.3). Default is the OS preference, the user can switch.

export type Theme = "light" | "dark";

export const THEME_KEY = "ghostpager.theme";

export function parseTheme(value: string | null | undefined): Theme | null {
  return value === "light" || value === "dark" ? value : null;
}

/** A stored choice wins. Otherwise follow the OS preference. */
export function resolveTheme(stored: string | null | undefined, prefersDark: boolean): Theme {
  return parseTheme(stored) ?? (prefersDark ? "dark" : "light");
}

export function toggleTheme(current: Theme): Theme {
  return current === "dark" ? "light" : "dark";
}

function readStored(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

/** Set the theme on the document and return it. */
export function applyTheme(theme: Theme): Theme {
  document.documentElement.dataset["theme"] = theme;
  return theme;
}

export function initTheme(): Theme {
  const prefersDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  return applyTheme(resolveTheme(readStored(), prefersDark));
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode can block storage. The choice then lasts for this visit only.
  }
}
