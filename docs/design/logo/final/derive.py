#!/usr/bin/env python3
"""Derive every FINORCH logo file from the final master `finorch-logo.png` (owner, 6 Dec 2026, F-23).

The master is never edited. This script draws nothing: it only cuts out and recolours the master's
own pixels.

  finorch-logo-dark-bg.png    the master with a transparent background (for dark surfaces)
  finorch-logo-light-bg.png   the same, white letters and O ring turned charcoal (for light surfaces);
                              the visor, eyes, head and indigo stripes keep their pixels
  finorch-wordmark-on-{dark,light}.png  the two above trimmed to the letters, 120 px tall (for the UI)
  finorch-icon-<n>.png        the O alone on a transparent background, n = 16 .. 512
  finorch-apple-icon-180.png  the O on the master's black (iOS home screen)
  logo-sheet.html             every file on dark and light

Usage:  python3 -I docs/design/logo/final/derive.py   (needs Pillow and numpy)
"""
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
MASTER = HERE / "finorch-logo.png"
CHARCOAL = np.array([43, 46, 50], float)  # #2B2E32, the app's ink
ICON_SIZES = [16, 32, 48, 128, 180, 512]
UI_FILES = ["finorch-wordmark-on-dark.png", "finorch-wordmark-on-light.png", "finorch-icon-16.png",
            "finorch-icon-32.png", "finorch-icon-48.png", "finorch-icon-128.png", "finorch-icon-180.png"]
COPIES = [ROOT / "apps/web/public/brand", ROOT / "apps/extension/static/brand"]  # served by the app and the extension
TAB_ICON = ROOT / "apps/web/src/app/icon.png"  # the web app's browser tab icon


def components(mask):
    """Connected white regions of a bool mask, largest first: list of (bool mask, bbox)."""
    img = Image.fromarray(np.where(mask, 255, 0).astype(np.uint8))
    out, k = [], 1
    arr = np.asarray(img).copy()
    while True:
        ys, xs = np.nonzero(arr == 255)
        if len(ys) == 0 or k > 250:
            break
        work = Image.fromarray(arr).copy()  # a fromarray image ignores floodfill unless copied
        ImageDraw.floodfill(work, (int(xs[0]), int(ys[0])), k)
        arr = np.asarray(work).copy()
        m = arr == k
        yy, xx = np.nonzero(m)
        out.append((m, (xx.min(), yy.min(), xx.max(), yy.max())))
        arr[m] = 0
        k += 1
    return sorted(out, key=lambda c: -c[0].sum())


def main():
    rgb = np.asarray(Image.open(MASTER).convert("RGB")).astype(float)
    h, w, _ = rgb.shape
    lum = rgb.mean(axis=2)
    bg_lum = float(np.median(lum[:20, :20]))
    white_lum = 249.0

    # 1. background = every dark region except the head inside the O ring (the R's hole is background too).
    #    The head is the dark region that touches the visor (the white shape that never touches the border).
    white = lum > 128
    comps = components(white)
    dark_comps = components(lum < 90)
    border = np.zeros((h, w), bool)
    border[0, :] = border[-1, :] = border[:, 0] = border[:, -1] = True
    outside = next(m for m, _ in dark_comps if (m & border).any())
    visor = np.zeros_like(white)
    for m, _ in comps:
        grown = np.asarray(Image.fromarray(m.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(5))) > 0
        if not (grown & outside).any():
            visor |= m
    grown_visor = np.asarray(Image.fromarray(visor.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(9))) > 0
    head = np.zeros_like(white)
    for m, _ in dark_comps:
        if (m & grown_visor).any():
            head |= m
    bg = (lum < 90) & ~head
    near_bg = np.asarray(Image.fromarray(bg.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0
    edge = near_bg & ~bg  # anti-aliased rim of letters and ring against the background

    alpha = np.full((h, w), 255.0)
    alpha[bg] = 0
    t_edge = np.clip((lum - bg_lum) / (white_lum - bg_lum), 0, 1)
    alpha[edge] = 255 * t_edge[edge]

    # dark-bg copy: master colours; rim pixels become pure white with their coverage as alpha
    dark_rgb = rgb.copy()
    dark_rgb[edge] = 249
    save(dark_rgb, alpha, "finorch-logo-dark-bg.png")

    # 2. light copy: white shapes turn charcoal, except the visor (with its eyes) and the indigo stripes
    visor_zone = np.asarray(Image.fromarray(visor.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    keep = visor_zone | (sat > 40)  # visor with its eyes and edge, and the indigo stripes
    head_dark = np.array([32, 35, 38], float)
    light_rgb = rgb.copy()
    recolour = ~bg & ~keep
    t = np.clip((lum - head_dark.mean()) / (white_lum - head_dark.mean()), 0, 1)[..., None]
    light_rgb[recolour] = (t * CHARCOAL + (1 - t) * head_dark)[recolour]
    light_rgb[edge & ~keep] = CHARCOAL
    save(light_rgb, alpha, "finorch-logo-light-bg.png")

    # UI copies: the same two files trimmed to the letters (small margin) and scaled to 120 px tall
    ys, xs = np.nonzero(alpha > 8)
    pad = 6
    trim = (max(xs.min() - pad, 0), max(ys.min() - pad, 0), min(xs.max() + pad, w), min(ys.max() + pad, h))
    for src, name in [("finorch-logo-dark-bg.png", "finorch-wordmark-on-dark.png"),
                      ("finorch-logo-light-bg.png", "finorch-wordmark-on-light.png")]:
        im = Image.open(HERE / src).crop(trim)
        im.resize((round(im.width * 120 / im.height), 120), Image.LANCZOS).save(HERE / name)

    # 3. icon: only the O's own pixels (ring, head, visor, stripes) on the master's background, cut square
    # the O = the head with its visor and stripes, grown by the ring's width (16 px in the master) plus
    # 3 px of anti-aliased rim. (The ring itself touches the N and the R, so it cannot be cut out alone.)
    inside = head | visor | (np.asarray(Image.fromarray(grown_visor.astype(np.uint8) * 255)) > 0)
    o_mask = np.asarray(Image.fromarray(inside.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(39))) > 0
    oy, ox = np.nonzero(o_mask)
    mx, my = (ox.min() + ox.max()) / 2, (oy.min() + oy.max()) / 2
    bg_colour = np.median(rgb[:20, :20].reshape(-1, 3), axis=0)

    def square(scale):
        side = int(max(ox.max() - ox.min(), oy.max() - oy.min()) * scale)
        return (int(mx - side / 2), int(my - side / 2), int(mx - side / 2) + side, int(my - side / 2) + side)

    # tab / menu / extension icons (owner, 6 Dec 15:54, D-155: "bigger, best visible"): the O is a wide oval, so
    # alone on a transparent square it filled only ~78% of the height. Now the O sits on the master's own black,
    # cut almost to its width, in a rounded square tile that fills the whole icon. The O stays the master's pixels.
    o_on_black = Image.fromarray(np.where(o_mask[..., None], rgb, bg_colour).astype(np.uint8))
    tile_src = o_on_black.crop(square(1.06))
    for n in ICON_SIZES:
        rounded(tile_src, n).save(HERE / f"finorch-icon-{n}.png")
    # iOS home screen rounds the corners itself: a square tile with a little more room
    tile = o_on_black.crop(square(1.1))
    tile.resize((180, 180), Image.LANCZOS).save(HERE / "finorch-apple-icon-180.png")

    sheet()
    files = sorted(p.name for p in HERE.glob("finorch-*.png"))
    for dest in COPIES:
        shutil.rmtree(dest, ignore_errors=True)
        dest.mkdir(parents=True)
        for f in UI_FILES:
            shutil.copyfile(HERE / f, dest / f)
    # the browser tab icon of the web app (Next.js serves app/icon.png as the favicon)
    shutil.copyfile(HERE / "finorch-icon-32.png", TAB_ICON)
    print(f"wrote {len(files)} files and copied them to {len(COPIES)} app folders and {TAB_ICON.name}")


def rounded(src, n):
    """`src` scaled to n x n with rounded corners (radius 22% of the side); outside the corners transparent.
    The corner mask is drawn 4x larger and scaled down, so its edge is smooth even at 16 px."""
    big = 4 * n
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=round(0.22 * big), fill=255)
    out = src.resize((n, n), Image.LANCZOS).convert("RGBA")
    out.putalpha(mask.resize((n, n), Image.LANCZOS))
    return out


def save(rgb, alpha, name):
    out = np.dstack([np.clip(rgb, 0, 255), alpha]).astype(np.uint8)
    Image.fromarray(out, "RGBA").save(HERE / name)


def sheet():
    def strip(bg, logo):
        icons = "".join(f'<img src="finorch-icon-{n}.png" width="{n}" alt="">' for n in (16, 32, 48, 128))
        return (f'<div style="background:{bg};padding:32px;border-radius:12px;display:flex;flex-direction:column;'
                f'gap:24px"><img src="{logo}" style="height:160px;width:auto" alt="FINORCH">'
                f'<img src="{logo}" style="height:48px;width:auto" alt="FINORCH">'
                f'<div style="display:flex;gap:16px;align-items:end">{icons}</div></div>')
    (HERE / "logo-sheet.html").write_text(
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>FINORCH logo (final)</title></head>\n'
        '<body style="margin:0;padding:32px;background:#f6f8fb;font-family:Arial,sans-serif;display:flex;'
        'flex-direction:column;gap:16px"><h1 style="margin:0;font-size:22px">FINORCH logo (final)</h1>\n'
        '<img src="finorch-logo.png" style="width:100%;max-width:1086px" alt="FINORCH master">\n'
        + strip("#14171c", "finorch-logo-dark-bg.png") + strip("#ffffff", "finorch-logo-light-bg.png")
        + "\n</body></html>\n")


if __name__ == "__main__":
    main()
