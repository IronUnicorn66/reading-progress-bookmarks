import { afterEach, describe, expect, it, vi } from "vitest";

import { clearPluginTimeout, setPluginTimeout } from "../src/timers";

describe("plugin timers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the current window timer host", () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    const handle = setPluginTimeout(callback, 10);

    vi.advanceTimersByTime(10);
    expect(callback).toHaveBeenCalledOnce();

    clearPluginTimeout(handle);
  });
});
