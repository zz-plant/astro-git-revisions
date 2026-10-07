#!/usr/bin/env bun
/**
 *   astro-git-revisions ensure-history                 deepen a shallow clone on CI, never failing the build
 *   astro-git-revisions indexnow snapshot <file>       before a deploy: save the live sitemap
 *   astro-git-revisions indexnow submit <file> [--dry-run]   after: POST the URLs whose lastmod moved
 *
 * `indexnow` reads `revisions.config.*` in the working directory (or --config <file>).
 */
import { dirname } from "node:path";
import { loadConfig } from "./config.ts";
import { ensureHistory } from "./git.ts";
import { snapshotSitemap, submitChanges } from "./indexnow.ts";

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const [command, sub, file] = args;
if (command === "ensure-history") {
  ensureHistory();
  process.exit(0);
}
if (command === "indexnow" && (sub === "snapshot" || sub === "submit") && file) {
  const { config, file: configFile } = await loadConfig(process.cwd(), option("--config"));
  if (!config.indexnow) {
    console.error(`${configFile}: no "indexnow" section (site and key are needed).`);
    process.exit(1);
  }
  const options = { ...config.indexnow, cwd: dirname(configFile) };
  if (sub === "snapshot") await snapshotSitemap(file, options);
  else await submitChanges(file, { ...options, dryRun: args.includes("--dry-run") });
  process.exit(0);
}
console.error(
  "Usage: astro-git-revisions ensure-history\n       astro-git-revisions indexnow snapshot <file> | submit <file> [--dry-run]"
);
process.exit(2);
