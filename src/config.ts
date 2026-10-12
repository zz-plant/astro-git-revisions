import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { IndexNowOptions } from "./indexnow.ts";
import type { RevisionsOptions } from "./revisions.ts";

export interface RevisionsConfig extends RevisionsOptions {
  indexnow?: Omit<IndexNowOptions, "cwd" | "fetch" | "log">;
}

export function defineConfig(config: RevisionsConfig): RevisionsConfig {
  return config;
}

export const CONFIG_NAMES = [
  "revisions.config.ts",
  "revisions.config.mts",
  "revisions.config.js",
  "revisions.config.mjs",
];

export async function loadConfig(
  cwd: string,
  path?: string
): Promise<{ config: RevisionsConfig; file: string }> {
  const candidates = path ? [resolve(cwd, path)] : CONFIG_NAMES.map((name) => resolve(cwd, name));
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) {
    throw new Error(
      path
        ? `No config at ${path}`
        : `No revisions config found in ${cwd} (looked for ${CONFIG_NAMES.join(", ")})`
    );
  }
  const loaded = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
    default?: RevisionsConfig;
  } & RevisionsConfig;
  return { config: loaded.default ?? loaded, file };
}
