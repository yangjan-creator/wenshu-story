import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 2026-07-12 STORY Task1: pin workspace root, unrelated /home/sky/package-lock.json
  // was making Turbopack infer the wrong root and warn on every build.
  turbopack: {
    root: path.resolve(__dirname),
  },
};

export default nextConfig;
