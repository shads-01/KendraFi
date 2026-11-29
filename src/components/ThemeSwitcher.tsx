"use client";

import { useEffect, useState } from "react";

export const KF_THEMES = [
  { id: "flag", label: "Flag", swatch: "#0C100F" },
  { id: "paper", label: "Paper", swatch: "#EAE0D5" },
] as const;

export type KfThemeId = (typeof KF_THEMES)[number]["id"];

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useState<KfThemeId>("flag");

  useEffect(() => {
    const cur = document.documentElement.getAttribute("data-theme") as KfThemeId | null;
    if (cur && KF_THEMES.some((t) => t.id === cur)) {
      setTheme(cur);
    }
  }, []);

  const handleChange = (next: KfThemeId) => {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("kf-theme", next);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <label className={`kf-theme-select ${compact ? "is-compact" : ""}`}>
      <span className="sr-only">Color theme</span>
      <select
        aria-label="Color theme"
        value={theme}
        onChange={(e) => handleChange(e.target.value as KfThemeId)}
      >
        {KF_THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  );
}
