/** U11 (D-170): model choice, download progress, the feature check and the slow-device check. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MODELS, ProgressTracker, SLOW_DAYS, pickModel, slowDevice, slowFlagActive, voiceEnabled } from "./engine";

test("default: multilingual whisper-base; WebGPU when the browser has it", () => {
  assert.deepEqual(pickModel({ webgpu: true, cores: 8, memoryGb: 8 }), { model: MODELS.base, device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" } });
  assert.deepEqual(pickModel({ webgpu: false, cores: 8, memoryGb: 8 }), { model: MODELS.base, device: "wasm", dtype: "q8" });
  assert.equal(pickModel({ webgpu: false }).model, MODELS.base, "unknown cores and memory (Brave hides them): base");
  assert.equal(MODELS.base, "onnx-community/whisper-base");
  assert.equal(MODELS.tiny, "onnx-community/whisper-tiny");
});

test("slow device: whisper-tiny", () => {
  assert.equal(pickModel({ webgpu: false, cores: 2, memoryGb: 8 }).model, MODELS.tiny);
  assert.equal(pickModel({ webgpu: false, cores: 8, memoryGb: 2 }).model, MODELS.tiny);
  assert.equal(pickModel({ webgpu: true, cores: 8, memoryGb: 8, wasSlow: true }).model, MODELS.tiny, "was too slow before");
  assert.equal(pickModel({ webgpu: true, cores: 2, memoryGb: 2 }).model, MODELS.base, "a GPU is fast enough");
});

test("slowDevice: slower than real time on most of 3+ runs", () => {
  assert.equal(slowDevice([{ audioS: 2, tookS: 3 }, { audioS: 4, tookS: 5 }]), false, "fewer than 3 runs: no verdict");
  assert.equal(slowDevice([{ audioS: 2, tookS: 3 }, { audioS: 4, tookS: 5 }, { audioS: 6, tookS: 7 }]), true);
  assert.equal(slowDevice([{ audioS: 2, tookS: 0.5 }, { audioS: 4, tookS: 5 }, { audioS: 6, tookS: 1 }]), false);
});

test("progress: bytes of all files together, 0-100, never back", () => {
  const p = new ProgressTracker();
  assert.equal(p.update({ status: "initiate", file: "a.onnx" }), null);
  assert.equal(p.update({ status: "progress", file: "a.onnx", loaded: 50, total: 100 }), 50);
  assert.equal(p.update({ status: "progress", file: "b.onnx", loaded: 0, total: 300 }), 50, "a new file does not move it back");
  assert.equal(p.update({ status: "progress", file: "b.onnx", loaded: 300, total: 300 }), 88);
  assert.equal(p.update({ status: "done", file: "a.onnx" }), 100);
  assert.equal(p.update({ status: "ready" }), 100);
  assert.equal(p.update({ status: "progress", file: "c", loaded: Number.NaN, total: 0 }), 100);
});

test("feature check: on only with NEXT_PUBLIC_VOICE=1 AND the package installed", () => {
  assert.equal(voiceEnabled({}), false);
  assert.equal(voiceEnabled({ NEXT_PUBLIC_VOICE: "1" }), false, "flag on, package missing");
  assert.equal(voiceEnabled({ NEXT_PUBLIC_VOICE_ENGINE: "1" }), false, "package there, flag off");
  assert.equal(voiceEnabled({ NEXT_PUBLIC_VOICE: "0", NEXT_PUBLIC_VOICE_ENGINE: "1" }), false);
  assert.equal(voiceEnabled({ NEXT_PUBLIC_VOICE: "1", NEXT_PUBLIC_VOICE_ENGINE: "1" }), true);
});

test("D-rev17: the 'too slow' note ends after 7 days (base is tried again)", () => {
  const day = 24 * 3600 * 1000;
  const now = Date.UTC(2026, 11, 6);
  assert.equal(SLOW_DAYS, 7);
  assert.equal(slowFlagActive(null, now), false);
  assert.equal(slowFlagActive(String(now - day), now), true);
  assert.equal(slowFlagActive(String(now - 7 * day + 1), now), true);
  assert.equal(slowFlagActive(String(now - 7 * day), now), false);
  assert.equal(slowFlagActive("1", now), false, "the old flag without a time is ignored");
  assert.equal(slowFlagActive("junk", now), false);
  assert.equal(slowFlagActive(String(now + day), now), false, "a time in the future is ignored");
});
