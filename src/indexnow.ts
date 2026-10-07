/**
 * Tells IndexNow which URLs a deploy changed.
 *
 * IndexNow is the push half of search indexing: one POST naming the URLs
 * that moved, shared by Bing, Yandex, Seznam, Naver and the rest of the
 * protocol's members. Google does not take part; it reads the sitemap's
 * lastmod.
 *
 * "Changed" is read from the sitemap, not from the bytes. A site that
 * rebuilds daily with a printed date on every page would differ by bytes
 * every day — exactly the noise that gets a submitter ignored. With
 * per-page lastmod from the commit log, a URL moves only when its own
 * sources do.
 *
 * Two steps around the deploy, because the old sitemap is gone once the new
 * one is live:
 *
 *   snapshot <file>   before: save the live sitemap
 *   submit <file>     after: diff against the built one, POST what changed
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface IndexNowOptions {
  /** The site's origin, e.g. "https://example.org". */
  site: string;
  /** The IndexNow key, also served at `/{key}.txt` (or `keyLocation`). */
  key: string;
  keyLocation?: string;
  /** Default "/sitemap-index.xml" (Astro's). A sitemap index is followed. */
  sitemapPath?: string;
  /** The output directory holding the built sitemap. Default "dist". */
  dir?: string;
  cwd?: string;
  endpoint?: string;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

/** url → lastmod ("" when an entry has none). Child sitemaps of an index are listed under `children`. */
export function parseSitemap(xml: string): { entries: Map<string, string>; children: string[] } {
  const entries = new Map<string, string>();
  const children: string[] = [];
  if (/<sitemapindex[\s>]/.test(xml)) {
    for (const block of xml.match(/<sitemap>[\s\S]*?<\/sitemap>/g) ?? []) {
      const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim();
      if (loc) children.push(loc);
    }
    return { entries, children };
  }
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim();
    if (!loc) continue;
    entries.set(loc, block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? "");
  }
  return { entries, children };
}

/** The whole tree, index followed, as one map. `load` reads a sitemap by its path. */
export async function readSitemapTree(
  path: string,
  load: (path: string) => Promise<string>
): Promise<Map<string, string>> {
  const { entries, children } = parseSitemap(await load(path));
  for (const child of children) {
    const childPath = child.startsWith("http") ? new URL(child).pathname : child;
    for (const [url, lastmod] of await readSitemapTree(childPath, load)) entries.set(url, lastmod);
  }
  return entries;
}

/**
 * URLs worth telling a search engine about: added, re-dated, or removed.
 * Removed ones are included on purpose — the engine refetches them, meets the
 * 301 or 404, and drops the old URL sooner than a recrawl would. Only URLs on
 * `site` are ever submitted.
 */
export function changedUrls(
  previous: Map<string, string>,
  current: Map<string, string>,
  site: string
): string[] {
  const changed = new Set<string>();
  for (const [url, lastmod] of current) if (previous.get(url) !== lastmod) changed.add(url);
  for (const url of previous.keys()) if (!current.has(url)) changed.add(url);
  const origin = site.replace(/\/+$/, "");
  return [...changed].filter((url) => url === origin || url.startsWith(`${origin}/`)).sort();
}

/** Serialize a flattened map back to one urlset, so a snapshot of an index is one file. */
export function toUrlset(entries: Map<string, string>): string {
  const urls = [...entries]
    .map(
      ([loc, lastmod]) =>
        `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}

/** Save the live sitemap (index followed, flattened) to `file`. Never throws: a missed ping costs one crawl cycle. */
export async function snapshotSitemap(file: string, options: IndexNowOptions): Promise<boolean> {
  const log = options.log ?? console.log;
  const doFetch = options.fetch ?? fetch;
  const origin = options.site.replace(/\/+$/, "");
  try {
    const entries = await readSitemapTree(
      options.sitemapPath ?? "/sitemap-index.xml",
      async (path) => {
        const response = await doFetch(`${origin}${path}`, {
          headers: { "Cache-Control": "no-cache" },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      }
    );
    writeFileSync(file, toUrlset(entries));
    log(`IndexNow: saved the live sitemap (${entries.size} URLs) to ${file}.`);
    return true;
  } catch (error) {
    log(
      `IndexNow: could not read the live sitemap (${(error as Error).message}); nothing will be submitted.`
    );
    return false;
  }
}

/** Diff the snapshot against the built sitemap and POST the URLs that changed. Returns the list. */
export async function submitChanges(
  file: string,
  options: IndexNowOptions & { dryRun?: boolean }
): Promise<string[]> {
  const log = options.log ?? console.log;
  const doFetch = options.fetch ?? fetch;
  const dir = join(options.cwd ?? process.cwd(), options.dir ?? "dist");
  const sitemapPath = options.sitemapPath ?? "/sitemap-index.xml";
  if (!existsSync(file)) {
    log("IndexNow: no snapshot of the previous sitemap; nothing to compare, nothing submitted.");
    return [];
  }
  if (!existsSync(join(dir, sitemapPath))) {
    log(`IndexNow: ${join(dir, sitemapPath)} not found; run the build first.`);
    return [];
  }
  const previous = await readSitemapTree(file, async (path) =>
    readFileSync(path === file ? file : join(dir, path), "utf8")
  );
  const current = await readSitemapTree(sitemapPath, async (path) =>
    readFileSync(join(dir, path), "utf8")
  );
  const urlList = changedUrls(previous, current, options.site);
  if (!urlList.length) {
    log("IndexNow: no page changed; nothing submitted.");
    return [];
  }
  log(
    `IndexNow: ${urlList.length} changed URL(s):\n${urlList.map((url) => `  ${url}`).join("\n")}`
  );
  if (options.dryRun) {
    log("IndexNow: dry run; not sent.");
    return urlList;
  }
  const origin = options.site.replace(/\/+$/, "");
  try {
    const response = await doFetch(options.endpoint ?? "https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: new URL(origin).host,
        key: options.key,
        keyLocation: options.keyLocation ?? `${origin}/${options.key}.txt`,
        urlList,
      }),
    });
    // 200 and 202 are both success; 202 means the key is still being checked.
    if (response.ok) log(`IndexNow: accepted (HTTP ${response.status}).`);
    else log(`IndexNow: rejected (HTTP ${response.status}): ${await response.text()}`);
  } catch (error) {
    log(`IndexNow: request failed (${(error as Error).message}).`);
  }
  return urlList;
}
