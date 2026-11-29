// Light / dark / system (SPEC-2 §3.3). The choice lives in this browser only.
export const THEME_KEY = "orchesh-theme";
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

/** Runs in <head> before paint (no flash): sets <html data-theme> from the stored choice; dark when none or storage throws. */
export const themeInitScript = `(function(){var t="dark";try{var s=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(${JSON.stringify(THEMES)}.indexOf(s)>=0)t=s}catch(e){}document.documentElement.setAttribute("data-theme",t)})()`;

/** The bit of Storage the helpers need (localStorage, or a stand-in in tests). */
export type ThemeStore = Pick<Storage, "getItem" | "setItem">;

/** Words for the Settings choice (terms.ts belongs to another lane). */
export const THEME_LABELS: Record<Theme, string> = { light: "Light", dark: "Dark", system: "System" };

/** The `data-theme` value for a choice. "system" stays "system": CSS follows prefers-color-scheme. */
export function themeAttr(t: Theme): string {
  return t;
}

function isTheme(v: unknown): v is Theme {
  return typeof v === "string" && (THEMES as readonly string[]).includes(v);
}

/** The stored choice; dark when none, unknown, or the storage throws (private mode, blocked storage). */
export function readTheme(store: ThemeStore | null | undefined): Theme {
  try {
    const v = store?.getItem(THEME_KEY);
    return isTheme(v) ? v : "dark";
  } catch {
    return "dark";
  }
}

/** Sets <html data-theme> and stores the choice. Returns false when the storage threw (the page still changes). */
export function applyTheme(t: Theme, store: ThemeStore | null | undefined, root: Pick<Element, "setAttribute">): boolean {
  root.setAttribute("data-theme", themeAttr(t));
  try {
    store?.setItem(THEME_KEY, t);
    return true;
  } catch {
    return false;
  }
}
