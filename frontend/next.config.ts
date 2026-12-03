import type { NextConfig } from "next";
import { assertNoPilotInProductionBuild } from "./src/lib/pilotSignInGate";

// HR docs pilot sign-in is local-only: refuse to build or start for production with its flag set.
assertNoPilotInProductionBuild(process.env);

/**
 * The browser only calls this app's own /api/* routes. Those run on the server and call the
 * shared ORCA API with this app's key and the signed-in admin's user token (see src/lib/orcaApi.ts).
 */
const nextConfig: NextConfig = {
  poweredByHeader: false,
};

export default nextConfig;
