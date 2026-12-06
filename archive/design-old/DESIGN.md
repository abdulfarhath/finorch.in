# design/ — everything the builder needs to see

The builder's account cannot open the owner's claude.ai design artifacts. This folder holds
full copies.

| Path | What | Origin |
|---|---|---|
| `css/hallmark.css` | Approved stylesheet (tokens + components) | Owner's "Home · Hallmark (Lumen)" screen |
| `css/screens.css` | Additions for tables, tabs, side panel, sign in | Made for these screens on the same tokens |
| `avatars/avatar.py` | Generator for every avatar (commander, officers, soldiers × 5 states × 6 colours) | Rebuilt exactly from the owner's 10 approved avatars |
| `avatars/svg/*.svg` | 61 ready SVGs + `index.json` | Output of `avatar.py` |
| `avatars/avatar-sheet.png` | All avatars on one image | — |
| `screens/*.html` | 24 screens, open in a browser (needs internet for Google Fonts) | Fixed plan v3 |
| `screens/png/*.png` | Same screens as images | — |
| `lumen-design-system/` | The later Lumen design system (tokens, README, components) | Owner's design system artifact |

## Conflicts

| Topic | Hallmark (use this) | Lumen design system |
|---|---|---|
| Avatars | Yes: commander, officers, soldiers | "No mascots or avatars" → **ignore** |
| Rank words | commander / officer / soldier | "No rank words" → **ignore** |
| Buttons | Pill radius | 10 px radius → use **pill** |
| Colours, fonts, spacing | Same palette (night), Instrument Serif + Geist + Geist Mono | Same → fine |
| Status in words, one brass button per view, hairlines | Yes | Yes |

## Avatar states

```
 frame = rank        commander: shield   officer: hexagon   soldier: circle
 colour = officer    gst teal · shopping blue · reports violet · hr pink · sand · cyan
 outer ring = state  none idle · green working · brass waiting · rose blocked · green done
 face = state        brows + mouth change per state
```
