#!/usr/bin/env python3
"""
Orchesh avatar generator (Hallmark style).

Rebuilds the commander / officer / soldier avatars from the approved Hallmark home screen
and makes every missing state. Same shapes, same colours, same face parts as the originals.

  frame shape = rank      commander: shield · officer: hexagon · soldier: circle
  colour      = officer   gst teal · shopping blue · reports violet · hr pink · commander brass
  ring + face = state     idle (no ring) · working (green) · waiting / needs you (brass)
                          blocked (rose) · done (green, smile)

Usage:  python3 avatar.py out_dir      -> writes all SVGs + index.json
"""
import json, os, sys, hashlib

PAL = {  # main, dark, deep, light, ground
    "gst":       ("#70C1C1", "#2E8383", "#023536", "#C4E6E5", "#001B1C"),
    "shopping":  ("#8AB5E3", "#4F78A2", "#192F46", "#CDE0F5", "#071727"),
    "reports":   ("#B9A6DD", "#7C6A9D", "#322843", "#E1D9F2", "#191125"),
    "hr":        ("#D49DC1", "#946283", "#3E2336", "#EFD5E5", "#220E1C"),
    "commander": ("#FFA54B", "#B26E27", "#482B0E", "#FDD7AC", "#281606"),
}
# New officers take the next palette in this order (identity colours from the design system).
EXTRA_PAL = {
    "sand": ("#C3AF86", "#8A7752", "#3A3020", "#E7DDC9", "#1D1810"),
    "cyan": ("#74BDD4", "#3E8296", "#0F3540", "#C8E6EF", "#04191F"),
}
PAL.update(EXTRA_PAL)

FRAME = {
    "commander": "M60 119 C30 107 9 89 9 57 V19 Q60 6 111 19 V57 C111 89 90 107 60 119 Z",
    "officer":   "M60 9 L108 36.5 V91.5 L60 119 L12 91.5 V36.5 Z",
    "soldier":   "M60 12 A52 52 0 1 1 59.9 12 Z",
}
RING = {"idle": None, "working": "#72D699", "waiting": "#FFA54B", "blocked": "#F3798B", "done": "#72D699"}
LABEL = {"idle": "idle", "working": "working", "waiting": "needs you", "blocked": "blocked", "done": "done"}
HEAD = "M60 83 C48 83 36 82 30 72 L26 42 C27 28 42 21 60 21 C78 21 93 28 94 42 L90 72 C84 82 72 83 60 83 Z"

# brows: (lid y at outer end, lid y at inner end, stroke outer y, stroke inner y)
BROW = {"working": (50.5, 53.5, 47.5, 50.5), "waiting": (52.5, 49, 49.5, 46), "blocked": (50, 56.5, 47, 53.5),
        "idle": (49.5, 52, 46.5, 49), "done": (49.5, 52, 46.5, 49)}
MOUTH = {"working": ('M55 70.8 H65', ' stroke-width="1.9"'),
         "waiting": ('M55 71 Q57.5 69 60 71 Q62.5 73 65 71', ''),
         "blocked": ('M54 73.5 Q60 68.5 66 73.5', ' stroke-width="1.9"'),
         "idle":    ('M53 70 Q60 73 67 70', ' stroke-width="1.9"'),
         "done":    ('M52 69.5 Q60 76 68 69.5', ' stroke-width="1.9"')}  # done: derived (wider smile)

def body(role, m, d):
    if role == "officer":
        return (f'<path d="M49 72 H71 V94 H49 Z" fill="{d}"></path><path d="M11 124 C13 98 33 87 60 87 C87 87 107 98 109 124 Z" fill="#262436"></path>'
                f'<path d="M48 85 L60 107 L72 85 Z" fill="#F3F0F8"></path><path d="M49 85 L60 106 L52 123 L35 123 L39 92 Z" fill="#3D3951"></path>'
                f'<path d="M49 85 L60 106 L52 123 L35 123 L39 92 Z" fill="#3D3951" transform="translate(120,0) scale(-1,1)"></path>'
                f'<path d="M56 89 H64 L62.5 95 H57.5 Z" fill="{m}"></path><path d="M57.5 95 H62.5 L65 113 L60 119 L55 113 Z" fill="{m}"></path>'
                f'<path d="M48 85 L57.5 90.5 L52 97 Z" fill="#F3F0F8"></path><path d="M72 85 L62.5 90.5 L68 97 Z" fill="#F3F0F8"></path>'
                f'<g transform="rotate(-24 25 97)"><path d="M16 93.5 H34 V100.5 H16 Z" fill="#0D0B19"></path><path d="M16 97 H34" stroke="#FFA54B" stroke-width="1.4" fill="none"></path></g>'
                f'<g transform="rotate(24 95 97)"><path d="M86 93.5 H104 V100.5 H86 Z" fill="#0D0B19"></path><path d="M86 97 H104" stroke="#FFA54B" stroke-width="1.4" fill="none"></path></g>')
    if role == "soldier":
        return (f'<path d="M49 72 H71 V94 H49 Z" fill="{d}"></path><path d="M11 124 C13 98 33 87 60 87 C87 87 107 98 109 124 Z" fill="#3D3951"></path>'
                f'<path d="M50 86 H70 L60 97 Z" fill="#3D3951"></path><path d="M48 85 L60 97 L51 104 L41 91 Z" fill="#4A4660"></path>'
                f'<path d="M48 85 L60 97 L51 104 L41 91 Z" fill="#4A4660" transform="translate(120,0) scale(-1,1)"></path>'
                f'<path d="M60 97 V124" fill="none" stroke-width="1.1"></path>'
                f'<g transform="rotate(-24 26 98)"><path d="M18 95 H34 V101 H18 Z" fill="{m}" stroke-width="1.2"></path></g>')
    # commander
    return (f'<path d="M49 72 H71 V94 H49 Z" fill="{d}"></path><path d="M4 124 C10 96 30 84 60 84 C90 84 110 96 116 124 Z" fill="#1F1B2E"></path>'
            f'<path d="M11 124 C13 98 33 87 60 87 C87 87 107 98 109 124 Z" fill="#3D3951"></path><path d="M48 85 L60 107 L72 85 Z" fill="#F3F0F8"></path>'
            f'<path d="M39 90 L50 87 L97 124 L77 124 Z" fill="#F3798B"></path><path d="M49 85 L60 106 L52 123 L35 123 L39 92 Z" fill="#4A4562"></path>'
            f'<path d="M49 85 L60 106 L52 123 L35 123 L39 92 Z" fill="#4A4562" transform="translate(120,0) scale(-1,1)"></path>'
            f'<path d="M47 91 L57 108 L50 121 M73 91 L63 108 L70 121" fill="none" stroke="#FFA54B" stroke-width="1.2"></path>'
            f'<path d="M56 89 H64 L62.5 95 H57.5 Z" fill="#FFA54B"></path><path d="M57.5 95 H62.5 L65 113 L60 119 L55 113 Z" fill="#FFA54B"></path>'
            f'<path d="M48 85 L57.5 90.5 L52 97 Z" fill="#F3F0F8"></path><path d="M72 85 L62.5 90.5 L68 97 Z" fill="#F3F0F8"></path>'
            f'<g transform="rotate(-24 23 98)"><path d="M14 101 v6 M18.5 102 v6 M23 102.5 v6 M27.5 102 v6 M32 101 v6" stroke="#FFA54B" stroke-width="2" fill="none"></path><ellipse cx="23" cy="98" rx="12" ry="5" fill="#FFA54B"></ellipse></g>'
            f'<g transform="rotate(24 97 98)"><path d="M88 101 v6 M92.5 102 v6 M97 102.5 v6 M101.5 102 v6 M106 101 v6" stroke="#FFA54B" stroke-width="2" fill="none"></path><ellipse cx="97" cy="98" rx="12" ry="5" fill="#FFA54B"></ellipse></g>'
            f'<g stroke-width="1.1"><polygon points="78.0,97.0 79.3,100.2 82.8,100.5 80.1,102.7 80.9,106.0 78.0,104.3 75.1,106.0 75.9,102.7 73.2,100.5 76.7,100.2" fill="#FFA54B"></polygon></g>')

def hat(role, m):
    if role == "officer":
        return ('<path d="M25 30 C10 9 44 -3 68 1 C97 5 104 22 94 30 Z" fill="#3D3951"></path>'
                '<path d="M35 14 Q50 4 67 5" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1.8"></path>'
                '<path d="M58 1 q1 -6 5 -3" fill="none"></path>'
                f'<path d="M26 27 Q60 22 94 27 L94 34 Q60 29 26 34 Z" fill="{m}"></path>'
                '<g stroke-width="1.2"><circle cx="76" cy="15" r="7.2" fill="#3D3951" stroke="#FFA54B"></circle>'
                '<polygon points="76.0,10.2 77.3,13.3 80.6,13.5 78.1,15.7 78.8,18.9 76.0,17.2 73.2,18.9 73.9,15.7 71.4,13.5 74.7,13.3" fill="#FFA54B"></polygon></g>')
    if role == "soldier":
        return ('<path d="M22 33 C19 -1 101 -1 98 33 Z" fill="#4A4660"></path>'
                '<path d="M35 15 Q44 5 58 3" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width="2"></path>'
                '<path d="M19 31 Q60 25 101 31 L101 38 Q60 32 19 38 Z" fill="#3D3951"></path>'
                f'<path d="M53 12 L60 18 L67 12" fill="none" stroke="{m}" stroke-width="2.6"></path>'
                '<path d="M30 38 Q29 64 46 80 M90 38 Q91 64 74 80" fill="none" stroke-width="1.4" stroke="#262436"></path>')
    return ('<g transform="translate(0,2.5)"><path d="M26 21 C17 -7 103 -7 94 21 Z" fill="#3D3951"></path>'
            '<path d="M38 8 Q50 0 62 1" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1.8"></path>'
            '<path d="M26 20 H94 V28 H26 Z" fill="#F3798B"></path><path d="M26 24 H94" fill="none" stroke="#FFA54B" stroke-width="1.3"></path>'
            '<path d="M23 28 Q60 37 97 28 Q98 34 91 36.5 Q60 45 29 36.5 Q22 34 23 28 Z" fill="#0D0B19"></path>'
            '<path d="M35 34 Q60 41 85 34" fill="none" stroke="#FFA54B" stroke-width="1.2"></path>'
            '<g stroke-width="1.2"><circle cx="60" cy="11" r="8" fill="#3D3951" stroke="#FFA54B"></circle>'
            '<polygon points="60.0,5.4 61.5,9.0 65.3,9.3 62.4,11.8 63.3,15.5 60.0,13.5 56.7,15.5 57.6,11.8 54.7,9.3 58.5,9.0" fill="#FFA54B"></polygon></g></g>')

BAND = {"officer": "M20 32 Q60 27 100 32 V39 Q60 34 20 39 Z", "soldier": "M20 38 Q60 32 100 38 V45 Q60 39 20 45 Z",
        "commander": "M20 38 Q60 48 100 38 V47 Q60 56 20 47 Z"}

def eye(cx, d, up, flip):
    py = 55 if up else 56
    hx = cx + (1.7 if True else 0)
    return (f'<circle cx="{cx}" cy="55" r="7.5" fill="#F3F0F8"></circle>'
            f'<circle cx="{cx}" cy="{py}" r="4.6" fill="#0D0B19" stroke="none"></circle>'
            f'<circle cx="{cx}" cy="{py+1.6:g}" r="2.4" fill="{d}" opacity=".45" stroke="none"></circle>'
            f'<circle cx="{cx+1.7:g}" cy="{py-1.9:g}" r="1.9" fill="#fff" stroke="none"></circle>'
            f'<circle cx="{cx-1.8:g}" cy="{py+2:g}" r=".9" fill="#fff" opacity=".8" stroke="none"></circle>')

def brows(role, mood, m, deep):
    if role == "commander":
        a, b_, c, e_ = 50.5, 54.5, 47.5, 51.5
    else:
        a, b_, c, e_ = BROW[mood]
    L = (f'<path d="M37 {a:g} L55 {b_:g} L55 44 L37 44 Z" fill="{m}" stroke="none"></path>'
         f'<path d="M37 {a:g} L55 {b_:g}" fill="none" stroke-width="1.6"></path>'
         f'<path d="M36 {c:g} L56 {e_:g}" fill="none" stroke="{deep}" stroke-width="3.2"></path>')
    R = (f'<path d="M83 {a:g} L65 {b_:g} L65 44 L83 44 Z" fill="{m}" stroke="none"></path>'
         f'<path d="M83 {a:g} L65 {b_:g}" fill="none" stroke-width="1.6"></path>'
         f'<path d="M84 {c:g} L64 {e_:g}" fill="none" stroke="{deep}" stroke-width="3.2"></path>')
    return L, R

def avatar(role, who, mood, size=None, uid=None):
    m, d, deep, light, ground = PAL["commander" if role == "commander" else who]
    size = size or {"commander": 150, "officer": 96, "soldier": 48}[role]
    uid = uid or "o" + hashlib.md5(f"{role}{who}{mood}".encode()).hexdigest()[:7]
    fr = FRAME[role]
    up = (mood == "waiting") and role != "commander"
    ring = None if role == "commander" else RING[mood]
    name = "Commander" if role == "commander" else f"{who.capitalize() if who!='hr' else 'HR'}{' ' if who!='gst' else ''}{'GST ' if who=='gst' else ''}{role}".replace("Gst", "GST")
    if who == "gst" and role != "commander": name = f"GST {role}"
    elif role != "commander": name = f"{'HR' if who=='hr' else who.capitalize()} {role}"
    label = name if role == "commander" else f"{name}, {LABEL[mood]}"
    lb, rb = brows(role, mood, m, deep)
    if role == "commander":
        mouth = ('<path d="M39 66 Q37 72 41 77 M81 66 Q83 72 79 77" fill="none" stroke-width="1.2" stroke="#B26E27"></path>'
                 '<path d="M60 79 V81.5" fill="none" stroke-width="1.2" stroke="#B26E27"></path>'
                 '<path d="M51.5 70.5 Q60 68 68.5 70.5" fill="none" stroke-width="2"></path>'
                 '<path d="M51.5 70.5 l-1.6 1.9 M68.5 70.5 l1.6 1.9" fill="none"></path>'
                 '<path d="M56.5 74.5 H63.5" fill="none" stroke-width="1.1"></path>')
        cheeks = ""
    else:
        mp, mw = MOUTH[mood]
        cheeks = ('<ellipse cx="37.5" cy="67" rx="4.5" ry="2.8" fill="#FFFFFF" opacity=".14" stroke="none"></ellipse>'
                  '<ellipse cx="82.5" cy="67" rx="4.5" ry="2.8" fill="#FFFFFF" opacity=".14" stroke="none"></ellipse>')
        mouth = f'<path d="{mp}" fill="none"{mw}></path>'
    ring_svg = (f'<path d="{fr}" transform="translate(60 64) scale(1.075) translate(-60 -64)" fill="none" stroke="{ring}" stroke-width="2.6"></path>'
                if ring else "")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="-4 -10 128 138" role="img" aria-label="{label}" style="flex: none">'
            f'<defs><clipPath id="cp{uid}"><path d="{fr}"></path></clipPath><clipPath id="hc{uid}"><path d="{HEAD}"></path></clipPath>'
            f'<clipPath id="rr{uid}"><rect x="66" y="0" width="60" height="130"></rect></clipPath><clipPath id="lo{uid}"><rect x="-4" y="86" width="128" height="44"></rect></clipPath></defs>'
            f'<path d="{fr}" fill="{ground}"></path><g clip-path="url(#cp{uid})"><circle cx="60" cy="48" r="40" fill="{m}" opacity=".14"></circle></g>'
            f'<path d="{fr}" fill="none" stroke="{m}" stroke-width="2.4" stroke-linejoin="round"></path>{ring_svg}'
            f'<g stroke="#060510" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">'
            f'<g clip-path="url(#cp{uid})">{body(role, m, d)}<ellipse cx="60" cy="88" rx="24" ry="6" fill="#000" opacity=".18" stroke="none"></ellipse></g>'
            f'<path d="M20 47 H29 V66 H20 Q16 56.5 20 47 Z" fill="{d}"></path><path d="M20 47 H29 V66 H20 Q16 56.5 20 47 Z" fill="{d}" transform="translate(120,0) scale(-1,1)"></path>'
            f'<path d="{HEAD}" fill="{m}"></path>'
            f'<g clip-path="url(#hc{uid})"><path d="M10 62 C38 57 50 60 60 66 C70 60 82 57 110 62 V100 H10 Z" fill="{light}" stroke="none"></path>'
            f'<path d="M10 62 C38 57 50 60 60 66 C70 60 82 57 110 62" fill="none" stroke-width="1.1" stroke-opacity=".6"></path>'
            f'<ellipse cx="44" cy="44" rx="20" ry="13" fill="#fff" opacity=".15" stroke="none"></ellipse>'
            f'<path d="M20 30 C24 60 32 76 46 86 L16 86 Z" fill="{deep}" opacity=".12" stroke="none"></path>'
            f'<g clip-path="url(#rr{uid})"><path d="{HEAD}" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-opacity=".22"></path></g></g>'
            f'{eye(46, d, up, False)}{lb}{eye(74, d, up, True)}{rb}'
            f'<g clip-path="url(#hc{uid})"><path d="{BAND[role]}" fill="{deep}" opacity=".2" stroke="none"></path></g>'
            f'{cheeks}{mouth}<path d="{HEAD}" fill="none"></path>{hat(role, m)}</g>'
            f'<g clip-path="url(#lo{uid})"><path d="{fr}" fill="none" stroke="{m}" stroke-width="2.4" stroke-linejoin="round"></path></g></svg>')

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(out, exist_ok=True)
    index = []
    def w(fn, svg, **meta):
        open(os.path.join(out, fn), "w").write(svg); index.append({"file": fn, **meta})
    w("commander.svg", avatar("commander", "commander", "idle"), role="commander")
    for who in ["gst", "shopping", "reports", "hr", "sand", "cyan"]:
        for role in ["officer", "soldier"]:
            for mood in ["idle", "working", "waiting", "blocked", "done"]:
                w(f"{role}-{who}-{mood}.svg", avatar(role, who, mood), role=role, officer=who, state=mood)
    json.dump(index, open(os.path.join(out, "index.json"), "w"), indent=1)
    print(len(index), "avatars")
