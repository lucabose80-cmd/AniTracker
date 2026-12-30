import test from "node:test";
import assert from "node:assert/strict";
import {
  APK_PROMPT_INTERVAL_MS,
  detectApkPromptDevice,
  isApkPromptDue,
} from "../src/lib/apkPrompt.ts";

test("is due on the first start and then once a week", () => {
  const now = 1_800_000_000_000;
  assert.equal(isApkPromptDue(null, now), true);
  assert.equal(isApkPromptDue(String(now), now), false);
  assert.equal(isApkPromptDue(String(now - APK_PROMPT_INTERVAL_MS + 1), now), false);
  assert.equal(isApkPromptDue(String(now - APK_PROMPT_INTERVAL_MS), now), true);
});

test("a broken or future timestamp does not silence the prompt forever", () => {
  assert.equal(isApkPromptDue("abc", 1000), true);
  assert.equal(isApkPromptDue("5000", 1000), true);
});

test("tells devices that cannot install an APK apart", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15";
  assert.equal(detectApkPromptDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5), "android");
  assert.equal(detectApkPromptDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 5), "ios");
  assert.equal(detectApkPromptDevice(mac, 5), "ios");
  assert.equal(detectApkPromptDevice(mac, 0), "desktop");
  assert.equal(detectApkPromptDevice("Mozilla/5.0 (Windows NT 10.0; Win64)", 10), "desktop");
});
