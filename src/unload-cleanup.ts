export interface UnloadCleanup {
  stopCoordinator(): Promise<void>;
  destroyStatusBar(): void;
  destroyStore(): Promise<void>;
}

export interface UnloadFailure {
  phase: "协调器" | "状态栏" | "存储";
  error: unknown;
}

export async function cleanupReadingProgressPlugin(cleanup: UnloadCleanup): Promise<UnloadFailure[]> {
  const failures: UnloadFailure[] = [];

  try {
    await cleanup.stopCoordinator();
  } catch (error) {
    failures.push({ phase: "协调器", error });
  } finally {
    try {
      cleanup.destroyStatusBar();
    } catch (error) {
      failures.push({ phase: "状态栏", error });
    } finally {
      try {
        await cleanup.destroyStore();
      } catch (error) {
        failures.push({ phase: "存储", error });
      }
    }
  }

  return failures;
}
