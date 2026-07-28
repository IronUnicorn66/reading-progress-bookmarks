export type ReadingAction =
  | "bookmark"
  | "goToBookmark"
  | "removeBookmark"
  | "resetProgress";

export interface ReadingActionContext {
  hasTracker: boolean;
  hasBookmark: boolean;
}

export function canUseReadingAction(
  action: ReadingAction,
  { hasTracker, hasBookmark }: ReadingActionContext,
): boolean {
  if (!hasTracker) return false;
  if (action === "goToBookmark" || action === "removeBookmark") return hasBookmark;
  return true;
}

export function shouldOpenStatusMenu(event: Pick<KeyboardEvent, "key">): boolean {
  return event.key === "Enter" || event.key === " ";
}
