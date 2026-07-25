import type { OpenAction } from "./model";

export interface OpenContext {
  state?: Record<string, unknown>;
  eState?: Record<string, unknown>;
}

export type RestoreDecision = OpenAction;

export interface LeafCandidate {
  id: string;
  path: string | null;
  detached: boolean;
}

export function detectDeepLink(viewState: OpenContext): boolean {
  return hasSubpath(viewState.state)
    || hasSubpath(viewState.eState)
    || hasRecognizableFragment(viewState.state)
    || hasRecognizableFragment(viewState.eState)
    || hasNamedTarget(viewState.state)
    || hasNamedTarget(viewState.eState);
}

export function selectReusableLeaf(
  currentLeafId: string,
  path: string,
  leaves: readonly LeafCandidate[],
): string | null {
  return leaves.find((leaf) => (
    leaf.id !== currentLeafId
    && leaf.path === path
    && !leaf.detached
  ))?.id ?? null;
}

function hasSubpath(state: Record<string, unknown> | undefined): boolean {
  if (!state || !("subpath" in state)) return false;
  const subpath = state.subpath;
  if (typeof subpath === "string") return subpath.trim().length > 0;
  return subpath !== null && subpath !== undefined;
}

function hasRecognizableFragment(state: Record<string, unknown> | undefined): boolean {
  if (!state) return false;
  for (const value of Object.values(state)) {
    if (typeof value !== "string") continue;
    if (/#page=\d+(?:&|$)/i.test(value)) return true;
    if (/#[^#\s]+$/.test(value)) return true;
  }
  return false;
}

function hasNamedTarget(state: Record<string, unknown> | undefined): boolean {
  if (!state) return false;
  for (const [key, value] of Object.entries(state)) {
    if (!/^(?:heading|block|blockId)$/i.test(key)) continue;
    if (typeof value === "string") return value.trim().length > 0;
    return value !== null && value !== undefined;
  }
  return false;
}
