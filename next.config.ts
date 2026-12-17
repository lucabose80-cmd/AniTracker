import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const isCapacitorBuild = process.env.CAPACITOR_BUILD === "true";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development" || isCapacitorBuild,
  globPublicPatterns: ["**/!(ota-bundle.zip|ota-manifest.json)"],
  exclude: [/ota-bundle\.zip$/, /ota-manifest\.json$/],
});

const buildSha =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  `local-${Date.now()}`;

const nextConfig: NextConfig = {
  ...(isCapacitorBuild
    ? { output: "export" as const, trailingSlash: true }
    : {}),
  images: {
    unoptimized: isCapacitorBuild,
    remotePatterns: [
      { protocol: "https", hostname: "s4.anilist.co" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
    ],
  },
  serverExternalPackages: ["firebase-admin"],
  env: {
    BUILD_SHA: buildSha,
    BUILD_MESSAGE: process.env.VERCEL_GIT_COMMIT_MESSAGE || "Lokaler Build",
    NEXT_PUBLIC_BUILD_SHA: buildSha,
    NEXT_PUBLIC_CAPACITOR_BUILD: isCapacitorBuild ? "true" : "false",
  },
  ...(!isCapacitorBuild
    ? {
        async headers() {
          return [
            {
              source: "/ota-manifest.json",
              headers: [
                { key: "Access-Control-Allow-Origin", value: "*" },
                { key: "Cache-Control", value: "no-store, max-age=0" },
              ],
            },
            {
              source: "/ota-bundle.zip",
              headers: [
                { key: "Access-Control-Allow-Origin", value: "*" },
                { key: "Cache-Control", value: "no-store, max-age=0" },
              ],
            },
            {
              source: "/api/:path*",
              headers: [
                { key: "Access-Control-Allow-Origin", value: "*" },
                { key: "Access-Control-Allow-Methods", value: "GET, POST, OPTIONS" },
                {
                  key: "Access-Control-Allow-Headers",
                  value: "Content-Type, Authorization",
                },
              ],
            },
          ];
        },
      }
    : {}),
};

export default withSerwist(nextConfig);
