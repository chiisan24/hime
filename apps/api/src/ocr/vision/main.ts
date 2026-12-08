import { fileURLToPath } from "node:url";

import { runOcrVisionCli } from "./visionCli.js";

// Entry point of `npm run ocr-vision -- <command>`. Compiled to apps/api/dist/ocr/vision/main.js, so the root of the
// repository is five levels up. Without an approval it prints the plan (what would be sent and what it would cost) and sends nothing.
const workspaceRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

try {
  process.exitCode = await runOcrVisionCli({
    argv: process.argv.slice(2),
    environment: process.env,
    workspaceRoot,
    write: (line) => {
      console.log(line);
    },
  });
} catch {
  // Never print the error: it could carry a picture, a text or request details.
  console.error("code=OCR_VISION_CLI_FAILED");
  process.exitCode = 1;
}
