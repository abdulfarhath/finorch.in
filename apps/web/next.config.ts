import type { NextConfig } from "next";
import { voiceEngineInstalled } from "./src/lib/voice/installed.ts";

const nextConfig: NextConfig = {
  // Dev badge sits top-right: bottom-left covered the rail's user button (M4 W3).
  devIndicators: { position: "top-right" },
  // Next dev prints every server-function call with its arguments. Those carry secrets and client values
  // (API key, PAN, chat text), which must never reach a log (R2, R10).
  logging: { serverFunctions: false },
  // U11 (D-170): the mic button needs the optional '@huggingface/transformers' package. "1" only when it is
  // installed in apps/web; the button also needs NEXT_PUBLIC_VOICE=1 (docs/product/VOICE.md).
  env: { NEXT_PUBLIC_VOICE_ENGINE: voiceEngineInstalled(import.meta.dirname) ? "1" : "0" },
};

export default nextConfig;
