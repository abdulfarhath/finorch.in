/**
 * Sample data for the templates gallery (FX8.5, Templates.html). Everything here is OBVIOUSLY FAKE: ids start with
 * "sample-", names say "sample", sites are *.example, masked values are bullets. Never real personal data (B7).
 * Each sample is a full stored card `{t, v, data}` (plan schema + enricher facts) and is checked by `parseTemplate`
 * before it renders; a sample that stops matching its schema shows the text fallback, never raw JSON.
 */
import type { Template } from "@orchesh/shared";

const AT = "2026-01-01T10:00:00+05:30";
const LATER = "2026-01-01T10:05:00+05:30";
const OFFICER = { name: "sample officer", palette: "gst" } as const;
const SOLDIER = { name: "Sample task", version: 1, signed: true, status: "ready", lastRunAt: AT, avgTokens: 1100 } as const;

export const SAMPLES: Record<Template, { t: Template; v: number; data: unknown }> = {
  agent_suggest: {
    t: "agent_suggest", v: 1,
    data: {
      agentId: "sample-officer-1", subagentId: "sample-soldier-1", context: { label: "Sample Co (fake)" },
      taskText: "Do the sample task for Sample Co", confidence: 0.92,
      facts: { agent: OFFICER, subagent: SOLDIER },
    },
  },
  agent_create: {
    t: "agent_create", v: 1,
    data: {
      suggestedName: "sample travel", description: "A made-up officer for made-up travel bookings.",
      taskText: "Book a sample ticket on travel.example",
      facts: { agentCount: 4, closest: { name: "sample shopping", score: 0.31 } },
    },
  },
  subagent_pick: {
    t: "subagent_pick", v: 1,
    data: {
      taskText: "Sample export for October (fake)",
      options: [
        { subagentId: "sample-soldier-1", why: "same sample portal" },
        { subagentId: "sample-soldier-2", why: "same sample words" },
      ],
      allowTeachNew: true,
      facts: {
        subagents: {
          "sample-soldier-1": { ...SOLDIER, name: "Sample export", agent: { name: "sample reports", palette: "reports" } },
          "sample-soldier-2": { ...SOLDIER, name: "Sample summary", version: 2, agent: { name: "sample reports", palette: "reports" } },
        },
      },
    },
  },
  teach: {
    t: "teach", v: 1,
    data: {
      taskText: "Renew the sample permit for Sample Co (fake)", agentId: "sample-officer-1", startUrl: "https://portal.example/",
      facts: {
        agent: OFFICER, siteRule: { domain: "portal.example", action: "submit", verdict: "human" },
        replayTokens: { min: 0, max: 2000 }, uploadTypes: ["pdf", "png"],
      },
    },
  },
  run_progress: {
    t: "run_progress", v: 1,
    data: {
      runId: "sample-run-1",
      facts: {
        runLabel: "run 0001", title: "sample officer / Sample task", who: "gst", mode: "replay", status: "running",
        steps: [
          { no: 1, title: "Open portal.example", method: "replay", status: "done", tokens: 0 },
          { no: 2, title: "Sign in", method: "human", status: "done", tokens: 0 },
          { no: 3, title: "Fill sample name", method: "ai", status: "running", tokens: 640, note: "label changed" },
          { no: 4, title: "Submit", method: null, status: "todo", tokens: null },
        ],
        totalSteps: 4, tokens: 640, elapsedSec: 95,
      },
    },
  },
  your_turn: {
    t: "your_turn", v: 1,
    data: {
      runId: "sample-run-1", stepNo: 2, kind: "OTP",
      instructions: ["Open the portal.example tab", "Enter the OTP the sample site sent you", "Come back and continue"],
      facts: { runLabel: "run 0001", title: "sample officer / Sample task", who: "gst", openedAt: AT, deadlineAt: null },
    },
  },
  field_review: {
    t: "field_review", v: 1,
    data: {
      runId: "sample-run-1", section: "sample details",
      fields: [{ key: "session.sample_name", label: "Sample name" }, { key: "session.sample_id", label: "Sample id" }],
      facts: {
        runLabel: "run 0001",
        values: {
          "session.sample_name": { valueMasked: "••••• (sample)", source: "you", check: { ok: true, word: "ok" } },
          "session.sample_id": { valueMasked: "•••• 0000", source: "upload", sourceNote: "sample file", check: { ok: true, word: "format ok" } },
        },
      },
    },
  },
  rule_confirm: {
    t: "rule_confirm", v: 1,
    data: {
      domain: "shop.example", action: "fill_form", proposal: "allow",
      reason: "The sample terms allow automated form filling (made up).",
      sources: [{ title: "Sample terms of use", url: "https://shop.example/terms" }],
      facts: { existingRules: [{ action: "submit", verdict: "human" }], lastCheckedAt: AT },
    },
  },
  save_subagent: {
    t: "save_subagent", v: 1,
    data: {
      draftSkillId: "sample-draft-1", name: "Sample renewal", description: "Renews a made-up permit on portal.example.",
      placement: [{ agentId: "sample-officer-1", score: 0.92 }, { newAgentName: "sample permits", score: 0.4 }],
      facts: {
        runLabel: "run 0002", agents: { "sample-officer-1": OFFICER }, nextPalette: "sand",
        steps: [
          { no: 1, title: "Open portal.example", by: "ai" },
          { no: 2, title: "Sign in", by: "gate" },
          { no: 3, title: "Choose sample year", by: "ai" },
          { no: 4, title: "Pick sample option", by: "you" },
          { no: 5, title: "Submit", by: "gate" },
        ],
        replayTokens: { min: 0, max: 2000 },
      },
    },
  },
  result: {
    t: "result", v: 1,
    data: {
      runId: "sample-run-1", summary: "The sample task is done. The sample site gave a reference.", refLabel: "reference",
      facts: {
        runLabel: "run 0001", title: "sample officer / Sample task", who: "gst", status: "done", durationSec: 312,
        refValue: "SAMPLE-0000", stepsByMethod: { replay: 9, human: 2, ai: 1 }, tokens: 640,
        evidence: [{ id: "sample-evidence-1", kind: "receipt", label: "sample receipt", sizeBytes: 84000 }],
      },
    },
  },
  error: {
    t: "error", v: 1,
    data: {
      code: "PAGE_CHANGED", message: "Step 3 failed: the sample page has no \"Sample name\" field now.", runId: "sample-run-1", canRetry: true,
      facts: { runLabel: "run 0001", stepNo: 3, stepTitle: "Fill sample name", at: LATER, retryCount: 1, stopped: false },
    },
  },
  missing_data: {
    t: "missing_data", v: 1,
    data: {
      runId: "sample-run-1",
      items: [
        { key: "session.sample_city", label: "Sample city", type: "choice", choices: ["Sample City A", "Sample City B"] },
        { key: "session.sample_email", label: "Sample email", type: "email" },
      ],
      facts: { runLabel: "run 0001" },
    },
  },
  table: {
    t: "table", v: 1,
    data: {
      title: "Sample runs (fake)",
      columns: [
        { key: "run", label: "run", kind: "text" },
        { key: "state", label: "state", kind: "status" },
        { key: "tokens", label: "tokens", kind: "number" },
      ],
      rows: [
        { run: "run 0001", state: "done", tokens: 640 },
        { run: "run 0002", state: "failed", tokens: 120 },
      ],
      facts: { total: 2 },
    },
  },
  chart: {
    t: "chart", v: 1,
    data: {
      title: "Sample tokens by day", kind: "bar", query: "tokens_by_day", range: "7d",
      facts: {
        unit: "tok", series: ["tokens"],
        points: [
          { label: "mon", values: [1200] }, { label: "tue", values: [800] }, { label: "wed", values: [300] },
          { label: "thu", values: [0] }, { label: "fri", values: [1500] },
        ],
      },
    },
  },
  compare: {
    t: "compare", v: 1,
    data: {
      title: "Two sample options",
      options: [
        { name: "Sample plan A", points: ["made-up point one", "made-up point two"] },
        { name: "Sample plan B", points: ["made-up point three"] },
      ],
      recommendation: "Sample plan A (fake)",
      facts: {},
    },
  },
  file_card: {
    t: "file_card", v: 1,
    data: {
      fileId: "sample-file-1", note: "A made-up file.",
      facts: {
        name: "sample-file.pdf", type: "application/pdf", sizeBytes: 320000, source: "upload", fromLabel: null,
        uploadedAt: AT, deleteAfter: null, masked: false,
      },
    },
  },
  text: {
    t: "text", v: 1,
    data: { markdown: "This is the **text** fallback, used only when no other template fits. Sample text." },
  },
};
