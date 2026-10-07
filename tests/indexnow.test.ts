import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changedUrls,
  parseSitemap,
  readSitemapTree,
  snapshotSitemap,
  submitChanges,
  toUrlset,
} from "../src/indexnow.ts";

const urlset = (entries: [string, string?][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset>${entries
    .map(
      ([loc, lastmod]) =>
        `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`
    )
    .join("")}</urlset>`;
const index = (locs: string[]) =>
  `<?xml version="1.0"?><sitemapindex>${locs.map((l) => `<sitemap><loc>${l}</loc></sitemap>`).join("")}</sitemapindex>`;
const SITE = "https://example.org";

describe("IndexNow", () => {
  test("names only the pages that were added, re-dated, or removed", () => {
    const previous = parseSitemap(
      urlset([
        [`${SITE}/`, "2026-09-23"],
        [`${SITE}/work/`, "2026-09-30"],
        [`${SITE}/lab/`, "2026-09-01"],
      ])
    ).entries;
    const current = parseSitemap(
      urlset([
        [`${SITE}/`, "2026-10-01"],
        [`${SITE}/work/`, "2026-09-30"],
        [`${SITE}/research/`, "2026-10-01"],
      ])
    ).entries;
    expect(changedUrls(previous, current, SITE)).toEqual([
      `${SITE}/`,
      `${SITE}/lab/`,
      `${SITE}/research/`,
    ]);
  });

  test("sends nothing when no page's lastmod moved", () => {
    const same = parseSitemap(urlset([[`${SITE}/`, "2026-09-30"]])).entries;
    expect(changedUrls(same, same, SITE)).toEqual([]);
  });

  test("never submits a URL on another host", () => {
    const current = parseSitemap(urlset([["https://example.com/", "2026-10-01"]])).entries;
    expect(changedUrls(new Map(), current, SITE)).toEqual([]);
  });

  test("follows a sitemap index and flattens it to one urlset", async () => {
    const files: Record<string, string> = {
      "/sitemap-index.xml": index([`${SITE}/sitemap-0.xml`, `${SITE}/sitemap-1.xml`]),
      "/sitemap-0.xml": urlset([[`${SITE}/a/`, "2026-01-01"]]),
      "/sitemap-1.xml": urlset([[`${SITE}/b/`, "2026-01-02"]]),
    };
    const entries = await readSitemapTree("/sitemap-index.xml", async (path) => files[path]!);
    expect([...entries]).toEqual([
      [`${SITE}/a/`, "2026-01-01"],
      [`${SITE}/b/`, "2026-01-02"],
    ]);
    expect(parseSitemap(toUrlset(entries)).entries).toEqual(entries);
  });

  test("snapshot saves the live tree; submit diffs it against the build and posts the changes", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "agr-inx-"));
    mkdirSync(join(cwd, "dist"));
    writeFileSync(
      join(cwd, "dist/sitemap-0.xml"),
      urlset([
        [`${SITE}/`, "2026-10-02"],
        [`${SITE}/new/`, "2026-10-02"],
      ])
    );
    const posted: unknown[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/sitemap-0.xml"))
        return new Response(
          urlset([
            [`${SITE}/`, "2026-10-01"],
            [`${SITE}/old/`, "2026-09-01"],
          ])
        );
      posted.push(JSON.parse(String(init?.body)));
      return new Response("", { status: 202 });
    }) as unknown as typeof fetch;
    const log: string[] = [];
    const options = {
      site: SITE,
      key: "k".repeat(32),
      sitemapPath: "/sitemap-0.xml",
      cwd,
      fetch: fetchImpl,
      log: (l: string) => log.push(l),
    };

    const snapshot = join(cwd, "previous.xml");
    expect(await snapshotSitemap(snapshot, options)).toBe(true);
    expect(await submitChanges(snapshot, { ...options, dryRun: true })).toEqual([
      `${SITE}/`,
      `${SITE}/new/`,
      `${SITE}/old/`,
    ]);
    expect(posted).toEqual([]);
    await submitChanges(snapshot, options);
    expect(posted).toEqual([
      {
        host: "example.org",
        key: "k".repeat(32),
        keyLocation: `${SITE}/${"k".repeat(32)}.txt`,
        urlList: [`${SITE}/`, `${SITE}/new/`, `${SITE}/old/`],
      },
    ]);
    expect(log.at(-1)).toBe("IndexNow: accepted (HTTP 202).");
  });

  test("a missing snapshot or build submits nothing and never throws", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "agr-inx-"));
    const log: string[] = [];
    const options = { site: SITE, key: "k", cwd, log: (l: string) => log.push(l) };
    expect(await submitChanges(join(cwd, "nope.xml"), options)).toEqual([]);
    expect(log[0]).toContain("no snapshot");
    const failing = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    expect(await snapshotSitemap(join(cwd, "x.xml"), { ...options, fetch: failing })).toBe(false);
  });
});
