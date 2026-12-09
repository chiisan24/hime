import { fileURLToPath } from "node:url";

import { createApp } from "../../app.js";
import { resolveLocalServerConfig } from "../../server/localServerConfig.js";
import { registerElectionAdminRoutes } from "./adminRoutes.js";
import { createElectionAdminService } from "./adminService.js";

// Entry point for `npm run election-admin`: the local API with the election admin routes.
// Compiled to apps/api/dist/election/admin/main.js, so the repository root is five levels up.
// It listens on 127.0.0.1:8787 only (resolveLocalServerConfig rejects every other host and port).
const workspaceRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

try {
  const { host, port } = resolveLocalServerConfig(process.env);
  const service = createElectionAdminService({ workspaceRoot });
  const server = createApp({ registerRoutes: (app) => registerElectionAdminRoutes(app, service) }).listen(
    port,
    host,
    () => {
      console.log(`Election admin API (local only) listening on http://${host}:${port}`);
      console.log("Open http://127.0.0.1:5173/analyst/election-admin in the analyst mode (npm run dev:analyst).");
    },
  );
  server.on("error", () => {
    console.error(`code=ELECTION_ADMIN_LISTEN_FAILED (is another process using ${host}:${port}?)`);
    process.exitCode = 1;
  });
} catch {
  // Never print the error: it could carry file paths or data.
  console.error("code=ELECTION_ADMIN_START_FAILED");
  process.exitCode = 1;
}
