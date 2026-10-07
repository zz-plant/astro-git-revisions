export {
  ensureHistory,
  git,
  isShallowClone,
  type EnsureHistoryOptions,
  type EnsureHistoryOutcome,
} from "./git.ts";
export {
  bodyImports,
  dataImports,
  importSpecifiers,
  normalizePath,
  resolveImport,
  revisionSourcesFor,
  type DynamicRoute,
  type SourceOptions,
} from "./sources.ts";
export {
  createRevisions,
  pageRevisions,
  readSiteRevision,
  revisionsFor,
  type PageRevision,
  type RevisionsOptions,
  type SiteRevision,
} from "./revisions.ts";
export {
  changedUrls,
  parseSitemap,
  readSitemapTree,
  snapshotSitemap,
  submitChanges,
  toUrlset,
  type IndexNowOptions,
} from "./indexnow.ts";
export { defineConfig, loadConfig, type RevisionsConfig } from "./config.ts";
