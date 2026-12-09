# @finorch/sdk

A small TypeScript client for the FINORCH public API (v1). No dependencies. It is TypeScript source for this workspace (no build step yet): import it from a TypeScript runner or bundler in the monorepo. It uses the global `fetch` and `node:crypto`.

Install: it is a workspace package. Add `"@finorch/sdk": "workspace:*"` to your package.json, then `pnpm install`.

Make a key in the app (Settings, API keys). It is shown once. Keep it in an env var, not in code.

## Start

```ts
import { FinorchClient } from "@finorch/sdk";

const finorch = new FinorchClient({
  apiKey: process.env.FINORCH_API_KEY!, // fo_xxxxxxxx_...
  baseUrl: "https://app.example.com",
});

const skills = await finorch.listSkills();
```

## Start a run

Values go in by name. The AI sees the names only, never the values. The idempotency key makes a retry safe:
the same key and body gives back the first run.

```ts
const run = await finorch.startRun(
  { skillId: skills[0].id, values: { "session.pan": "ABCDE1234F" } },
  { idempotencyKey: "invoice-2026-12-001" },
);
```

If you give no key, the client makes one per call and reuses it on its own retries.

## Wait, and handle needs_owner

```ts
const { run: now, steps } = await finorch.waitForRun(run.id, { intervalMs: 3000 });

if (now.status === "needs_owner") {
  // The owner must act in the FINORCH app. Pay, government submit, OTP, captcha,
  // card or PIN, DSC and EVC are always the owner's. The API cannot do them.
  console.log("Waiting for the owner:", now.needs_owner?.kind);
} else if (now.status === "done") {
  console.log(`Done in ${steps.length} steps`);
}
```

`waitForRun` stops on done, failed, canceled and needs_owner. Pass `until` to change that.
After the owner acts, call `waitForRun` again.

## Files

```ts
for (const f of await finorch.listRunFiles(run.id)) {
  const { bytes, fileName } = await finorch.downloadRunFile(run.id, f.id);
  await fs.promises.writeFile(fileName ?? f.name, bytes);
}
```

## Cancel

```ts
await finorch.cancelRun(run.id);
```

## Errors and retries

Errors are `FinorchApiError` (`status`, `code`, `message`, `requestId`) or `FinorchNetworkError` (no answer, or timeout).
The client retries network errors, 429, 500, 502, 503 and 504, up to `maxRetries` (3), with growing waits
(500 ms up to 8 s, random). It follows `retry-after` on 429 and 503. It never retries other 4xx.

## Webhooks

Check the RAW body. If you parse the JSON first and stringify it again, the check fails.
The secret is the `whsec_...` string of your webhook. Dedupe on `event.id`: a retry sends the same id.

```ts
import express from "express";
import { verifyWebhook, WebhookVerificationError } from "@finorch/sdk";

const app = express();
app.post("/finorch", express.raw({ type: "application/json" }), (req, res) => {
  try {
    const event = verifyWebhook({
      payload: req.body, // Buffer: the raw bytes
      headers: req.headers as Record<string, string>, // webhook-id, webhook-timestamp, webhook-signature
      secret: process.env.FINORCH_WEBHOOK_SECRET!,
    });
    if (event.type === "run.needs_owner") console.log("Owner needed:", event.data.run.needs_owner?.kind);
    res.sendStatus(200);
  } catch (e) {
    if (e instanceof WebhookVerificationError) return res.sendStatus(400);
    throw e;
  }
});
```

Next.js route handler:

```ts
export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const event = verifyWebhook({ payload: raw, headers: req.headers, secret: process.env.FINORCH_WEBHOOK_SECRET! });
    // handle event
    return new Response("ok");
  } catch {
    return new Response("bad signature", { status: 400 });
  }
}
```

Signatures follow the [Standard Webhooks](https://www.standardwebhooks.com) spec, so their libraries in other languages also
verify FINORCH deliveries. Headers: `webhook-id` (the event id), `webhook-timestamp` (unix seconds) and `webhook-signature`
(space-separated `v1,<base64 HMAC-SHA256>`), signed over `<id>.<timestamp>.<raw body>`. The secret is `whsec_` plus base64;
the HMAC key is the decoded bytes. The check allows 5 minutes of clock drift (`toleranceSeconds`). Failed deliveries are
retried up to 8 times in about 27.6 hours (5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 10 h).
