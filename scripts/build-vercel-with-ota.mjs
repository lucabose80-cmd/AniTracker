import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const nodeCmd = process.execPath;
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

function cleanupPartialOta() {
  for (const file of ["public/ota-bundle.zip", "public/ota-manifest.json"]) {
    const full = path.join(ROOT, file);
    if (fs.existsSync(full)) {
      fs.rmSync(full, { force: true });
    }
  }
}

try {
  console.log("[Vercel+OTA] Step 1/2: Building Capacitor OTA bundle...");
  const capRes = spawnSync(
    nodeCmd,
    [path.join(ROOT, "scripts/build-capacitor.mjs")],
    { cwd: ROOT, stdio: "inherit" }
  );
  if (capRes.status !== 0) {
    throw new Error(`build-capacitor.mjs exited with code ${capRes.status}`);
  }

  const otaRes = spawnSync(
    nodeCmd,
    [path.join(ROOT, "scripts/build-ota.mjs")],
    { cwd: ROOT, stdio: "inherit" }
  );
  if (otaRes.status !== 0) {
    throw new Error(`build-ota.mjs exited with code ${otaRes.status}`);
  }
} catch (err) {
  console.warn(
    "[Vercel+OTA] Warning: OTA bundle build failed; continuing with normal Web build:",
    err instanceof Error ? err.message : err
  );
  cleanupPartialOta();
}

console.log("[Vercel+OTA] Step 2/2: Building Next.js Web app...");
const webRes = spawnSync(npxCmd, ["next", "build", "--webpack"], {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    CAPACITOR_BUILD: "false",
    NEXT_PUBLIC_CAPACITOR_BUILD: "false",
  },
});

process.exit(webRes.status ?? 1);
