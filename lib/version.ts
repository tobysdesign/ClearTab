// Single source of build identity, printed once on boot by every surface (extension, web, local
// dev) so a version/code mismatch is obvious at a glance. All values are baked at build time:
// APP_VERSION / GIT_SHA / BUILD_TIME come from next.config's `env` block (see there for how each
// surface sources them); IS_EXTENSION and NEXT_PUBLIC_API_BASE_URL are the existing build flags.

export type Surface = "extension" | "web" | "local-dev";

export const SURFACE: Surface =
  process.env.IS_EXTENSION === "true"
    ? "extension"
    : process.env.NODE_ENV === "development"
      ? "local-dev"
      : "web";

export const APP_VERSION = process.env.APP_VERSION || "0.0.0";
export const GIT_SHA = process.env.GIT_SHA || "unknown";
export const BUILD_TIME = process.env.BUILD_TIME || "";

export interface VersionInfo {
  surface: Surface;
  version: string;
  commit: string;
  builtAt: string;
  api: string;
}

export function getVersionInfo(): VersionInfo {
  return {
    surface: SURFACE,
    version: APP_VERSION,
    commit: GIT_SHA,
    builtAt: BUILD_TIME,
    api:
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      (typeof location !== "undefined" ? location.origin : ""),
  };
}

let printed = false;

/** Print this surface's build identity once, and expose it as `window.__CLEARTAB_VERSION__` so it
 *  can be read from any tab's console. Comparing the line (or the commit) across the extension, the
 *  web app and local dev shows immediately whether they're running the same code. */
export function logVersion(): void {
  if (printed || typeof window === "undefined") return;
  printed = true;
  const info = getVersionInfo();
  (window as unknown as { __CLEARTAB_VERSION__?: VersionInfo }).__CLEARTAB_VERSION__ = info;
  const built = info.builtAt ? ` · built ${info.builtAt}` : "";
  console.log(
    `%cClearTab%c ${info.surface} · v${info.version} · ${info.commit}${built} · api ${info.api}`,
    "font-weight:700;color:#ff3d8b",
    "color:inherit",
  );
}
