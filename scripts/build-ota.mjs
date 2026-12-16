import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "out");
const PUBLIC_DIR = path.join(ROOT, "public");
const ZIP_PATH = path.join(PUBLIC_DIR, "ota-bundle.zip");
const MANIFEST_PATH = path.join(PUBLIC_DIR, "ota-manifest.json");
const VERSION_FILE = path.join(ROOT, "src/lib/version.ts");

const EXCLUDED_FILES = new Set([
  "ota-bundle.zip",
  "ota-manifest.json",
  "sw.js",
  "sw.js.map",
]);

if (!fs.existsSync(OUT_DIR)) {
  console.error("Missing out/ directory. Run build-capacitor.mjs first.");
  process.exit(1);
}

// Precompute CRC32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function walkFiles(dir, baseDir = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPosix = path
      .relative(baseDir, fullPath)
      .split(path.sep)
      .join("/");
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      if (EXCLUDED_FILES.has(relPosix)) continue;
      files.push({ fullPath, relPosix });
    }
  }
  return files;
}

function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const now = new Date();
  const { dosTime, dosDate } = toDosTimeDate(now);

  for (const file of files) {
    const rawData = fs.readFileSync(file.fullPath);
    const nameBuf = Buffer.from(file.relPosix, "utf8");
    const crc = crc32(rawData);
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compData = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compData);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compData.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // cd start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

function readAppVersion() {
  try {
    const content = fs.readFileSync(VERSION_FILE, "utf8");
    const match = content.match(/CURRENT_APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (match?.[1]) return match[1].trim();
  } catch {
    // ignore
  }
  return "2.0.1";
}

const files = walkFiles(OUT_DIR);
if (!files.some((f) => f.relPosix === "index.html")) {
  console.error("Static export out/index.html is missing!");
  process.exit(1);
}

const zipBuffer = createZipBuffer(files);
fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.writeFileSync(ZIP_PATH, zipBuffer);

const checksum = crypto.createHash("sha256").update(zipBuffer).digest("hex");
const appVersion = readAppVersion();
const shortSha = (
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  ""
).slice(0, 7);
const version = shortSha
  ? `${appVersion}-${shortSha}`
  : `${appVersion}-${Date.now()}`;

const baseUrl = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "https://anitracker-delta.vercel.app"
).replace(/\/+$/, "");

const manifest = {
  version,
  appVersion,
  ...(shortSha ? { commitSha: shortSha } : {}),
  url: `${baseUrl}/ota-bundle.zip`,
  checksum,
  size: zipBuffer.length,
  builtAt: new Date().toISOString(),
};

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
console.log(
  `[OTA] Built ota-bundle.zip (${files.length} files, ${(
    zipBuffer.length /
    1024 /
    1024
  ).toFixed(2)} MB) -> version ${version}`
);
