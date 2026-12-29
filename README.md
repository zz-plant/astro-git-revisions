# astro-git-revisions

Per-page revision dates from the commit log, for Astro sites.

Hugo, Eleventy, VitePress and Docusaurus all have a "last updated from git" switch. Astro's
official recipe is a remark plugin that dates Markdown files only, and like most of the
recipes it is wrong twice: it dates nothing a page assembles from data modules or
templates, and on a shallow clone (every hosted build by default) `git log -- <file>`
answers with the boundary commit for every file, so every page reads as revised on the
day of the last push.

![The same five pages of ethotechnics.org dated twice. On a shallow clone, git gives December 29, 2026 for every page. After astro-git-revisions ensure-history, the dates differ: December 27, 28, 8 and 8, and September 30.](docs/shallow-clone.svg)

This package:

- **derives a page's sources** rather than mapping them by hand: the page template, the
  content file for a dynamic route, the data modules the template imports, and the body
  component it renders when the template is a four-line shell. Files every page shares
  (navigation, social links) are excluded, so a footer edit does not re-date the whole
  site;
- **refuses to guess on a shallow clone**: no record, rather than a wrong one. A CLI step
  deepens the clone on CI, and never fails the build if it cannot;
- **filters housekeeping commits** (`chore:`, formatting, a PDF stamp) out of the record;
- **feeds the sitemap** so each URL's `lastmod` is the date its own sources changed, the
  same record the page prints, with the site-wide commit date as the fallback;
- **tells IndexNow which URLs moved** by diffing the live sitemap against the built one,
  so a daily rebuild that changes bytes on every page submits nothing unless a page's own
  sources changed.

## Install

```sh
bun add -d github:zz-plant/astro-git-revisions#main
```

This installs from GitHub, because the package isn't on npm yet.

Runs under [Bun](https://bun.sh). Needs `git` on the path at build time.

## Configure

`revisions.config.ts` at the root of the project:

```ts
import { defineConfig } from "astro-git-revisions";

export default defineConfig({
  pagesDir: "src/pages", // default
  aliases: { "@data/": "src/data/", "@components/": "src/components/" },
  sharedFiles: ["src/data/navigation.ts", "src/data/content/social.ts"],
  ignoreCommits: [/^(chore|ci|build|deps)(\(|:)/i, /with prettier$/i],
  // Which resolved imports are a page's own sources. Default: paths containing "/data/".
  follow: (file) => file.includes("/data/"),
  // Components that hold the page's body rather than a shared part of it;
  // their own data imports are followed too.
  bodyComponents: /^src\/components\/[A-Za-z]+Page\.astro$/,
  // Dynamic routes, which the pages directory alone cannot resolve.
  routes: [
    {
      pattern: /^\/writing\/([^/]+)$/,
      files: (slug) => ["src/pages/writing/[slug].astro", `src/content/writing/${slug}.md`],
    },
  ],
  limit: 4,
  indexnow: {
    site: "https://example.org",
    key: "…32 hex characters…", // also served at /<key>.txt
    sitemapPath: "/sitemap-index.xml", // default; an index is followed
  },
});
```

## Use

Bind the config once in a utils module:

```ts
// src/utils/revisions.ts
import { createRevisions } from "astro-git-revisions";
import config from "../../revisions.config";

export const { revisionsFor, siteRevision, sitemapSerialize } = createRevisions(config);
```

Print it on the page:

```astro
---
import { revisionsFor } from "@utils/revisions";
const [latest] = revisionsFor(Astro.url.pathname, 1);
---
{latest && <p>Revised <time datetime={latest.date}>{latest.date}</time></p>}
```

Feed the sitemap:

```js
// astro.config.mjs
import sitemap from "@astrojs/sitemap";
import { sitemapSerialize } from "./src/utils/revisions.ts";

export default defineConfig({
  integrations: [sitemap({ serialize: sitemapSerialize })],
});
```

Stamp the machine-readable surfaces with the commit's date rather than the build's, so a
rebuild of an unchanged site does not advertise fresh content:

```ts
siteRevision.dateModified; // "2026-10-03T14:02:11+00:00", or the build time where git is unreadable
siteRevision.commitShort; // "29fe369", from git or from CF_PAGES_COMMIT_SHA / VERCEL_GIT_COMMIT_SHA / GITHUB_SHA
siteRevision.dateModifiedSource; // "commit" | "build"
```

Deepen the clone before the build reads the log:

```json
{ "scripts": { "build": "astro-git-revisions ensure-history && astro build" } }
```

`ensure-history` only reaches for the network on CI (`CI`, `CF_PAGES`, `VERCEL` or
`NETLIFY` set), never prompts for credentials, and never fails the build. If the fetch is
refused the clone stays shallow and the pages carry no revision date rather than a wrong
one. On GitHub Actions, `actions/checkout` with `fetch-depth: 0` does the same job up front.

### IndexNow

Two steps around the deploy, because the old sitemap is gone once the new one is live:

```sh
astro-git-revisions indexnow snapshot previous.xml   # before: save the live sitemap
# … deploy, and wait until production serves the new build …
astro-git-revisions indexnow submit previous.xml     # after: POST the URLs that are new, re-dated, or gone
astro-git-revisions indexnow submit previous.xml --dry-run
```

Removed URLs are submitted on purpose: the engine refetches them, meets the 301 or 404,
and drops them sooner than a recrawl would. Only URLs on `site` are ever sent. Neither
step fails a deploy; a missed ping costs one crawl cycle. Google does not take part in
IndexNow and reads the sitemap's `lastmod` instead, which is the other half of this
package.

## As a library

```ts
import {
  revisionSourcesFor,
  pageRevisions,
  readSiteRevision,
  changedUrls,
  parseSitemap,
} from "astro-git-revisions";

revisionSourcesFor("/about/", config); // ["src/pages/about.astro", "src/data/content/about.ts", …]
pageRevisions(["src/pages/about.astro"], { limit: 2 }); // [{ sha, date, subject }, …]
```

## License

MIT
