import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev badge sits top-right: bottom-left covered the rail's user button (M4 W3).
  devIndicators: { position: "top-right" },
  // Next dev prints every server-function call with its arguments. Those carry secrets and client values
  // (API key, PAN, chat text), which must never reach a log (R2, R10).
  logging: { serverFunctions: false },
};

export default nextConfig;
