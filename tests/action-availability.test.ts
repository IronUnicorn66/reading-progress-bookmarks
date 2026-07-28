import { describe, expect, it } from "vitest";

import { canUseReadingAction, shouldOpenStatusMenu } from "../src/action-availability";

describe("canUseReadingAction", () => {
  it("disables every action without a tracked view", () => {
    expect(canUseReadingAction("bookmark", { hasTracker: false, hasBookmark: true })).toBe(false);
    expect(canUseReadingAction("goToBookmark", { hasTracker: false, hasBookmark: true })).toBe(false);
    expect(canUseReadingAction("removeBookmark", { hasTracker: false, hasBookmark: true })).toBe(false);
    expect(canUseReadingAction("resetProgress", { hasTracker: false, hasBookmark: true })).toBe(false);
  });

  it("disables bookmark-dependent actions without a bookmark", () => {
    expect(canUseReadingAction("bookmark", { hasTracker: true, hasBookmark: false })).toBe(true);
    expect(canUseReadingAction("goToBookmark", { hasTracker: true, hasBookmark: false })).toBe(false);
    expect(canUseReadingAction("removeBookmark", { hasTracker: true, hasBookmark: false })).toBe(false);
    expect(canUseReadingAction("resetProgress", { hasTracker: true, hasBookmark: false })).toBe(true);
  });
});

describe("shouldOpenStatusMenu", () => {
  it("accepts Enter and Space for keyboard access", () => {
    expect(shouldOpenStatusMenu({ key: "Enter" })).toBe(true);
    expect(shouldOpenStatusMenu({ key: " " })).toBe(true);
    expect(shouldOpenStatusMenu({ key: "Escape" })).toBe(false);
  });
});
