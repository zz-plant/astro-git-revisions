/**
 * A page's own revision record, read from the commit log at build time.
 *
 * Git may be unreadable (a shallow clone, a tarball); then there is no
 * record and the caller renders nothing rather than a guess.
 */
import { git, isShallowClone } from "./git.ts";
import { revisionSourcesFor, type SourceOptions } from "./sources.ts";

export interface PageRevision {
  /** Short SHA. */
  sha: string;
  /** ISO date, the committer's. */
  date: string;
  subject: string;
}

export interface RevisionsOptions extends SourceOptions {
  /** Commit subjects that record housekeeping, not a change a reader would see. */
  ignoreCommits?: RegExp[];
  /** Revisions to keep per page. Default 4. */
  limit?: number;
  /**
   * Environment variables that carry the commit SHA when git is unreadable.
   * Default: CF_PAGES_COMMIT_SHA, VERCEL_GIT_COMMIT_SHA, COMMIT_REF, GITHUB_SHA.
   */
  commitShaEnv?: string[];
}

export interface SiteRevision {
  commit: string | null;
  commitShort: string | null;
  /** ISO 8601. The commit's date when git is readable, else this build's. */
  dateModified: string;
  dateModifiedSource: "commit" | "build";
}

const DEFAULT_SHA_ENV = [
  "CF_PAGES_COMMIT_SHA",
  "VERCEL_GIT_COMMIT_SHA",
  "COMMIT_REF",
  "GITHUB_SHA",
];

/** The last few commits that touched any of `paths`, newest first, housekeeping filtered. */
export function pageRevisions(paths: string[], options: RevisionsOptions = {}): PageRevision[] {
  const limit = options.limit ?? 4;
  if (!paths.length || isShallowClone(options)) return [];
  const log = git(
    ["log", "--no-merges", `-n${limit * 3}`, "--format=%H%x1f%cs%x1f%s", "--", ...paths],
    options
  );
  if (!log) return [];
  const noise = options.ignoreCommits ?? [];
  const revisions: PageRevision[] = [];
  for (const line of log.split("\n")) {
    const [sha, date, subject] = line.split("\x1f");
    if (!sha || !date || !subject) continue;
    if (noise.some((rule) => rule.test(subject))) continue;
    revisions.push({ sha: sha.slice(0, 7), date, subject });
    if (revisions.length === limit) break;
  }
  return revisions;
}

/** Revisions for a route, via its derived sources. */
export function revisionsFor(
  pathname: string,
  options: RevisionsOptions = {},
  limit = options.limit ?? 4
): PageRevision[] {
  return pageRevisions(revisionSourcesFor(pathname, options), { ...options, limit });
}

/**
 * git 2.50 writes a UTC `%cI` date as `…Z`; earlier versions wrote
 * `…+00:00`. Both are ISO 8601, but the IndexNow diff compares lastmod
 * strings, so one commit must print the same way whichever git built it.
 * Keeps the `+00:00` form; other offsets pass through.
 */
export function normalizeCommitDate(date: string): string {
  return date.replace(/Z$/, "+00:00");
}

/**
 * One build-time revision stamp for the machine-readable surfaces (JSON-LD
 * dateModified, a JSON Resume `meta` block, llms.txt). The commit's own
 * date, not the build's, so rebuilding an unchanged site does not advertise
 * fresh content. Hosted builds may hide the log but expose the SHA in the
 * environment; the build time is the honest fallback for the date.
 */
export function readSiteRevision(options: RevisionsOptions = {}): SiteRevision {
  const fromEnv = (options.commitShaEnv ?? DEFAULT_SHA_ENV)
    .map((name) => process.env[name]?.trim())
    .find(Boolean);
  const commit = fromEnv || git(["rev-parse", "HEAD"], options) || null;
  const logged = git(["log", "-1", "--format=%cI"], options);
  const commitDate = logged ? normalizeCommitDate(logged) : null;
  return {
    commit,
    commitShort: commit ? commit.slice(0, 7) : null,
    dateModified: commitDate || new Date().toISOString(),
    dateModifiedSource: commitDate ? "commit" : "build",
  };
}

/**
 * Everything bound to one options object, for a site's utils module:
 *
 *   export const { revisionsFor, siteRevision, sitemapSerialize } = createRevisions({...});
 */
export function createRevisions(options: RevisionsOptions = {}) {
  let site: SiteRevision | undefined;
  const siteRevision = () => (site ??= readSiteRevision(options));
  return {
    options,
    revisionSourcesFor: (pathname: string) => revisionSourcesFor(pathname, options),
    pageRevisions: (paths: string[], limit?: number) =>
      pageRevisions(paths, { ...options, limit: limit ?? options.limit }),
    revisionsFor: (pathname: string, limit?: number) =>
      revisionsFor(pathname, options, limit ?? options.limit ?? 4),
    /** Read once per build. */
    get siteRevision(): SiteRevision {
      return siteRevision();
    },
    /**
     * For `@astrojs/sitemap`'s `serialize`: each URL takes the date its own
     * sources last changed — the same record the page prints — with the
     * site-wide commit date as the fallback where git has no record.
     */
    sitemapSerialize<T extends { url: string }>(item: T): T & { lastmod: string } {
      const [latest] = revisionsFor(new URL(item.url).pathname, options, 1);
      return { ...item, lastmod: latest?.date ?? siteRevision().dateModified };
    },
  };
}
