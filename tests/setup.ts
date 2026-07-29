import { beforeEach, vi } from "vitest";

beforeEach(() => {
  const testWindow = new EventTarget();
  Object.assign(testWindow, {
    setTimeout: (callback: () => void, delay: number): number =>
      setTimeout(callback, delay) as unknown as number,
    clearTimeout: (handle: number): void =>
      clearTimeout(handle as unknown as ReturnType<typeof setTimeout>),
  });
  vi.stubGlobal("window", testWindow);
});
