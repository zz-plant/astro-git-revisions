import { spawnSync } from "node:child_process";

export interface GitOptions {
  cwd?: string;
}

/** Trimmed stdout of a git command, or null when git is unreadable (no repo, no binary, a tarball). */
export function git(args: string[], options: GitOptions = {}): string | null {
  const result = spawnSync("git", args, {
    cwd: options.cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

/**
 * A shallow clone answers `git log -- <file>` with the boundary commit for
 * every file, whether or not it touched that file, so the record it gives is
 * a guess. Hosted builds (Cloudflare Pages, Vercel, Netlify, GitHub Actions
 * at the default fetch depth) are shallow unless deepened first.
 */
export function isShallowClone(options: GitOptions = {}): boolean {
  return git(["rev-parse", "--is-shallow-repository"], options) === "true";
}

export interface EnsureHistoryOptions extends GitOptions {
  /**
   * When to reach for the network. Default: only on CI (CI, CF_PAGES, VERCEL
   * or NETLIFY set), so a local build never does.
   */
  when?: () => boolean;
  remote?: string;
  timeoutMs?: number;
  log?: (line: string) => void;
}

export type EnsureHistoryOutcome = "complete" | "deepened" | "skipped" | "failed";

/**
 * Deepens a shallow clone before the build reads the commit log. Never
 * fails the build: if the fetch is refused, the clone stays shallow and the
 * pages carry no revision date rather than a wrong one.
 */
export function ensureHistory(options: EnsureHistoryOptions = {}): EnsureHistoryOutcome {
  const log = options.log ?? ((line: string) => console.log(line));
  const when =
    options.when ??
    (() =>
      Boolean(process.env.CI || process.env.CF_PAGES || process.env.VERCEL || process.env.NETLIFY));
  if (!isShallowClone(options)) return "complete";
  if (!when()) return "skipped";
  // No credential prompt and a time limit: a fetch that cannot authenticate
  // must fail fast rather than hang the build waiting for a terminal.
  const fetched = spawnSync(
    "git",
    ["fetch", "--unshallow", "--quiet", "--no-tags", options.remote ?? "origin"],
    {
      cwd: options.cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      timeout: options.timeoutMs ?? 120_000,
    }
  );
  if (fetched.status === 0) {
    log("astro-git-revisions: fetched full history; page revision dates will be read per page.");
    return "deepened";
  }
  log(
    `astro-git-revisions: could not deepen the clone (${fetched.stderr?.trim() || `exit ${fetched.status}`}); pages will carry no revision date.`
  );
  return "failed";
}
