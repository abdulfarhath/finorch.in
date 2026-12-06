# 3D and animation

Orchesh can use animated 3D scenes, for example the ThreeUI component library
(`@designcodeio/threeui`, React and Three.js). This page says where.

## Where

| Place | Allowed | Amount |
|---|---|---|
| Work screens: home, clients, runs, files, skills, usage, settings | No | None |
| Login and sign-up | Yes | One slow, quiet field beside the form |
| First-time onboarding | Yes | One welcome moment |
| Marketing landing page | Yes | One hero scene; one small object lower on the page |
| Empty states inside the app | No | Use the text pattern in `patterns.md` |
| 404 and maintenance pages | Yes | One scene |

## Rules

1. One scene per page. Never two at the same time.
2. A scene never sits behind a table, a form field or body text.
3. The page content loads first. The scene loads after it.
4. On a weak device, or with reduced motion, show a still image in place of the scene.
5. Use the system colors: `paper` ground, `ink` and `rule-2` for lines and points, `accent` for one moving highlight. No neon, no rainbow.
6. The subject is abstract and related to the product: tasks routed between agents, data in motion, a document that is filed. No landscapes, characters or mascots.
7. Text over a scene stands on a `paper` panel, or the scene is masked behind the text.

## Suitable ThreeUI components

| Use | Components |
|---|---|
| Landing hero: tasks routed between agents | `ConnectivityGraph`, `GatewayFlow`, `ParticleNetwork`, `InterfaceLines` |
| Login background | `ConstellationField`, `DimensionalField`, `DotMatrixBackground` |
| Data feeling | `DataField`, `LogicCoreField` |

Check the licence of the library and of each component before commercial use. Some scenes
are part of a paid plan.
