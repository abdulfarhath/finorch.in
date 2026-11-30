"use client";

import { useEffect, useState } from "react";
import { SETTINGS_TERMS } from "@orchesh/shared";
import { applyTheme, readTheme, THEME_LABELS, THEMES, type Theme, type ThemeStore } from "@/lib/theme";

/** localStorage, or null when even reading the property throws (blocked storage). */
function browserStore(): ThemeStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Settings › Light / Dark / System (SPEC-2 §3.3). Stored in this browser only. */
export function ThemeChoice() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => setTheme(readTheme(browserStore())), []);

  function pick(t: Theme) {
    setTheme(t);
    setNotSaved(!applyTheme(t, browserStore(), document.documentElement));
  }

  return (
    <section className="panel" id="theme" aria-labelledby="theme-h">
      <div className="section-head"><h2 id="theme-h">{SETTINGS_TERMS.sections.theme}</h2></div>
      <div className="well card">
        <div className="seg" role="group" aria-labelledby="theme-h">
          {THEMES.map((t) => (
            <button key={t} type="button" aria-pressed={theme === t} onClick={() => pick(t)}>
              {THEME_LABELS[t]}
            </button>
          ))}
        </div>
        {notSaved && <p className="errline" role="status">This browser does not keep the choice. It holds until you reload.</p>}
      </div>
    </section>
  );
}
