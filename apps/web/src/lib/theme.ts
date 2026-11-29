// Light / dark / system (SPEC-2 §3.3). The choice lives in this browser only.
export const THEME_KEY = "orchesh-theme";
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

/** Runs in <head> before paint (no flash): sets <html data-theme> from the stored choice; dark when none or storage throws. */
export const themeInitScript = `(function(){var t="dark";try{var s=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(${JSON.stringify(THEMES)}.indexOf(s)>=0)t=s}catch(e){}document.documentElement.setAttribute("data-theme",t)})()`;
