import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureHistory, isShallowClone } from "../src/git.ts";
import {
  createRevisions,
  normalizeCommitDate,
  pageRevisions,
  readSiteRevision,
} from "../src/revisions.ts";

const run = (cwd: string, args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: "2026-01-02T00:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-02T00:00:00Z",
    },
  }).trim();

/** A repo with three commits: content, a housekeeping commit, more content. */
function repo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "agr-git-"));
  run(cwd, ["init", "-q", "-b", "main"]);
  run(cwd, ["config", "user.email", "t@example.org"]);
  run(cwd, ["config", "user.name", "T"]);
  writeFileSync(join(cwd, "a.md"), "one");
  run(cwd, ["add", "."]);
  run(cwd, ["commit", "-q", "-m", "Write the first page"]);
  writeFileSync(join(cwd, "a.md"), "two");
  run(cwd, ["add", "."]);
  run(cwd, ["commit", "-q", "-m", "chore: format with prettier"]);
  writeFileSync(join(cwd, "b.md"), "other");
  run(cwd, ["add", "."]);
  run(cwd, ["commit", "-q", "-m", "Add a second page"]);
  return cwd;
}

describe("page revisions", () => {
  test("reads the commits that touched the paths, newest first, housekeeping filtered", () => {
    const cwd = repo();
    const all = pageRevisions(["a.md"], { cwd });
    expect(all.map((r) => r.subject)).toEqual([
      "chore: format with prettier",
      "Write the first page",
    ]);
    expect(all[0]!.date).toBe("2026-01-02");
    expect(all[0]!.sha).toHaveLength(7);

    const filtered = pageRevisions(["a.md"], { cwd, ignoreCommits: [/^chore(\(|:)/] });
    expect(filtered.map((r) => r.subject)).toEqual(["Write the first page"]);
    expect(pageRevisions(["a.md", "b.md"], { cwd, limit: 1 })).toHaveLength(1);
    expect(pageRevisions([], { cwd })).toEqual([]);
  });

  test("a shallow clone gets no record rather than a wrong one", () => {
    const origin = repo();
    const cwd = mkdtempSync(join(tmpdir(), "agr-shallow-"));
    run(cwd, ["clone", "-q", "--depth", "1", `file://${origin}`, "."]);
    expect(isShallowClone({ cwd })).toBe(true);
    expect(pageRevisions(["a.md"], { cwd })).toEqual([]);
    // ensure-history never reaches for the network off CI...
    expect(ensureHistory({ cwd, when: () => false, log: () => {} })).toBe("skipped");
    // ...and on CI deepens the clone, after which the record is real.
    expect(ensureHistory({ cwd, when: () => true, log: () => {} })).toBe("deepened");
    expect(isShallowClone({ cwd })).toBe(false);
    expect(pageRevisions(["a.md"], { cwd }).map((r) => r.subject)).toEqual([
      "chore: format with prettier",
      "Write the first page",
    ]);
    expect(ensureHistory({ cwd, log: () => {} })).toBe("complete");
  });

  test("outside a repository there is no record", () => {
    const cwd = mkdtempSync(join(tmpdir(), "agr-norepo-"));
    expect(pageRevisions(["a.md"], { cwd })).toEqual([]);
  });
});

describe("site revision", () => {
  test("takes the commit and its date from git", () => {
    const cwd = repo();
    const rev = readSiteRevision({ cwd });
    expect(rev.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(rev.commitShort).toBe(rev.commit!.slice(0, 7));
    expect(rev.dateModified).toBe("2026-01-02T00:00:00+00:00");
    expect(rev.dateModifiedSource).toBe("commit");
  });

  test("prints a UTC commit date the same way whichever git wrote it", () => {
    // git 2.50 writes `Z`, earlier versions `+00:00`; the IndexNow diff compares strings.
    expect(normalizeCommitDate("2026-10-08T12:00:00Z")).toBe("2026-10-08T12:00:00+00:00");
    expect(normalizeCommitDate("2026-10-08T12:00:00+00:00")).toBe("2026-10-08T12:00:00+00:00");
    expect(normalizeCommitDate("2026-10-08T05:00:00-07:00")).toBe("2026-10-08T05:00:00-07:00");
  });

  test("falls back to the environment's SHA and the build time where git is unreadable", () => {
    const cwd = mkdtempSync(join(tmpdir(), "agr-norepo-"));
    process.env.AGR_TEST_SHA = "abcdef0123456789abcdef0123456789abcdef01";
    const rev = readSiteRevision({ cwd, commitShaEnv: ["AGR_TEST_SHA"] });
    delete process.env.AGR_TEST_SHA;
    expect(rev.commitShort).toBe("abcdef0");
    expect(rev.dateModifiedSource).toBe("build");
    expect(rev.dateModified).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("createRevisions", () => {
  test("binds the options and serializes sitemap entries with a per-page lastmod", () => {
    const cwd = repo();
    writeFileSync(join(cwd, "src.astro"), "");
    const revisions = createRevisions({
      cwd,
      routes: [{ pattern: /^\/a$/, files: () => ["a.md"] }],
      ignoreCommits: [/^chore/],
    });
    expect(revisions.revisionsFor("/a/", 1).map((r) => r.subject)).toEqual([
      "Write the first page",
    ]);
    expect(revisions.sitemapSerialize({ url: "https://example.org/a/" })).toEqual({
      url: "https://example.org/a/",
      lastmod: "2026-01-02",
    });
    // No record: the site-wide commit date is the fallback.
    expect(revisions.sitemapSerialize({ url: "https://example.org/nowhere/" }).lastmod).toBe(
      "2026-01-02T00:00:00+00:00"
    );
    expect(revisions.siteRevision.dateModifiedSource).toBe("commit");
  });
});
