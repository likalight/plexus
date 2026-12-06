import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Browser packages for QA captures load at runtime, never bundled.
  serverExternalPackages: ["playwright-core", "@sparticuz/chromium"],
  // The serverless Chromium binary must ship with the functions that run agents.
  outputFileTracingIncludes: {
    "/api/tasks/[id]": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/w/[ws]/**": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
