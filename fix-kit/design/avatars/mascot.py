#!/usr/bin/env python3
"""Orchesh avatar generator: the tab-head mascot (option b, owner pick 2026-11-30).

Replaces avatar.py (moved to fix-kit/reference/old-avatars/). Starts from head_tab,
round_badge, square_badge, GLYPHS and the agent colours of
docs/avatar-refactor/mascot-options/gen.py.

  orchestrator.svg       mascot, no badge, brand accent
  agent-<palette>.svg    mascot + round badge in the agent colour (x6, palette ids of enums.ts)
  helper-<name>.svg      mascot + square slate badge (x4)
  index.json             one row per file
  avatar-sheet.html      the set on light and dark (no SVG rasteriser here, so no PNG)

State is not drawn: it lives in a status chip. Only the eyes blink while working; the
`.eyes` group is the hook for that CSS. A subagent is a React circle, not a file.

Usage:  python3 fix-kit/design/avatars/mascot.py
        writes to fix-kit/design/avatars/svg/ and copies to the web app and the extension.
"""
import json
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent.parent
OUT = HERE / "svg"
COPIES = [ROOT / "apps/web/public/avatars", ROOT / "apps/extension/static/avatars"]

INK = "#2b2e32"
PAPER = "#f9f8f7"
BRAND = "#635bff"
SLATE = "#5e6e85"

# palette id (enums.ts officerPalette, same order) -> (agent label, colour, default glyph)
AGENTS = [
    ("gst", "GST", "#3f7f77", "GST"),
    ("shopping", "Income tax", "#4b55a3", "ITR"),
    ("reports", "Reports", "#5d7a2c", "MIS"),
    ("hr", "Payroll", "#94641c", "EPF"),
    ("sand", "Company law", "#7b4b9a", "ROC"),
    ("cyan", "TDS", "#b0503a", "TDS"),
]
HELPERS = ["explorer", "resolver", "recipe-tidy", "router"]

GLYPHS = {  # small icons centred on 0,0, stroked in PAPER
    "GST": '<path d="M-4.5 -6.5H4.5V6.5L2.2 5L0 6.5L-2.2 5L-4.5 6.5Z"/><path d="M-2 -2.5H2M-2 1H2"/>',
    "ITR": '<path d="M-4.5 4.5L4.5 -4.5"/><circle cx="-3.5" cy="-3.5" r="1.8"/><circle cx="3.5" cy="3.5" r="1.8"/>',
    "ROC": '<path d="M-6 6H6M-4 6V-1M0 6V-1M4 6V-1M-6.5 -2.5L0 -6.5L6.5 -2.5Z"/>',
    "EPF": '<circle cx="-1.5" cy="-3" r="2.6"/><path d="M-6.5 6C-6.5 2.5 -4.5 0.8 -1.5 0.8S3.5 2.5 3.5 6"/>',
    "TDS": '<path d="M-6 -2.5L0 -6L6 -2.5V4L0 7L-6 4Z"/><path d="M-6 -2.5L0 1L6 -2.5M0 1V7"/>',
    "MIS": '<path d="M-6 6V-1M-2 6V-5M2 6V0M6 6V-3"/>',
    "explorer": '<circle cx="0" cy="0" r="6.5"/><path d="M2.8 -2.8L-1 -1L-2.8 2.8L1 1Z"/>',
    "resolver": '<circle cx="-1" cy="-1" r="4.5"/><path d="M2.4 2.4L6 6"/>',
    # a list with a tick: tidies a saved recipe
    "recipe-tidy": '<path d="M-6 -5H2M-6 -1H2M-6 3H-1"/><path d="M1 3.5L3 5.5L6.5 1.5"/>',
    # one line splitting in two: routes an order
    "router": '<path d="M-6 0H-1L4 -5M-1 0L4 5"/><path d="M2 -5.5H4.5V-3M2 5.5H4.5V3"/>',
}


def head_tab(accent):
    # A browser-tab silhouette: flat bottom, one rounded and one slanted top corner.
    return (
        f'<path d="M7 56V23Q7 13 17 13H37Q42 13 45 17L51 25Q53 28 57 28V56Z" fill="{INK}" '
        f'stroke="{PAPER}" stroke-width="2.5" paint-order="stroke" stroke-linejoin="round"/>'
        f'<path d="M14 21H30" stroke="{accent}" stroke-width="3" stroke-linecap="round"/>'
        # Eyes: symmetric about the head's centre line (x 32), raised clear of the badge corner.
        f'<g class="eyes" fill="{PAPER}"><rect x="22.5" y="27" width="7" height="9" rx="3.5"/>'
        f'<rect x="34.5" y="27" width="7" height="9" rx="3.5"/></g>'
    )


# Badge in the bottom-right corner: centre (50.5, 50.5), 24 across + 3 stroke = box 37..64,
# clear of the eyes (they end at y 36). Same size as option b on Mascots.dc.html.
BADGE = 50.5


def _glyph(glyph):
    return (f'<g transform="translate({BADGE} {BADGE})" fill="none" stroke="{PAPER}" stroke-width="2" '
            f'stroke-linecap="round" stroke-linejoin="round">{GLYPHS[glyph]}</g>')


def round_badge(colour, glyph):
    return f'<circle cx="{BADGE}" cy="{BADGE}" r="12" fill="{colour}" stroke="{PAPER}" stroke-width="3"/>' + _glyph(glyph)


def square_badge(glyph):
    return (f'<rect x="{BADGE - 12}" y="{BADGE - 12}" width="24" height="24" rx="6" fill="{SLATE}" stroke="{PAPER}" '
            f'stroke-width="3"/>' + _glyph(glyph))


def svg(inner, label):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" '
            f'role="img" aria-label="{label}"><title>{label}</title>{inner}</svg>\n')


def build():
    rows = []  # (file, index row, svg text)
    rows.append(("orchestrator.svg", {"role": "orchestrator", "label": "Orchesh"},
                 svg(head_tab(BRAND), "Orchesh")))
    for pal, name, colour, glyph in AGENTS:
        label = f"{name} agent"
        rows.append((f"agent-{pal}.svg",
                     {"role": "agent", "palette": pal, "colour": colour, "glyph": glyph, "label": label},
                     svg(head_tab(colour) + round_badge(colour, glyph), label)))
    for h in HELPERS:
        label = f"{h} helper"
        rows.append((f"helper-{h}.svg", {"role": "helper", "name": h, "glyph": h, "label": label},
                     svg(head_tab(SLATE) + square_badge(h), label)))
    return rows


# // shortcut: the sheet is an HTML page, not avatar-sheet.png (no SVG rasteriser installed) — upgrade: render it to PNG with cairosvg or rsvg-convert
def sheet(rows):
    def strip(bg, ink, border):
        cells = "".join(
            f'<figure style="margin:0;display:flex;flex-direction:column;align-items:center;gap:6px">'
            # every avatar at 96, 48 and 32 px: the eyes must read at each size
            f'<div style="display:flex;align-items:flex-end;gap:6px">'
            + "".join(f'<img src="svg/{f}" width="{s}" alt="{r["label"]} {s}px">' for s in (96, 48, 32))
            + f'</div><figcaption style="font-size:11px;color:{ink}">{r["label"]}</figcaption></figure>'
            for f, r, _ in rows)
        return (f'<div style="background:{bg};border:1.5px solid {border};border-radius:12px;padding:20px;'
                f'display:flex;flex-wrap:wrap;align-items:flex-end;gap:18px">{cells}</div>')
    return ('<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Orchesh avatars</title></head>\n'
            '<body style="margin:0;padding:32px;background:#f6f8fb;font-family:Roboto,Arial,sans-serif;'
            'display:flex;flex-direction:column;gap:16px">\n<h1 style="margin:0;font-size:22px">Orchesh avatars '
            '(tab head)</h1>\n' + strip("#ffffff", "#5e6e85", "#e3e8ef") + "\n" +
            strip("#14171c", "#9aa7b8", "#2a3039") + "\n</body></html>\n")


def main():
    rows = build()
    OUT.mkdir(exist_ok=True)
    for f, _, text in rows:
        (OUT / f).write_text(text)
    (OUT / "index.json").write_text(json.dumps([{"file": f, **r} for f, r, _ in rows], indent=1) + "\n")
    (HERE / "avatar-sheet.html").write_text(sheet(rows))
    for dest in COPIES:
        dest.mkdir(parents=True, exist_ok=True)
        for f, _, _ in rows:
            shutil.copyfile(OUT / f, dest / f)
    print(f"wrote {len(rows)} avatars to {OUT} and copied them to {len(COPIES)} app folders")


if __name__ == "__main__":
    main()
