"""Builds the two new design-canvas boards for Step A of the avatar refactor.

Mascots.dc.html: three Orchesh mascot heads (baton, tab, stamp), each with the full
avatar set (Orchesh, agent x6, helper, subagent) on light and dark.
Dispatch.dc.html: a first cut of the order dispatch animation, light and dark.

Run: python3 docs/avatar-refactor/mascot-options/gen.py
"""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "design-canvas"

INK = "#2b2e32"
PAPER = "#f9f8f7"
BRAND = "#635bff"
SLATE = "#5e6e85"
AGENTS = [  # (name, colour, short)
    ("GST", "#3f7f77", "GST"),
    ("Income tax", "#4b55a3", "ITR"),
    ("Company law", "#7b4b9a", "ROC"),
    ("Payroll", "#94641c", "EPF"),
    ("TDS", "#b0503a", "TDS"),
    ("Reports", "#5d7a2c", "MIS"),
]

# ---------------------------------------------------------------- heads


def head_baton(accent):
    # An "o" ring broken at the top right by a conductor's baton. Dot eyes inside.
    c = 2 * math.pi * 21
    return (
        f'<circle cx="30" cy="34" r="21" fill="{PAPER}"/>'
        f'<circle cx="30" cy="34" r="21" fill="none" stroke="{PAPER}" stroke-width="12" '
        f'stroke-dasharray="{c - 20:.1f} 20" transform="rotate(-24 30 34)" stroke-linecap="round"/>'
        f'<circle cx="30" cy="34" r="21" fill="none" stroke="{INK}" stroke-width="8" '
        f'stroke-dasharray="{c - 20:.1f} 20" transform="rotate(-24 30 34)" stroke-linecap="round"/>'
        f'<path d="M37 27L57 7" stroke="{accent}" stroke-width="4" stroke-linecap="round"/>'
        f'<circle cx="37" cy="27" r="3.6" fill="{accent}"/>'
        f'<g class="eyes" fill="{INK}"><circle cx="24" cy="35" r="3"/><circle cx="34" cy="35" r="3"/></g>'
    )


def head_tab(accent):
    # A browser-tab silhouette: flat bottom, one rounded and one slanted top corner.
    return (
        f'<path d="M7 56V23Q7 13 17 13H37Q42 13 45 17L51 25Q53 28 57 28V56Z" fill="{INK}" '
        f'stroke="{PAPER}" stroke-width="2.5" paint-order="stroke" stroke-linejoin="round"/>'
        f'<path d="M14 21H30" stroke="{accent}" stroke-width="3" stroke-linecap="round"/>'
        f'<g class="eyes" fill="{PAPER}"><rect x="19" y="33" width="7" height="9" rx="3.5"/>'
        f'<rect x="33" y="33" width="7" height="9" rx="3.5"/></g>'
    )


def _seal_path(cx, cy, a, bumps=20, depth=1.5, n=4.0, steps=240):
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        ct, st = math.cos(t), math.sin(t)
        r = a / ((abs(ct) ** n + abs(st) ** n) ** (1 / n))
        r += depth * math.cos(bumps * t)
        pts.append(f"{cx + r * ct:.2f} {cy + r * st:.2f}")
    return "M" + "L".join(pts) + "Z"


SEAL = _seal_path(31, 33, 23)


def head_stamp(accent):
    # A rounded square with a stamped-seal edge, dash eyes and a small tick.
    return (
        f'<path d="{SEAL}" fill="{INK}" stroke="{PAPER}" stroke-width="2.5" paint-order="stroke"/>'
        f'<g class="eyes" stroke="{PAPER}" stroke-width="3.4" stroke-linecap="round">'
        f'<path d="M20 30H27"/><path d="M35 30H42"/></g>'
        f'<path d="M25 41L29 45L37 37" fill="none" stroke="{accent}" stroke-width="3" '
        f'stroke-linecap="round" stroke-linejoin="round"/>'
    )


HEADS = [
    ("a", "Baton head", head_baton,
     "The head is an “o” ring broken by a conductor’s baton: Orchesh conducts the agents. "
     "No visor, no face plate, no fur, no blob."),
    ("b", "Tab head", head_tab,
     "The head is a browser-tab outline, because Orchesh works in your tab. "
     "The accent line is the tab’s title bar."),
    ("c", "Stamp head", head_stamp,
     "A rounded square with a stamped seal edge, dash eyes and a tick, because every saved subagent "
     "is signed. Reads as a seal, not a creature."),
]

# ---------------------------------------------------------------- badges and set

GLYPHS = {  # small icons inside a badge, centred on 0,0, drawn in PAPER
    "GST": '<path d="M-4.5 -6.5H4.5V6.5L2.2 5L0 6.5L-2.2 5L-4.5 6.5Z"/><path d="M-2 -2.5H2M-2 1H2"/>',
    "ITR": '<path d="M-4.5 4.5L4.5 -4.5"/><circle cx="-3.5" cy="-3.5" r="1.8"/><circle cx="3.5" cy="3.5" r="1.8"/>',
    "ROC": '<path d="M-6 6H6M-4 6V-1M0 6V-1M4 6V-1M-6.5 -2.5L0 -6.5L6.5 -2.5Z"/>',
    "EPF": '<circle cx="-1.5" cy="-3" r="2.6"/><path d="M-6.5 6C-6.5 2.5 -4.5 0.8 -1.5 0.8S3.5 2.5 3.5 6"/>',
    "TDS": '<path d="M-6 -2.5L0 -6L6 -2.5V4L0 7L-6 4Z"/><path d="M-6 -2.5L0 1L6 -2.5M0 1V7"/>',
    "MIS": '<path d="M-6 6V-1M-2 6V-5M2 6V0M6 6V-3"/>',
    "explorer": '<circle cx="0" cy="0" r="6.5"/><path d="M2.8 -2.8L-1 -1L-2.8 2.8L1 1Z"/>',
    "resolver": '<circle cx="-1" cy="-1" r="4.5"/><path d="M2.4 2.4L6 6"/>',
}


def round_badge(colour, glyph):
    return (
        f'<circle cx="49" cy="49" r="12" fill="{colour}" stroke="{PAPER}" stroke-width="3"/>'
        f'<g transform="translate(49 49)" fill="none" stroke="{PAPER}" stroke-width="2" '
        f'stroke-linecap="round" stroke-linejoin="round">{GLYPHS[glyph]}</g>'
    )


def square_badge(glyph):
    return (
        f'<rect x="37" y="37" width="24" height="24" rx="6" fill="{SLATE}" stroke="{PAPER}" stroke-width="3"/>'
        f'<g transform="translate(49 49)" fill="none" stroke="{PAPER}" stroke-width="2" '
        f'stroke-linecap="round" stroke-linejoin="round">{GLYPHS[glyph]}</g>'
    )


def svg(inner, size, label):
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 64 64" role="img" '
            f'aria-label="{label}">{inner}</svg>')


def subagent(colour, text, size, label):
    return svg(
        f'<circle cx="32" cy="32" r="29" fill="{colour}"/>'
        f'<text x="32" y="38.5" text-anchor="middle" font-family="Roboto, Arial, sans-serif" '
        f'font-size="17" font-weight="700" fill="#ffffff">{text}</text>', size, label)


def avatar_set(head, dark):
    bg = "#14171c" if dark else "#ffffff"
    border = "#2a3039" if dark else "#e3e8ef"
    muted = "#9aa7b8" if dark else "#5e6e85"
    cap = f'font-size:11px;line-height:14px;color:{muted};text-align:center'
    cell = lambda inner, txt: (f'<div style="display:flex;flex-direction:column;align-items:center;gap:6px">'
                               f'{inner}<div style="{cap}">{txt}</div></div>')
    orch = cell(svg(head(BRAND), 96, "Orchesh"), "Orchesh")
    agents = "".join(
        cell(svg(head(c) + round_badge(c, g), 56, f"{n} agent"), f"{n} agent") for n, c, g in AGENTS)
    helpers = "".join(
        cell(svg(head(SLATE) + square_badge(g), 56, f"{g} helper"), f"{g} helper") for g in ("explorer", "resolver"))
    subs = "".join(
        cell(subagent(c, t, 44, f"{t} subagent"), f"{t} subagent")
        for (_, c, _), t in zip(AGENTS[:3], ("3B", "REG", "AOC")))
    sizes = "".join(svg(head(BRAND), s, f"Orchesh {s}px") for s in (48, 32, 24))
    return (
        f'<div style="background:{bg};border:1.5px solid {border};border-radius:12px;padding:20px;'
        f'display:flex;align-items:center;gap:22px;flex-wrap:wrap">'
        f'{orch}<div style="width:1px;align-self:stretch;background:{border}"></div>'
        f'<div style="display:grid;grid-template-columns:repeat(6,64px);gap:10px 6px">{agents}</div>'
        f'<div style="width:1px;align-self:stretch;background:{border}"></div>'
        f'<div style="display:flex;gap:10px">{helpers}</div>'
        f'<div style="display:flex;gap:10px">{subs}</div>'
        f'<div style="display:flex;align-items:flex-end;gap:10px;margin-left:auto">{sizes}</div>'
        f'</div>'
    )


HELMET = """<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&amp;family=Roboto+Mono:wght@500&amp;display=swap">
<style>
body { margin: 0; }
.eyes { transform-box: fill-box; transform-origin: center; animation: or-blink 5.2s infinite; }
@keyframes or-blink { 0%, 44%, 50%, 100% { transform: scaleY(1); } 47% { transform: scaleY(.1); } }
%EXTRA%
@media (prefers-reduced-motion: reduce) { .eyes, .dx * { animation: none !important; } }
</style>
</helmet>"""


def page(title, w, h, body, extra=""):
    return (f'<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>{title}</title>\n'
            f'<script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n'
            f'{HELMET.replace("%EXTRA%", extra)}\n'
            f'<div style="width:{w}px;height:{h}px;box-sizing:border-box;padding:48px 56px;background:#f6f8fb;'
            f'color:#0a2540;font-family:Roboto,\'Helvetica Neue\',Arial,sans-serif;display:flex;'
            f'flex-direction:column;gap:24px">\n{body}\n</div>\n</x-dc>\n</body>\n</html>\n')


def mascots_board():
    rows = []
    for key, name, head, why in HEADS:
        rows.append(
            f'<section style="display:flex;flex-direction:column;gap:10px">'
            f'<div style="display:flex;align-items:baseline;gap:12px"><span style="font-family:\'Roboto Mono\',monospace;'
            f'font-size:13px;color:#5e6e85">option {key}</span><h2 style="margin:0;font-size:22px;line-height:28px">{name}</h2>'
            f'<p style="margin:0;font-size:14px;line-height:20px;color:#3c4f69">{why}</p></div>'
            f'<div style="display:grid;grid-template-columns:1fr;gap:10px">{avatar_set(head, False)}{avatar_set(head, True)}</div>'
            f'</section>')
    head = (
        '<header style="display:flex;flex-direction:column;gap:6px">'
        '<div style="font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#5e6e85">'
        'Orchesh · mascot options · pick one</div>'
        '<h1 style="margin:0;font-size:30px;line-height:38px">Three new heads, same system</h1>'
        '<p style="margin:0;max-width:1100px;font-size:15px;line-height:22px;color:#3c4f69">'
        'Each option keeps the rules: Orchesh has no badge, an agent has a round badge in its colour, '
        'a helper has a square slate badge, a subagent is a flat circle with no face. Light row on top, dark row under it. '
        'The old visor face is gone: it was too close to the Copilot visor and the crewmate visor. '
        'Checked against Copilot Mico (floating blob/flame face), OpenAI Dots (plush shapes with accessories), '
        'Meta Jolly (fuzzy, rosy cheeks), Grok companions, Discord Clyde, Perplexity (asterisk mark, no mascot) '
        'and the crewmate: none of the three uses a blob, fur, visor, plush body or asterisk.</p></header>')
    return page("Orchesh mascot options", 1440, 1620, head + "".join(rows))


# ---------------------------------------------------------------- dispatch


def place(x, y, size, inner, cls):
    k = size / 64
    return (f'<g transform="translate({x - size / 2:.1f} {y - size / 2:.1f}) scale({k:.4f})">'
            f'<g class="{cls}">{inner}</g></g>')


def sub_inner(colour, text):
    return (f'<circle cx="32" cy="32" r="29" fill="{colour}"/>'
            f'<text x="32" y="38.5" text-anchor="middle" font-size="17" font-weight="700" fill="#ffffff">{text}</text>')


def dispatch_panel(dark, uid):
    bg = "#14171c" if dark else "#ffffff"
    ink = "#e8edf3" if dark else "#0a2540"
    muted = "#9aa7b8" if dark else "#5e6e85"
    line = "#3a4250" if dark else "#d5dce6"
    W, H = 620, 520
    ox, oy = W / 2, 70
    ag_y, sub_y = 230, 380
    xs = [70 + i * (W - 140) / 5 for i in range(6)]
    pick = 0  # GST
    sub_names = ["3B", "REG", "LUT", "RFD"]
    sub_xs = [xs[pick] + dx for dx in (-30, 30, 90, 150)]
    sub_pick = 2
    g = []
    # lines from Orchesh to every agent (faint), chosen one draws in colour
    for i, x in enumerate(xs):
        g.append(f'<path d="M{ox} {oy + 34}C{ox} {oy + 100},{x} {ag_y - 100},{x} {ag_y - 30}" fill="none" '
                 f'stroke="{line}" stroke-width="1.5" class="d-faint"/>')
    x = xs[pick]
    g.append(f'<path d="M{ox} {oy + 34}C{ox} {oy + 100},{x} {ag_y - 100},{x} {ag_y - 30}" fill="none" '
             f'stroke="{AGENTS[pick][1]}" stroke-width="3" stroke-linecap="round" pathLength="1" class="d-line1"/>')
    for sx in sub_xs:
        g.append(f'<path d="M{x} {ag_y + 30}C{x} {ag_y + 80},{sx} {sub_y - 70},{sx} {sub_y - 24}" fill="none" '
                 f'stroke="{line}" stroke-width="1.5" class="d-fan"/>')
    sx = sub_xs[sub_pick]
    g.append(f'<path d="M{x} {ag_y + 30}C{x} {ag_y + 80},{sx} {sub_y - 70},{sx} {sub_y - 24}" fill="none" '
             f'stroke="{AGENTS[pick][1]}" stroke-width="3" stroke-linecap="round" pathLength="1" class="d-line2"/>')
    # nodes
    g.append(place(ox, oy, 68, head_tab(BRAND), "d-orch"))
    for i, (n, c, gl) in enumerate(AGENTS):
        cls = "d-agent d-chosen" if i == pick else "d-agent d-other"
        g.append(place(xs[i], ag_y, 52, head_tab(c) + round_badge(c, gl), cls) +
                 f'<text x="{xs[i]}" y="{ag_y + 44}" text-anchor="middle" font-size="12" fill="{muted}" '
                 f'class="d-other-t{"" if i != pick else " d-chosen-t"}">{n}</text>')
    for j, (sxx, nm) in enumerate(zip(sub_xs, sub_names)):
        cls = "d-sub d-subpick" if j == sub_pick else "d-sub"
        g.append(place(sxx, sub_y, 40, sub_inner(AGENTS[pick][1], nm), cls))
    g.append(f'<circle cx="{sx}" cy="{sub_y}" r="24" fill="none" stroke="{AGENTS[pick][1]}" stroke-width="2.5" class="d-ring"/>')
    svg_el = (f'<svg width="{W}" height="{H - 90}" viewBox="0 0 {W} {H - 90}" aria-hidden="true" '
              f'font-family="Roboto, Arial, sans-serif">{"".join(g)}</svg>')
    return (
        f'<div class="dx" style="background:{bg};border-radius:14px;border:1.5px solid {line};padding:18px;'
        f'display:flex;flex-direction:column;gap:8px;color:{ink}">'
        f'<div style="font-size:13px;color:{muted}">order: <span style="color:{ink}">renew LUT for a client</span></div>'
        f'{svg_el}'
        f'<div class="d-status" style="display:flex;align-items:center;gap:10px;font-size:14px">'
        f'<span class="d-dot" style="width:8px;height:8px;border-radius:50%;background:{AGENTS[pick][1]}"></span>'
        f'<span>GST agent picked subagent LUT · step 1 of about 6: opening the site</span></div>'
        f'<div role="status" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">'
        f'GST agent picked subagent LUT</div>'
        f'</div>')


DISPATCH_CSS = """
/* one 6 s loop for the board; in the app the same steps run once in about 1.5 s */
.dx .d-orch { animation: d-pop 6s infinite; transform-box: fill-box; transform-origin: center; }
.dx .d-faint { animation: d-faint 6s infinite; }
.dx .d-line1 { stroke-dasharray: 1; animation: d-draw1 6s infinite; }
.dx .d-line2 { stroke-dasharray: 1; animation: d-draw2 6s infinite; }
.dx .d-agent { transform-box: fill-box; transform-origin: center; }
.dx .d-other { animation: d-dim 6s infinite; }
.dx .d-chosen { animation: d-lift 6s infinite; }
.dx .d-fan { animation: d-fan 6s infinite; }
.dx .d-sub { transform-box: fill-box; transform-origin: center; animation: d-subin 6s infinite; }
.dx .d-subpick { animation: d-subpick 6s infinite; }
.dx .d-ring { transform-box: fill-box; transform-origin: center; animation: d-ring 6s infinite; }
.dx .d-status { animation: d-status 6s infinite; }
.dx .d-dot { animation: d-pulse 1.2s infinite; }
@keyframes d-pop   { 0% { opacity: 0; transform: scale(.6); } 6%, 100% { opacity: 1; transform: scale(1); } }
@keyframes d-faint { 0%, 6% { opacity: 0; } 12%, 100% { opacity: 1; } }
@keyframes d-draw1 { 0%, 14% { stroke-dashoffset: 1; } 24%, 100% { stroke-dashoffset: 0; } }
@keyframes d-dim   { 0%, 6% { opacity: 0; } 12%, 22% { opacity: 1; } 30%, 100% { opacity: .28; } }
@keyframes d-lift  { 0%, 6% { opacity: 0; transform: scale(.8); } 12%, 22% { opacity: 1; transform: scale(1); } 28%, 100% { transform: scale(1.18); } }
@keyframes d-fan   { 0%, 30% { opacity: 0; } 36%, 100% { opacity: 1; } }
@keyframes d-subin { 0%, 31% { opacity: 0; transform: scale(.4); } 38%, 46% { opacity: 1; transform: scale(1); } 54%, 100% { opacity: .35; transform: scale(.9); } }
@keyframes d-subpick { 0%, 31% { opacity: 0; transform: scale(.4); } 38%, 46% { opacity: 1; transform: scale(1); } 54%, 100% { opacity: 1; transform: scale(1.2); } }
@keyframes d-draw2 { 0%, 44% { stroke-dashoffset: 1; } 54%, 100% { stroke-dashoffset: 0; } }
@keyframes d-ring  { 0%, 54% { opacity: 0; transform: scale(.6); } 62% { opacity: 1; transform: scale(1.25); } 70%, 100% { opacity: .9; transform: scale(1.1); } }
@keyframes d-status { 0%, 62% { opacity: 0; transform: translateY(6px); } 70%, 100% { opacity: 1; transform: none; } }
@keyframes d-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) {
  .dx .d-other, .dx .d-sub { opacity: .35; } .dx .d-line1, .dx .d-line2 { stroke-dashoffset: 0; }
  .dx .d-sub.d-subpick { opacity: 1; }
}
"""


def dispatch_board():
    head = (
        '<header style="display:flex;flex-direction:column;gap:6px">'
        '<div style="font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#5e6e85">'
        'Orchesh · dispatch animation · first cut</div>'
        '<h1 style="margin:0;font-size:30px;line-height:38px">Orchesh picks the agent, the agent picks the subagent</h1>'
        '<p style="margin:0;max-width:1100px;font-size:15px;line-height:22px;color:#3c4f69">'
        'Shown on every order, in the chat and in the side panel. Orchesh appears, a line draws to the agent it picks, '
        'the other agents fade, the agent’s subagents fan out, the picked one lights up with a ring, and the whole '
        'thing settles into the one live progress line. Here it loops every 6 s; in the app it plays once in about 1.5 s. '
        'With reduced motion on, the final state shows at once. A screen reader hears one line. '
        'Only names are shown, never values. Drawn with option b, the chosen head.</p></header>')
    body = head + ('<div style="display:grid;grid-template-columns:1fr 1fr;gap:24px">'
                   f'{dispatch_panel(False, "l")}{dispatch_panel(True, "d")}</div>')
    return page("Orchesh dispatch animation", 1440, 820, body, DISPATCH_CSS)


if __name__ == "__main__":
    (OUT / "Mascots.dc.html").write_text(mascots_board())
    (OUT / "Dispatch.dc.html").write_text(dispatch_board())
    print("wrote", OUT / "Mascots.dc.html", OUT / "Dispatch.dc.html")
