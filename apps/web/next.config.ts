import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

/**
 * U11 (D-170, D-rev17): is the optional '@huggingface/transformers' package installed in apps/web? Next runs this
 * file from apps/web (pnpm --filter, the dev server) or from the repo root, so both are checked. No import of app
 * source and no import.meta: Next's config loader may not give them.
 */
function voiceEngineInstalled(cwd = process.cwd()): boolean {
  const nested = join(cwd, "apps", "web");
  const web = existsSync(join(nested, "next.config.ts")) ? nested : cwd;
  return existsSync(join(web, "node_modules", "@huggingface", "transformers", "package.json"));
}

const nextConfig: NextConfig = {
  // Dev badge sits top-right: bottom-left covered the rail's user button (M4 W3).
  devIndicators: { position: "top-right" },
  // Next dev prints every server-function call with its arguments. Those carry secrets and client values
  // (API key, PAN, chat text), which must never reach a log (R2, R10).
  logging: { serverFunctions: false },
  // U11: "1" only when the speech package is installed; the mic button also needs NEXT_PUBLIC_VOICE=1
  // (docs/product/VOICE.md). No app-wide Content-Security-Policy exists; if one is added, see VOICE.md.
  env: { NEXT_PUBLIC_VOICE_ENGINE: voiceEngineInstalled() ? "1" : "0" },
  // U6 + U9 audit (D-166): the library and the /skills list are now the Agents chart. Old links land there.
  // Exact paths only: the skill pages /skills/<id> stay. Not permanent, so browsers do not cache it for good.
  async redirects() {
    return [
      { source: "/library", destination: "/agents", permanent: false },
      { source: "/skills", destination: "/agents", permanent: false },
    ];
  },
};

export default nextConfig;
