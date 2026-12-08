import { fileURLToPath } from "node:url";

import { runElectionRealCli } from "./cli.js";

// Entry point for `npm run election-real -- <command>`. Compiled to
// apps/api/dist/election/real/main.js, so the repository root is five levels up.
const workspaceRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

try {
  process.exitCode = await runElectionRealCli(process.argv.slice(2), {
    io: {
      write: (line) => {
        console.log(line);
      },
    },
    workspaceRoot,
  });
} catch {
  // Never print the error: it could carry file paths or data.
  console.error("code=ELECTION_REAL_CLI_FAILED");
  process.exitCode = 1;
}
