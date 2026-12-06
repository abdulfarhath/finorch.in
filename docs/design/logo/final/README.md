# FINORCH logo — FINAL (owner, 6 Dec 2026, decision F-23)

`finorch-logo.png` is the final logo. Use it exactly as it is. **Do not redesign, redraw or
"improve" it.** Every other file here is cut from its pixels by `derive.py`, which draws nothing.

| File | Use |
|---|---|
| `finorch-logo.png` | Master (2172×724, white letters on black). Never edited |
| `finorch-logo-dark-bg.png` | Master with a transparent background, for dark surfaces |
| `finorch-logo-light-bg.png` | Same, white letters and O ring made charcoal `#2B2E32`, for light surfaces |
| `finorch-wordmark-on-{dark,light}.png` | The two above trimmed to the letters, 120 px tall (UI) |
| `finorch-icon-{16,32,48,128,180,512}.png` | The O on the master's black, in a rounded square tile that fills the icon (D-155, owner 6 Dec: bigger, best visible). Browser tab, extension toolbar and extensions page, phone-width menu |
| `logo-sheet.html` | All of them on dark and light |

Where it is used: web favicon (`apps/web/src/app/icon.png`, `apple-icon.png`), the menu icon
(`BrandMark`) and sign-in wordmark (`BrandWordmark`) in `apps/web/src/components/shell/icons.tsx`, the
extension toolbar icon (`manifest.json`) and side panel header. UI copies live in
`apps/web/public/brand/` and `apps/extension/static/brand/`.

Rebuild after any change to the master: `python3 -I docs/design/logo/final/derive.py`.
Earlier drafts: `archive/fix-kit-v3/reference/old-logo/`.

Tagline lockup (F-24): `finorch-lockup-on-dark.png` and `finorch-lockup-on-light.png` = the wordmark as it is +
"THE WEB, AUTOMATED..." under it, transparent background. Rebuild: `./make-lockup.sh` (renders `tagline.html`).
