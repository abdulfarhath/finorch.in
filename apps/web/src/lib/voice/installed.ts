/**
 * U11 (D-170): is the optional speech package installed? Read by next.config.ts at build and dev start, which then
 * sets NEXT_PUBLIC_VOICE_ENGINE. Server/config only (node:fs).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export const VOICE_PACKAGE = "@huggingface/transformers";

/** `webDir` = apps/web. pnpm links a direct dependency at apps/web/node_modules/<name>. */
export function voiceEngineInstalled(webDir: string): boolean {
  return existsSync(join(webDir, "node_modules", ...VOICE_PACKAGE.split("/"), "package.json"));
}
