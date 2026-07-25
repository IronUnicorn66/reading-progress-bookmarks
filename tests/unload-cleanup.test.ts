import { describe, expect, it, vi } from "vitest";

import { cleanupReadingProgressPlugin } from "../src/unload-cleanup";

describe("cleanupReadingProgressPlugin", () => {
  it("continues through every cleanup phase after a coordinator failure", async () => {
    const events: string[] = [];
    const coordinator = vi.fn(async () => {
      events.push("coordinator");
      throw new Error("first save failed");
    });
    const statusBar = vi.fn(() => events.push("statusBar"));
    const store = vi.fn(async () => { events.push("store"); });

    const failures = await cleanupReadingProgressPlugin({
      stopCoordinator: coordinator,
      destroyStatusBar: statusBar,
      destroyStore: store,
    });

    expect(events).toEqual(["coordinator", "statusBar", "store"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.phase).toBe("协调器");
  });
});
