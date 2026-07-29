import { readFileSync } from "node:fs";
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

  it("keeps all release version metadata at 1.0.0", () => {
    const packageJson = JSON.parse(read("package.json")) as { version: string };
    const manifest = JSON.parse(read("manifest.json")) as {
      version: string;
      minAppVersion: string;
    };
    const versions = JSON.parse(read("versions.json")) as Record<string, string>;

    expect(packageJson.version).toBe("1.0.0");
    expect(manifest.version).toBe("1.0.0");
    expect(versions["1.0.0"]).toBe(manifest.minAppVersion);
  });
});
