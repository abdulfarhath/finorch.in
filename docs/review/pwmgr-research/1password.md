# 1Password source: decision (cloud agent, 8 Dec 2026)
- Choice: Connect server REST API (owner's server URL + Connect token as Bearer). Reason: service-account tokens
  work only through 1Password SDK/CLI (no REST); we cannot add npm dependencies.
- Endpoints: GET /v1/vaults; GET /v1/vaults/{vaultId}/items (summary: category, urls[].href); GET
  /v1/vaults/{vaultId}/items/{itemId} (fields[].purpose USERNAME|PASSWORD, value). Ids: 26 chars [a-z0-9].
- Username/password chosen by `purpose`, never by label (word lists banned). Only category LOGIN counts.
- Bounds: 20 vaults, 1000 items per vault, one item-detail fetch.
- Errors: 401/403 unauthorized; network/timeout/5xx unreachable; bad JSON shape bad_answer (zod).
- CAVEAT: developer.1password.com was NOT reachable from the build session (host blocked), so the shapes above are
  from prior knowledge of the official reference, not re-verified. Sources to recheck:
  https://developer.1password.com/docs/connect/connect-api-reference/ ,
  https://developer.1password.com/docs/service-accounts/ , https://developer.1password.com/docs/connect/
- The /health and /heartbeat endpoints are not used: test() makes one authenticated GET /v1/vaults instead.
