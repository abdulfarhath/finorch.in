import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev badge sits top-right: bottom-left covered the rail's user button (M4 W3).
  devIndicators: { position: "top-right" },
  // Next dev prints every server-function call with its arguments. Those carry secrets and client values
  // (API key, PAN, chat text), which must never reach a log (R2, R10).
  logging: { serverFunctions: false },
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
