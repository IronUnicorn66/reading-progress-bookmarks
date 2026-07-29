import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");

describe("community review release guard", () => {
  it("uses Node's built-in module list without the deprecated package", () => {
    const packageJson = JSON.parse(read("package.json")) as {
      devDependencies?: Record<string, string>;
    };

    expect(packageJson.devDependencies?.["builtin-modules"]).toBeUndefined();
    expect(read("esbuild.config.mjs")).toContain('from "node:module"');
  });

  it("uses window-scoped timers for pop-out compatibility", () => {
    for (const path of ["src/store.ts", "src/workspace-coordinator.ts"]) {
      expect(read(path)).not.toMatch(/(^|[^.\w])(setTimeout|clearTimeout)\(/m);
    }
    expect(read("src/timers.ts")).toContain("window.setTimeout(");
    expect(read("src/timers.ts")).toContain("window.clearTimeout(");
  });

  it("provides searchable settings without deprecated component methods", () => {
    const settings = read("src/settings.ts");

    expect(settings).toContain("getSettingDefinitions()");
    expect(settings).not.toContain(".setDynamicTooltip(");
    expect(settings).not.toContain(".setWarning(");
  });

  it("does not rely on important CSS overrides", () => {
    expect(read("styles.css")).not.toContain("!important");
  });

  it("keeps release version metadata aligned", () => {
    const packageJson = JSON.parse(read("package.json")) as { version: string };
    const manifest = JSON.parse(read("manifest.json")) as {
      version: string;
      minAppVersion: string;
    };
    const versions = JSON.parse(read("versions.json")) as Record<string, string>;

    expect(packageJson.version).toBe(manifest.version);
    expect(versions[manifest.version]).toBe(manifest.minAppVersion);
  });

  it("uses absolute language links and leads with usage instructions", () => {
    const english = read("README.md");
    const chinese = read("README.zh-CN.md");

    expect(english).toContain(
      "https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/README.zh-CN.md",
    );
    expect(chinese).toContain(
      "https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/README.md",
    );
    expect(english.indexOf("## Quick start")).toBeLessThan(
      english.indexOf("## Compatibility"),
    );
    expect(chinese.indexOf("## 快速开始")).toBeLessThan(
      chinese.indexOf("## 兼容性"),
    );
  });

  it("publishes the usage media referenced by both readmes", () => {
    const english = read("README.md");
    const chinese = read("README.zh-CN.md");
    const media = ["reading-progress.png", "restore-progress.gif", "commands.png"];

    for (const file of media) {
      const url = `https://raw.githubusercontent.com/IronUnicorn66/reading-progress-bookmarks/main/media/${file}`;
      expect(existsSync(resolve(root, "media", file))).toBe(true);
      expect(english).toContain(url);
      expect(chinese).toContain(url);
    }
  });
});
