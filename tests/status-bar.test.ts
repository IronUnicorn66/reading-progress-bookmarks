import { describe, expect, it } from "vitest";
import { getMessages } from "../src/i18n";
import { formatReadingStatus } from "../src/status-format";

describe("formatReadingStatus", () => {
  it("formats markdown status and bookmark line", () => {
    expect(formatReadingStatus({
      kind: "markdown",
      progress: 0.42,
      scrollTop: 100,
      line: 128,
      totalLines: 500,
      updatedAt: 2,
      fileMtime: 1,
    }, {
      kind: "markdown",
      progress: 0.3,
      scrollTop: 80,
      line: 96,
      totalLines: 500,
      updatedAt: 2,
      createdAt: 2,
      fileMtime: 1,
    })).toBe("MD 42% · 128/500 行 · 书签 96 行");
  });

  it("uses Chinese loading text while document geometry is unavailable", () => {
    expect(formatReadingStatus({
      kind: "markdown",
      progress: 0,
      scrollTop: 0,
      updatedAt: 2,
      fileMtime: 1,
    })).toBe("MD 0% · 行号加载中");
    expect(formatReadingStatus({
      kind: "pdf",
      progress: 1,
      scrollTop: 0,
      updatedAt: 2,
      fileMtime: 1,
    })).toBe("PDF 100% · 页码加载中");
  });

  it("formats pdf status and bookmark page", () => {
    expect(formatReadingStatus({
      kind: "pdf",
      progress: 0.42,
      scrollTop: 100,
      page: 12,
      totalPages: 80,
      updatedAt: 2,
      fileMtime: 1,
    }, undefined)).toBe("PDF 42% · 12/80 页");
  });

  it("formats status text in English", () => {
    expect(formatReadingStatus({
      kind: "pdf",
      progress: 0.42,
      scrollTop: 100,
      page: 12,
      totalPages: 80,
      updatedAt: 2,
      fileMtime: 1,
    }, undefined, getMessages("en"))).toBe("PDF 42% · 12/80 pages");
  });
});
