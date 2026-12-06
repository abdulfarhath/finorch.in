#!/usr/bin/env python3
"""FINORCH logo generator: block capitals, the O is the Orchesh orchestrator avatar (F-22 visor head).

  finorch-dark.svg    white letters, for dark backgrounds
  finorch-light.svg   ink letters, for light backgrounds
  finorch-mark.svg    the head alone (favicon, app icon)
  logo-sheet.html     every file on dark and light at three sizes

The letters are plain geometric shapes drawn here (no font file, no licence question).
The head comes from ../avatars/mascot.py, so the logo O and the app avatar never drift apart.

Usage:  python3 fix-kit/design/logo/logo.py [--tagline "THE WEB, AUTOMATED..."]
"""
import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "avatars"))
from mascot import BRAND, INK, PAPER  # noqa: E402

CAP = 100   # cap height
GAP = 12    # space between letters: FINORCH is one word, spaced evenly
SLANT = -12  # degrees: letters lean forward (owner pick, round 3)
TAN = 0.2126  # tan(12 deg): how far the bottom of a letter moves left

# Each letter: (width, svg path in the box 4..96 tall). Bars are 18 thick; every letter is also
# stroked with ROUND (round joins) in its own colour, which makes the bars 26 thick, the box 0..100
# and every corner soft (round 4, after the owner's pick: heavy, wide, slanted, rounded caps).
ROUND = 8
LETTERS = {
    "F": (84, "M4 4H80V22H22V41H70V59H22V96H4Z"),
    "I": (26, "M4 4H22V96H4Z"),
    "N": (92, "M4 96V4H24L68 64V4H88V96H68L24 36V96Z"),
    "R": (94, "M4 96V4H76Q88 4 88 16V42Q88 54 76 54L90 96H68L56 58H22V96Z M22 20H70V40H22Z"),
    "C": (90, "M16 4H86V22H22V78H86V96H16Q4 96 4 84V16Q4 4 16 4Z"),
    "H": (92, "M4 4H22V41H70V4H88V96H70V59H22V96H4Z"),
}
O_W = 96
# the ring (same 18 + ROUND stroke as every letter) and its counter, which holds the face
O_OUTER = "M34 4H62Q92 4 92 34V66Q92 96 62 96H34Q4 96 4 66V34Q4 4 34 4Z"
O_INNER = "M38 22H58Q74 22 74 38V62Q74 78 58 78H38Q22 78 22 62V38Q22 22 38 22Z"

# The logo O is our orchestrator avatar redrawn to sit in the word: the same round head, visor,
# two pill eyes and two indigo stripes, with a ring in the letter colour (half a bar thick) and the
# same slant as the letters. The head path spans x 6..55.5, y 7..57 of the 64-unit avatar box.
HEAD_X0, HEAD_Y0, HEAD_X1, HEAD_Y1 = 6, 7, 55.5, 57
RING = 13  # ring thickness in cap units
HEAD_SCALE = (CAP * 1.06 - RING) / (HEAD_Y1 - HEAD_Y0)
HEAD_W = (HEAD_X1 - HEAD_X0) * HEAD_SCALE + RING
OVERSHOOT = CAP * 0.03
TAGLINE = "THE WEB, AUTOMATED..."


def logo_o(colour, ring=None):
    """The O in the 64-unit avatar box: ring (letter colour) + dark head + visor + eyes + stripes."""
    ring = RING / HEAD_SCALE if ring is None else ring
    return (
        f'<path d="M29 7C42 7 52 15 54 27C55.5 36 52 46 44 52C38 56.5 31 58 24 57C13 55.5 6 46 6 34C6 19 16 7 29 7Z" '
        f'fill="{INK}" stroke="{colour}" stroke-width="{ring:.2f}" stroke-linejoin="round"/>'
        f'<path d="M14 21.5L20.5 18.3M13 27.3L19.5 24.1" fill="none" stroke="{BRAND}" stroke-width="3.4" '
        f'stroke-linecap="round"/>'
        f'<ellipse cx="33" cy="32.5" rx="15" ry="11.5" transform="rotate(-12 33 32.5)" fill="{PAPER}"/>'
        f'<g fill="{INK}"><rect x="29.4" y="26.6" width="4.2" height="8.2" rx="2.1"/>'
        f'<rect x="38.6" y="25.3" width="4.2" height="8.2" rx="2.1"/></g>'
    )


def o_letter(colour, bg):
    """The O: our orchestrator avatar as a letter of the word. Ring = letter colour; counter = the
    avatar's dark head with its white visor, two dark pill eyes and two indigo stripes."""
    return (
        f'<path d="{O_OUTER} {O_INNER}" fill="{colour}" fill-rule="evenodd" stroke="{colour}" '
        f'stroke-width="{ROUND}" stroke-linejoin="round"/>'
        # a thin gap in the background colour keeps the ring readable when ring and head share a colour
        f'<path d="{O_INNER}" fill="{INK}" stroke="{bg}" stroke-width="3"/>'
        f'<path d="M30 36L38 31.8M29 43.5L37 39.3" fill="none" stroke="{BRAND}" stroke-width="4.6" '
        f'stroke-linecap="round"/>'
        f'<ellipse cx="51" cy="54" rx="20" ry="15" transform="rotate(-12 51 54)" fill="{PAPER}"/>'
        f'<g fill="{INK}"><rect x="44.5" y="45.5" width="5.6" height="11.5" rx="2.8"/>'
        f'<rect x="56.5" y="43.5" width="5.6" height="11.5" rx="2.8"/></g>'
    )


def letter(x, d, colour, inner=None):
    # slant about the baseline: shift right by the slant at y=CAP so the bottom stays at x
    body = inner if inner is not None else (
        f'<path d="{d}" fill="{colour}" fill-rule="evenodd" stroke="{colour}" stroke-width="{ROUND}" '
        f'stroke-linejoin="round"/>')
    return f'<g transform="translate({x + TAN * CAP:.2f} 0) skewX({SLANT})">{body}</g>'



def wordmark(colour, tagline=TAGLINE, bg="#14171c"):
    parts, x = [], 0.0
    for ch in "FINORCH":
        if ch == "O":
            parts.append(letter(x, None, colour, o_letter(colour, bg)))
            x += O_W
        else:
            w, d = LETTERS[ch]
            parts.append(letter(x, d, colour))
            x += w
        x += GAP
    width = x - GAP + TAN * CAP
    pad = 14
    top, bottom = -pad, CAP + pad
    tag = ""
    if tagline:
        # shortcut: tagline is live <text> in a system sans — upgrade: outline it (Inkscape "object to path") before print or trademark use
        size = 24
        base = CAP + 28 + size * 0.8
        n = len(tagline)
        # spread the letters from the F to the H (bold caps are about 0.55 em wide)
        spacing = max(0.0, (width - TAN * CAP - n * size * 0.55) / (n - 1))
        bottom = base + pad
        tag = (f'<g transform="translate({TAN * base:.2f} 0) skewX({SLANT})"><text x="0" y="{base:.1f}" '
               f'font-family="Ubuntu Sans, Geist, Inter, Arial, sans-serif" font-weight="700" font-size="{size}" '
               f'letter-spacing="{spacing:.2f}" fill="{colour}">{tagline}</text></g>')
    vb = f"{-pad} {top:.1f} {width + 2 * pad:.1f} {bottom - top:.1f}"
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="FINORCH">'
            f'<title>FINORCH</title>{"".join(parts)}{tag}</svg>\n')


def mark():
    # the logo O alone, upright (favicon, app icon); off-white ring reads on light and dark
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="-2 -2 100 104" role="img" '
            f'aria-label="FINORCH"><title>FINORCH</title>{o_letter(PAPER, "#14171c")}</svg>\n')


def sheet(files):
    def strip(bg, border):
        rows = "".join(
            f'<div style="display:flex;align-items:center;gap:32px;flex-wrap:wrap">'
            + "".join(f'<img src="{f}" style="height:{h}px" alt="FINORCH {h}px">' for h in (120, 60, 28))
            + "</div>"
            for f in files[bg])
        return (f'<div style="background:{bg};border:1.5px solid {border};border-radius:12px;padding:32px;'
                f'display:flex;flex-direction:column;gap:28px">{rows}</div>')
    return ('<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>FINORCH logo</title></head>\n'
            '<body style="margin:0;padding:32px;background:#f6f8fb;font-family:Arial,sans-serif;'
            'display:flex;flex-direction:column;gap:16px">\n<h1 style="margin:0;font-size:22px">FINORCH logo</h1>\n'
            + strip("#14171c", "#2a3039") + "\n" + strip("#ffffff", "#e3e8ef") + "\n</body></html>\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tagline", help="one line under the wordmark, in capitals")
    a = ap.parse_args()
    out = {
        "finorch-dark.svg": wordmark(PAPER, None),
        "finorch-light.svg": wordmark(INK, None, "#ffffff"),
        "finorch-mark.svg": mark(),
    }
    dark, light = ["finorch-dark.svg", "finorch-mark.svg"], ["finorch-light.svg", "finorch-mark.svg"]
    if True:
        t = (a.tagline or TAGLINE).upper()
        out["finorch-tag-dark.svg"] = wordmark(PAPER, t)
        out["finorch-tag-light.svg"] = wordmark(INK, t, "#ffffff")
        dark.insert(1, "finorch-tag-dark.svg")
        light.insert(1, "finorch-tag-light.svg")
    for f, text in out.items():
        (HERE / f).write_text(text)
    (HERE / "logo-sheet.html").write_text(sheet({"#14171c": dark, "#ffffff": light}))
    print(f"wrote {len(out)} logo files and logo-sheet.html to {HERE}")


if __name__ == "__main__":
    main()
