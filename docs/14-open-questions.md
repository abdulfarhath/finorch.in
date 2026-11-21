# 14 — Open questions (with the default the builder must use)

The builder never asks these. It uses the default. The owner can change them after the build.

| ID | Question | Default used in the build | Owner |
|---|---|---|---|
| Q-101 | Home: Orchestrator chat or Queue? | Orchestrator chat; Queue is a page (A-05) | Decide after trying both |
| Q-102 | Which monthly task is next? | None built; REG-01 only (A-06) | Pick; teach by demo |
| Q-103 | Can firms install a browser extension? | Assume yes; unpacked build (A-10) | Ask 3 firms |
| Q-104 | First customer: one firm or SaaS? | Multi-user, one role, `org_id` column unused | Decide |
| Q-105 | BYOK only, or a firm-level key? | BYOK per user | Decide |
| Q-106 | CERT-In point of contact? | Not set | Name a person |
| Q-107 | Legal opinion on GST automation | Flag off; Prepare + check (A-01) | Send Pack A |
| Q-108 | Does a GSP offer a REG-01 API? | No API tier in v1 | Ask 3 GSPs |
| Q-109 | Retention periods | Defaults in code config: 2 years logs/usage, 8 years evidence/audit — marked CHECK | Confirm with CA/lawyer |
| Q-110 | Claude model ids, cache pricing/TTL | Env `MODEL_SMALL`, `MODEL_LARGE` (A-08) | Set to current ids |
| Q-111 | MV3 side panel + worker limits | Server-side state; reconnect on wake | Test on Chrome + Edge |
| Q-112 | DSC / emSigner with the extension | Extension does nothing on gate pages | Test on a real PC |
| Q-113 | Avatar set | Coloured tile + icon (A-07) | Design |
