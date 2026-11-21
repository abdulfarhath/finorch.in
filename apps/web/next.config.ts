import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next dev prints every server-function call with its arguments. Those carry secrets and client values
  // (API key, PAN, chat text), which must never reach a log (R2, R10).
  logging: { serverFunctions: false },
};

export default nextConfig;
