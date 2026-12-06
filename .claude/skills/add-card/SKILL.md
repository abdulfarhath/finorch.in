---
name: add-card
description: Add or change a card (your_turn, field_review, missing_data, result, error, rule_confirm, agent_suggest, text). Use when building B7.2 or touching a card schema or renderer.
---

# Add a card

| Step | Action |
|---|---|
| 1 | The card must be in `ENUMS.card`. v2 cards are not built. |
| 2 | zod schema in `packages/shared/src/cards/<card>.ts`. The JSON carries ids; the renderer loads facts from the DB (R13). |
| 3 | If the AI can emit it, the schema must equal `prompts/schemas/card.schema.json`. Invalid AI output → `text` card fallback. |
| 4 | Renderer in `apps/web/components/cards/<Card>.tsx` with the Hallmark tokens (`apps/web/src/app/globals.css`, `hallmark.css`; old source: `pre-cleanup-2026-12-06:archive/history/plan-v2.1/09-ui.md` §8). State = icon + word + colour. One primary button. Never render raw HTML from JSON. |
| 5 | Values (PAN etc.) are shown only on the Review screen, from the vault, masked by default. |
