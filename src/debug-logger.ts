import type { Stat } from "obsidian";

const DEFAULT_MAX_BYTES = 512 * 1024;

export interface DebugLogBackend {
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<Stat | null>;
  write(path: string, data: string): Promise<void>;
  append(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
}

export class LocalDebugLogger {
  private enabled: boolean;
  private queue: Promise<void> = Promise.resolve();
  private readonly sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  constructor(
    private readonly backend: DebugLogBackend,
    private readonly path: string,
    enabled: boolean,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {
    this.enabled = enabled;
  }

  getPath(): string {
    return this.path;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  log(event: string, details: Record<string, unknown> = {}): void {
    if (!this.enabled) return;
    const line = `${JSON.stringify({
      timestamp: new Date().toISOString(),
      sessionId: this.sessionId,
      event,
      ...details,
    })}\n`;
    this.queue = this.queue
      .then(() => this.writeLine(line))
      .catch((error: unknown) => {
        console.error("阅读进度调试日志写入失败", error);
      });
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  async clear(): Promise<void> {
    this.queue = this.queue.then(async () => {
      const backupPath = `${this.path}.1`;
      if (await this.backend.exists(this.path)) await this.backend.remove(this.path);
      if (await this.backend.exists(backupPath)) await this.backend.remove(backupPath);
    });
    await this.queue;
  }

  private async writeLine(line: string): Promise<void> {
    const exists = await this.backend.exists(this.path);
    if (!exists) {
      await this.backend.write(this.path, line);
      return;
    }

    const currentSize = (await this.backend.stat(this.path))?.size ?? 0;
    const lineSize = new TextEncoder().encode(line).byteLength;
    if (currentSize + lineSize > this.maxBytes) await this.rotate();
    await this.backend.append(this.path, line);
  }

  private async rotate(): Promise<void> {
    const backupPath = `${this.path}.1`;
    if (await this.backend.exists(backupPath)) await this.backend.remove(backupPath);
    if (await this.backend.exists(this.path)) await this.backend.rename(this.path, backupPath);
  }
}
