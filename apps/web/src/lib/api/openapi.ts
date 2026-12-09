/**
 * #15 (d): the OpenAPI 3.1 document of /api/v1, GENERATED from the zod contract (contract.ts) with zod's own
 * JSON Schema output (draft 2020-12, the dialect OpenAPI 3.1 uses). Nothing is written by hand twice: a schema change
 * in contract.ts changes the document. Served at GET /api/v1/openapi.json; openapi.test.ts checks every route file
 * has its operation here and every $ref resolves.
 */
import { z } from "zod";
import { API_SCOPES, IDEMPOTENCY_HEADER, WEBHOOK_HEADERS, WEBHOOK_TOLERANCE_S } from "./contract";
// The contract's schemas register their ids in zod's global registry when the module loads.
import "./contract";

const COMPONENTS = ["Error", "Skill", "SkillList", "RunStart", "Gate", "Run", "Step", "RunDetail", "File", "FileList", "WebhookEvent"] as const;

/** A path of the document (built, so the page-link test does not read an API path as an app page). */
const p = (rest: string) => `/${rest}`;
const ref = (id: (typeof COMPONENTS)[number]) => ({ $ref: `#/components/schemas/${id}` });
/** Headers on every answer (review LOW10). */
const H = {
  "x-request-id": { description: "This request's id (quote it when you report a problem).", schema: { type: "string" } },
  "x-ratelimit-limit": { description: "Requests allowed per minute for this key.", schema: { type: "integer" } },
  "x-ratelimit-remaining": { description: "Requests left in this minute.", schema: { type: "integer" } },
  "x-ratelimit-reset": { description: "Seconds until the minute resets (not a time stamp).", schema: { type: "integer" } },
};
const json = (id: (typeof COMPONENTS)[number], description: string) => ({ description, headers: H, content: { "application/json": { schema: ref(id) } } });
const err = (description: string) => json("Error", description);

const idParam = (name: string) => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } });
const idemParam = (required: boolean) => ({
  name: "Idempotency-Key", in: "header", required,
  description: `${required ? "Required" : "Optional"}. 8-128 printable characters. The same key with the same request returns the first response (header idempotent-replayed: true); with another request: 422.`,
  schema: { type: "string", minLength: 8, maxLength: 128 },
});
const common = {
  "400": err("A bad request: a bad Idempotency-Key, a missing one on a write, a bad body or value."),
  "500": err("Something went wrong on our side; retry with the same Idempotency-Key."),
  "401": err("No key, an unknown key or a revoked key."),
  "403": err("The key lacks the scope."),
  "429": { ...err("Too many requests for this key (see retry-after)."), headers: { "retry-after": { schema: { type: "integer" } } } },
};

export function openApiDocument() {
  const all = z.toJSONSchema(z.globalRegistry, { uri: (id) => `#/components/schemas/${id}`, io: "output", unrepresentable: "any" }).schemas;
  const inputs = z.toJSONSchema(z.globalRegistry, { uri: (id) => `#/components/schemas/${id}`, io: "input", unrepresentable: "any" }).schemas;
  const schemas: Record<string, unknown> = {};
  for (const id of COMPONENTS) {
    const s = { ...((id === "RunStart" ? inputs[id] : all[id]) as Record<string, unknown>) };
    delete s.$schema;
    delete s.$id;
    schemas[id] = s;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "FINORCH API", version: "1.0.0",
      description: "Drive FINORCH from another app: list skills, start runs with named values, read status and steps, cancel, and fetch run files. "
        + "Values you send are stored encrypted and the AI sees their names only. Pay, a government Submit, OTP, captcha, card / PIN and DSC / EVC are always the owner's: "
        + "such a run reports status needs_owner until the owner acts in the app. A run on a government portal is never done before the owner's own Submit is recorded: "
        + "when FINORCH's part ended without it (prepare mode, or a skill saved without its Submit step) the run stays needs_owner with kind SUBMIT and ended_at set. "
        + "A workflow_id starts a run of a saved workflow (GET, cancel and files work on its id; its skill runs send their own run events). "
        + `Webhooks (skill runs): POST of a WebhookEvent, signed per Standard Webhooks: headers ${WEBHOOK_HEADERS.id}, ${WEBHOOK_HEADERS.timestamp} (unix s) `
        + `and ${WEBHOOK_HEADERS.signature} (space-separated v1,<base64 HMAC-SHA256>; key = base64-decoded bytes after whsec_; signed content "<id>.<timestamp>.<raw body>"); `
        + `refuse a timestamp more than ${WEBHOOK_TOLERANCE_S} s off.`,
    },
    servers: [{ url: "/api/v1" }],
    security: [{ apiKey: [] }],
    paths: {
      [p("skills")]: {
        get: { operationId: "listSkills", summary: "List saved skills", "x-scope": "skills:read", parameters: [idemParam(false)], responses: { ...common, "200": json("SkillList", "The skills.") } },
      },
      [p("runs")]: {
        post: {
          operationId: "startRun", summary: "Start a run of a skill (or a workflow) with named values", "x-scope": "runs:write (workflow_id: workflows:run)",
          parameters: [idemParam(true)],
          requestBody: { required: true, content: { "application/json": { schema: ref("RunStart") } } },
          responses: {
            ...common,
            "201": { ...json("Run", "The run was made (a workflow run: kind workflow, its blocks are the steps)."), headers: { ...H, "idempotent-replayed": { description: "true when this is the stored answer of an earlier request with the same Idempotency-Key.", schema: { type: "string" } } } },
            "400": err("Bad body, a bad value, a value name that is not a start value of the workflow, or no Idempotency-Key."), "404": err("Skill or workflow not found (or not yours)."),
            "409": err("The skill must be learned again, the workflow's saved version did not pass its check, or the request is still running."), "422": err("The Idempotency-Key was used for another request."),
          },
        },
      },
      [p("runs/{id}")]: {
        get: { operationId: "getRun", summary: "Run status and its step log", "x-scope": "runs:read", parameters: [idParam("id"), idemParam(false)], responses: { ...common, "200": json("RunDetail", "The run."), "404": err("Not found (or not yours).") } },
      },
      [p("runs/{id}/cancel")]: {
        post: { operationId: "cancelRun", summary: "Cancel a run", "x-scope": "runs:write", parameters: [idParam("id"), idemParam(true)], responses: { ...common, "200": json("Run", "The run, canceled."), "404": err("Not found."), "409": err("The run has already ended.") } },
      },
      [p("runs/{id}/files")]: {
        get: { operationId: "listRunFiles", summary: "Files of a run (receipts, downloads, masked screenshots)", "x-scope": "files:read", parameters: [idParam("id"), idemParam(false)], responses: { ...common, "200": json("FileList", "The files."), "404": err("Not found.") } },
      },
      [p("runs/{id}/files/{fileId}")]: {
        get: {
          operationId: "downloadRunFile", summary: "Download one file", "x-scope": "files:read", parameters: [idParam("id"), idParam("fileId"), idemParam(false)],
          responses: { ...common, "200": { description: "The bytes.", content: { "application/octet-stream": { schema: { type: "string", contentMediaType: "application/octet-stream" } } } }, "404": err("Not found.") },
        },
      },
    },
    webhooks: {
      runEvent: {
        post: {
          summary: "A run changed status", parameters: [WEBHOOK_HEADERS.id, WEBHOOK_HEADERS.timestamp, WEBHOOK_HEADERS.signature].map((name) => ({ name, in: "header", required: true, schema: { type: "string" } })),
          requestBody: { content: { "application/json": { schema: ref("WebhookEvent") } } }, responses: { "200": { description: "Any 2xx ends the retries." } },
        },
      },
    },
    components: {
      schemas,
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: `A FINORCH API key (fo_...). Scopes: ${API_SCOPES.join(", ")}.` } },
    },
    "x-idempotency-header": IDEMPOTENCY_HEADER,
  };
}
