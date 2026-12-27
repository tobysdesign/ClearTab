import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import bundleAnalyzer from '@next/bundle-analyzer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Build identity baked into every surface so a version/code mismatch is obvious (see lib/version.ts).
// The extension build passes APP_VERSION/GIT_SHA/BUILD_TIME explicitly (its build dir has no .git);
// web/Vercel and local dev fall back to package.json, the Vercel commit, or a local `git` call.
const pkgVersion = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version;
const appVersion = process.env.APP_VERSION || pkgVersion;
const gitSha =
  process.env.GIT_SHA ||
  (process.env.VERCEL_GIT_COMMIT_SHA && process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)) ||
  (() => {
    try {
      return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: __dirname }).toString().trim();
    } catch {
      return 'local';
    }
  })();
const buildTime = process.env.BUILD_TIME || new Date().toISOString();

/** @type {import('next').NextConfig} */
const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
})

const isExtensionBuild =
  process.env.IS_EXTENSION === "true" && process.env.NODE_ENV === "production";

const nextConfig = {
  outputFileTracingRoot: __dirname,
  // Local (browser) transcription pulls in @huggingface/transformers, which
  // resolves onnxruntime-node (~140MB+ of native binaries) under Next's server
  // file-tracing. node-file-trace follows the dynamic import() in
  // lib/transcription/run.ts even though that code only ever runs in the
  // browser (WASM/WebGPU) — the /api/transcribe route just fetches Gemini and
  // no server code touches ORT. Left in, these binaries push every serverless
  // function past Vercel's 250MB uncompressed limit. Prune them from the server
  // traces; client bundles are unaffected.
  outputFileTracingExcludes: {
    "**": [
      "**/onnxruntime-node/**",
      "**/onnxruntime-web/**",
      "**/@huggingface/transformers/**",
    ],
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  productionBrowserSourceMaps: process.env.NODE_ENV === "development",
  serverExternalPackages: ["sharp"],
  transpilePackages: ["@cleartab/ui"],
  experimental: {
    optimizePackageImports: ["@tanstack/react-query", "framer-motion"],
  },
  turbopack: {},
  reactStrictMode: true,
  devIndicators: false,
  env: {
    IS_EXTENSION: String(isExtensionBuild),
    APP_VERSION: appVersion,
    GIT_SHA: gitSha,
    BUILD_TIME: buildTime,
  },
  compress: true,
  poweredByHeader: false,
  images: {
    formats: ["image/webp", "image/avif"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    unoptimized: isExtensionBuild, // Disable image optimization for extension build
    domains: ["lh3.googleusercontent.com"],
  },
  // Support for Chrome extension static export
  output: isExtensionBuild ? "export" : undefined,
  distDir: isExtensionBuild ? "out" : ".next",
  basePath: isExtensionBuild ? "" : undefined,
  // Extension build specific settings
  ...(isExtensionBuild && {
    trailingSlash: true,
  }),
  async headers() {
    // Skip headers for extension build
    if (isExtensionBuild) {
      return [];
    }

    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `
              default-src 'self';
              script-src 'self' 'unsafe-eval' 'unsafe-inline' cdn.jsdelivr.net unpkg.com static.hotjar.com;
              style-src 'self' 'unsafe-inline' fonts.googleapis.com;
              img-src 'self' data: blob: cdn.jsdelivr.net unpkg.com lottie.host lh3.googleusercontent.com;
              font-src 'self' data: fonts.gstatic.com;
              connect-src 'self' ws: wss: blob: cdn.jsdelivr.net unpkg.com lottie.host static.hotjar.com *.supabase.co huggingface.co *.huggingface.co *.hf.co;
              worker-src 'self' blob:;
              media-src 'self' blob:;
              object-src 'none';
              frame-src 'self';
            `.replace(/\n/g, ""),
          },
        ],
      },
    ];
  },
  pageExtensions: isExtensionBuild
    ? ['tsx', 'ts', 'jsx', 'js']
    : ['tsx', 'ts', 'jsx', 'js'],
  webpack: (config, { dev, isServer }) => {

    if (dev) {
      // Suppress cache serialization warnings in development
      config.infrastructureLogging = {
        level: "error",
      };
    }

    config.resolve.alias = {
      ...config.resolve.alias,
    };

    // Note: Removed optimization.usedExports as it conflicts with Next.js 15's cacheUnaffected
    // Next.js handles optimization internally

    if (!dev && !isServer) {
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          chunks: "all",
          cacheGroups: {
            vendor: {
              test: /[\\/]node_modules[\\/]/,
              name: "vendors",
              chunks: "all",
              priority: 10,
            },
            animations: {
              test: /[\\/]public[\\/]animations[\\/]/,
              name: "animations",
              chunks: "all",
              priority: 20,
            },
          },
        },
      };
    }

    // Add support for Chrome extension environment
    if (isExtensionBuild) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        child_process: false,
      };
    }

    return config;
  },
};

export default withBundleAnalyzer(nextConfig);
