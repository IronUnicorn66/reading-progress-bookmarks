export type PluginTimerHandle = number;

export function setPluginTimeout(callback: () => void, delay: number): PluginTimerHandle {
  return window.setTimeout(callback, delay);
}

export function clearPluginTimeout(handle: PluginTimerHandle): void {
  window.clearTimeout(handle);
}
