import { describe, expect, it } from "vitest";

import { getMessages } from "../src/i18n";

describe("getMessages", () => {
  it("uses Simplified Chinese for Chinese locales", () => {
    expect(getMessages("zh-cn").commandSetBookmark).toBe("添加或更新当前位置书签");
  });

  it("uses English for all other locales", () => {
    expect(getMessages("en").commandSetBookmark).toBe("Add or update bookmark at current position");
    expect(getMessages("de").statusLineLoading).toBe("line loading");
  });
});
