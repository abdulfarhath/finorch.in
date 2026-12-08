# Bitwarden login source: decision (cloud agent, 8 Dec 2026)
Choice: (A) Vault Management API served by the official CLI (`bw serve`), after `bw login --apikey` (personal API key) and unlock.
Why: it returns real Login items (type 1; login.uris[].uri, username, password), filters by `?url=`, and needs no custom crypto.
`GET /status` shows lock state (data.template.status = "unlocked"). `GET /list/object/items?url=...` lists matching items.
Rejected (B) Secrets Manager machine account: it stores generic key/value secrets, not login items with URLs, and its
values are EncStrings that need client-side decryption (no SDK allowed offline).
Config: baseUrl (plain jsonb, https, or http only on loopback). Secret: optional bearer for a reverse proxy; `bw serve` itself
has no auth, so the owner keeps it on loopback or behind a proxy. Master password is never given to FINORCH.
Sources: bitwarden.com/help/vault-management-api, bitwarden.com/help/cli, bitwarden.com/help/personal-api-key.
CAVEAT: bitwarden.com was not reachable from this session (network allow-list), so response shapes are from prior knowledge of
the docs and were NOT re-verified live. The parser is zod-strict on the fields it needs; re-check against the docs when allowed.
