/**
 * #15: the /api/v1 handlers in one place (the route files only re-export them), so the bench and the OpenAPI test
 * import the same objects the app serves.
 */
import { createHash } from "node:crypto";
import { blobStoreFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "../audit";
import { zApiRunStart, type ApiRunStart } from "./contract";
import { ApiError, apiRoute } from "./handler";
import { apiLauncher } from "./launch";
import { apiRun, cancelApiRun, listRunFiles, listSkills, runDetailView, runFile, startApiRun } from "./runs";

const zId = z.uuid();
const id = (params: Record<string, string>, k: string) => {
  const p = zId.safeParse(params[k]);
  if (!p.success) throw new ApiError("not_found", k === "fileId" ? "File not found." : "Run not found.");
  return p.data;
};

export const listSkillsRoute = apiRoute({ route: "GET /skills", scope: "skills:read", handler: async ({ tx }) => ({ status: 200, body: await listSkills(tx) }) });

export const startRunRoute = apiRoute<ApiRunStart>({
  route: "POST /runs",
  write: true,
  parse: (raw) => {
    const p = zApiRunStart.safeParse(raw);
    if (!p.success) throw new ApiError("bad_request", p.error.issues[0]?.message ?? "Bad run.");
    return p.data;
  },
  scope: (b) => (b.workflow_id ? "workflows:run" : "runs:write"),
  handler: async ({ tx, caller, body, after }) => {
    const { run, start, where } = await startApiRun(tx, { userId: caller.userId, keyId: caller.keyId, keyPrefix: caller.prefix, body });
    // A workflow run's skill blocks start their own runs (lib/workflows/executors.ts): nothing to launch here.
    if (start) after(async () => { await apiLauncher()(caller.userId, start, { where: where ?? "local" }); });
    return { status: 201, body: run };
  },
});

export const getRunRoute = apiRoute({ route: "GET /runs/:id", scope: "runs:read", handler: async ({ tx, params }) => ({ status: 200, body: await runDetailView(tx, id(params, "id")) }) });

export const cancelRunRoute = apiRoute({
  route: "POST /runs/:id/cancel",
  write: true,
  scope: "runs:write",
  handler: async ({ tx, caller, params, after }) => ({ status: 200, body: await cancelApiRun(tx, { userId: caller.userId, keyPrefix: caller.prefix, runId: id(params, "id") }, after) }),
});

export const listFilesRoute = apiRoute({ route: "GET /runs/:id/files", scope: "files:read", handler: async ({ tx, params }) => ({ status: 200, body: await listRunFiles(tx, id(params, "id")) }) });

const MAX_BYTES = 25 * 1024 * 1024;
const sniff = (b: Buffer) =>
  b.subarray(0, 4).toString("latin1") === "%PDF" ? "application/pdf"
    : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png"
      : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : "application/octet-stream";

export const downloadFileRoute = apiRoute({
  route: "GET /runs/:id/files/:fileId",
  scope: "files:read",
  handler: async ({ tx, caller, params }) => {
    const runId = id(params, "id");
    await apiRun(tx, runId);
    const f = await runFile(tx, runId, id(params, "fileId"));
    await auditAs(tx, { userId: caller.userId, actor: "api" }, "file.open_requested", f.id, `api key ${caller.prefix}`);
    return {
      // Review M1: the bytes are read after the transaction commits.
      deferred: async () => {
        const bytes = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
        if (!bytes || bytes.length > MAX_BYTES) throw new ApiError("not_found", "File not found.");
        if (createHash("sha256").update(bytes).digest("hex") !== f.sha256) throw new ApiError("internal", "The file failed its integrity check.");
        const name = f.name.replace(/[^\x20-\x7e]|["\\]/g, "_").slice(0, 120);
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            "content-type": sniff(bytes), "content-length": String(bytes.length), "x-content-type-options": "nosniff",
            "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(f.name.slice(0, 120))}`,
          },
        });
      },
    };
  },
});
