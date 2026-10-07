/**
 * Which files a route's history is.
 *
 * Derived, not mapped by hand: the page template, the content file for a
 * dynamic route, and the data modules the template imports — minus the ones
 * every page shares (navigation, social links), whose commits would
 * otherwise appear on every page. A change to a file two pages share still
 * appears on both, which is true.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface DynamicRoute {
  /** Matched against the pathname with its trailing slash removed; capture groups go to `files`. */
  pattern: RegExp;
  /** The template and the content file for the captured params. */
  files: (...groups: string[]) => string[];
}

export interface SourceOptions {
  cwd?: string;
  /** Where the page templates are. Default `src/pages`. */
  pagesDir?: string;
  /** Dynamic routes, which the pages directory alone cannot resolve. */
  routes?: DynamicRoute[];
  /** Files every page shares; their commits date no one page. */
  sharedFiles?: string[];
  /** Import aliases, prefix → directory: `{ "@data/": "src/data/" }`. */
  aliases?: Record<string, string>;
  /** Which resolved imports are a page's own sources. Default: paths containing `/data/`. */
  follow?: (file: string) => boolean;
  /**
   * Imports that hold the page's body rather than a shared part of it — a
   * four-line `index.astro` that renders `HomePage.astro`. Matched files are
   * sources themselves and their own imports are followed one level.
   */
  bodyComponents?: RegExp;
  /** Extensions tried for an import with none. */
  extensions?: string[];
}

const DEFAULT_EXTENSIONS = [".ts", ".js", ".mjs", ".mts", ".astro", ".json"];

export function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}

function exists(cwd: string, file: string): boolean {
  return existsSync(join(cwd, file));
}

/** Repo-relative path an import specifier resolves to, or null when it is a package or does not exist. */
export function resolveImport(
  spec: string,
  fromFile: string,
  options: SourceOptions
): string | null {
  const cwd = options.cwd ?? process.cwd();
  const aliases = options.aliases ?? {};
  let base: string | null = null;
  const alias = Object.keys(aliases)
    .filter((prefix) => spec.startsWith(prefix))
    .sort((a, b) => b.length - a.length)[0];
  if (alias) base = normalizePath(`${aliases[alias]}/${spec.slice(alias.length)}`);
  else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = normalizePath(`${fromFile.replace(/\/[^/]+$/, "")}/${spec}`);
  }
  if (!base) return null;
  if (exists(cwd, base) && /\.[a-z]+$/i.test(base)) return base;
  for (const ext of options.extensions ?? DEFAULT_EXTENSIONS) {
    if (exists(cwd, base + ext)) return base + ext;
    if (exists(cwd, `${base}/index${ext}`)) return `${base}/index${ext}`;
  }
  return null;
}

/** Every import specifier in a module or component source. */
export function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  for (const m of source.matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g))
    specs.push(m[1]!);
  for (const m of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) specs.push(m[1]!);
  return specs;
}

function readSource(cwd: string, file: string): string | null {
  const path = join(cwd, file);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Repo-relative paths of the data modules a template imports. */
export function dataImports(file: string, options: SourceOptions): string[] {
  const cwd = options.cwd ?? process.cwd();
  const follow = options.follow ?? ((f: string) => f.includes("/data/"));
  const shared = new Set(options.sharedFiles ?? []);
  const source = readSource(cwd, file);
  if (!source) return [];
  const out: string[] = [];
  for (const spec of importSpecifiers(source)) {
    const resolved = resolveImport(spec, file, options);
    if (!resolved || shared.has(resolved) || !follow(resolved)) continue;
    if (!out.includes(resolved)) out.push(resolved);
  }
  return out;
}

/** Body components a template imports (see `bodyComponents`). */
export function bodyImports(file: string, options: SourceOptions): string[] {
  if (!options.bodyComponents) return [];
  const cwd = options.cwd ?? process.cwd();
  const source = readSource(cwd, file);
  if (!source) return [];
  const out: string[] = [];
  for (const spec of importSpecifiers(source)) {
    const resolved = resolveImport(spec, file, options);
    if (resolved && options.bodyComponents.test(resolved) && !out.includes(resolved))
      out.push(resolved);
  }
  return out;
}

/**
 * The files whose history is this route's: its template, its content file
 * when the route is dynamic, and the data the template reads.
 */
export function revisionSourcesFor(pathname: string, options: SourceOptions = {}): string[] {
  const cwd = options.cwd ?? process.cwd();
  const pagesDir = options.pagesDir ?? "src/pages";
  const clean = pathname.replace(/\/+$/, "");

  let files: string[] | null = null;
  for (const route of options.routes ?? []) {
    const m = clean.match(route.pattern);
    if (m) {
      files = route.files(...m.slice(1));
      break;
    }
  }
  if (!files) {
    const base = clean === "" ? `${pagesDir}/index` : `${pagesDir}${clean}`;
    const template = [`${base}.astro`, `${base}/index.astro`, `${base}.md`, `${base}.mdx`].find(
      (p) => exists(cwd, p)
    );
    if (!template) return [];
    files = [template];
  }
  const template = files[0]!;
  const bodies = bodyImports(template, options);
  return [
    ...files,
    ...dataImports(template, options),
    ...bodies,
    ...bodies.flatMap((body) => dataImports(body, options)),
  ].filter((f, i, all) => exists(cwd, f) && all.indexOf(f) === i);
}
