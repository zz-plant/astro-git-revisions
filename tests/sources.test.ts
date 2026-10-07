import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  importSpecifiers,
  resolveImport,
  revisionSourcesFor,
  type SourceOptions,
} from "../src/sources.ts";

/** A small site: pages, a body component, data modules, shared data. */
function site(): string {
  const cwd = mkdtempSync(join(tmpdir(), "agr-"));
  const write = (file: string, text: string) => {
    mkdirSync(join(cwd, file.replace(/\/[^/]+$/, "")), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  write(
    "src/pages/index.astro",
    `---\nimport HomePage from "@components/HomePage.astro";\n---\n<HomePage />`
  );
  write(
    "src/components/HomePage.astro",
    `---\nimport { home } from "@data/homeContent";\nimport { nav } from "@data/navigation";\n---`
  );
  write(
    "src/pages/about.astro",
    `---\nimport { about } from "../data/content/about";\nimport { nav } from "@data/navigation";\nimport x from "some-package";\n---`
  );
  write("src/pages/work/index.astro", `---\nimport { studies } from "@data/content/work.ts";\n---`);
  write("src/pages/work/[slug].astro", `---\nimport { getCollection } from "astro:content";\n---`);
  write("src/content/work/one.md", `---\ntitle: One\n---`);
  write("src/data/homeContent.ts", "export const home = 1;");
  write("src/data/navigation.ts", "export const nav = 1;");
  write("src/data/content/about.ts", "export const about = 1;");
  write("src/data/content/work.ts", "export const studies = 1;");
  return cwd;
}

const options = (cwd: string): SourceOptions => ({
  cwd,
  aliases: { "@data/": "src/data/", "@components/": "src/components/" },
  sharedFiles: ["src/data/navigation.ts"],
  bodyComponents: /src\/components\/[A-Za-z]+Page\.astro$/,
  routes: [
    {
      pattern: /^\/work\/([^/]+)$/,
      files: (slug) => ["src/pages/work/[slug].astro", `src/content/work/${slug}.md`],
    },
  ],
});

describe("import specifiers", () => {
  test("finds static and dynamic imports", () => {
    const src = `import a from "./a";\nimport { b } from '@data/b';\nimport "./side";\nconst c = await import("../c");\n// import "not-this"`;
    expect(importSpecifiers(src)).toEqual(["./a", "@data/b", "./side", "../c"]);
  });
});

describe("resolving", () => {
  test("aliases and relative paths resolve to repo-relative files, with extensions tried", () => {
    const cwd = site();
    const o = options(cwd);
    expect(resolveImport("@data/homeContent", "src/components/HomePage.astro", o)).toBe(
      "src/data/homeContent.ts"
    );
    expect(resolveImport("../data/content/about", "src/pages/about.astro", o)).toBe(
      "src/data/content/about.ts"
    );
    expect(resolveImport("@data/content/work.ts", "src/pages/work/index.astro", o)).toBe(
      "src/data/content/work.ts"
    );
    expect(resolveImport("some-package", "src/pages/about.astro", o)).toBeNull();
    expect(resolveImport("@data/missing", "src/pages/about.astro", o)).toBeNull();
  });
});

describe("sources for a route", () => {
  test("a static page: its template and the data it imports, minus shared files", () => {
    const cwd = site();
    expect(revisionSourcesFor("/about/", options(cwd))).toEqual([
      "src/pages/about.astro",
      "src/data/content/about.ts",
    ]);
    expect(revisionSourcesFor("/work/", options(cwd))).toEqual([
      "src/pages/work/index.astro",
      "src/data/content/work.ts",
    ]);
  });

  test("a body component is a source and its own data imports are followed", () => {
    const cwd = site();
    expect(revisionSourcesFor("/", options(cwd))).toEqual([
      "src/pages/index.astro",
      "src/components/HomePage.astro",
      "src/data/homeContent.ts",
    ]);
  });

  test("a dynamic route takes its template and its content file", () => {
    const cwd = site();
    expect(revisionSourcesFor("/work/one/", options(cwd))).toEqual([
      "src/pages/work/[slug].astro",
      "src/content/work/one.md",
    ]);
    // A content file that does not exist is dropped rather than dated.
    expect(revisionSourcesFor("/work/missing/", options(cwd))).toEqual([
      "src/pages/work/[slug].astro",
    ]);
  });

  test("an unknown route has no sources", () => {
    expect(revisionSourcesFor("/nowhere/", options(site()))).toEqual([]);
  });
});
