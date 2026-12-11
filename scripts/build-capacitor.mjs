import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const BACKUP_DIR = path.join(ROOT, ".cap-build-backup");
const OUT_DIR = path.join(ROOT, "out");
const NEXT_DIR = path.join(ROOT, ".next");

const MOVE_TARGETS = [
  {
    src: path.join(ROOT, "src/app/api"),
    bak: path.join(BACKUP_DIR, "api"),
  },
  {
    src: path.join(ROOT, "src/app/work/[id]"),
    bak: path.join(BACKUP_DIR, "work_id"),
  },
  {
    src: path.join(ROOT, "src/app/profile/[id]"),
    bak: path.join(BACKUP_DIR, "profile_id"),
  },
];

function rmIfExists(targetPath) {
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

function restoreBackedUpRoutes() {
  for (const item of MOVE_TARGETS) {
    if (fs.existsSync(item.bak)) {
      if (fs.existsSync(item.src)) {
        fs.rmSync(item.src, { recursive: true, force: true });
      }
      fs.mkdirSync(path.dirname(item.src), { recursive: true });
      fs.renameSync(item.bak, item.src);
    }
  }
  rmIfExists(BACKUP_DIR);
}

function cleanupAndExit(signal) {
  try {
    restoreBackedUpRoutes();
  } catch (err) {
    console.error("Failed restoring routes after signal:", err);
  }
  process.exit(signal === "SIGINT" ? 130 : 143);
}

process.on("SIGINT", () => cleanupAndExit("SIGINT"));
process.on("SIGTERM", () => cleanupAndExit("SIGTERM"));

// Recover from any interrupted previous run first
restoreBackedUpRoutes();

try {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  for (const item of MOVE_TARGETS) {
    if (fs.existsSync(item.src)) {
      fs.renameSync(item.src, item.bak);
    }
  }

  // Delete stale OTA artifacts & prior build folders before export (prevents recursive zipping)
  rmIfExists(path.join(ROOT, "public/ota-bundle.zip"));
  rmIfExists(path.join(ROOT, "public/ota-manifest.json"));
  rmIfExists(NEXT_DIR);
  rmIfExists(OUT_DIR);

  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(npxCmd, ["next", "build", "--webpack"], {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      CAPACITOR_BUILD: "true",
      NEXT_PUBLIC_CAPACITOR_BUILD: "true",
    },
  });

  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
  } else {
    // Never bundle Service Worker files inside Capacitor APK or OTA zip
    rmIfExists(path.join(OUT_DIR, "sw.js"));
    rmIfExists(path.join(OUT_DIR, "sw.js.map"));
    // Remove static-export .next so subsequent server builds start clean
    rmIfExists(NEXT_DIR);
  }
} finally {
  restoreBackedUpRoutes();
}
