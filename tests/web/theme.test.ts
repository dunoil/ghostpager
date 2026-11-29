import { describe, expect, it } from "vitest";
import { parseTheme, resolveTheme, toggleTheme } from "../../src/web/theme.ts";

describe("theme (R7.3)", () => {
  it("defaults to the OS preference", () => {
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme(undefined, false)).toBe("light");
  });

  it("lets a stored choice win over the OS preference", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("ignores junk in storage", () => {
    expect(parseTheme("blue")).toBe(null);
    expect(resolveTheme("blue", true)).toBe("dark");
  });

  it("toggles between light and dark", () => {
    expect(toggleTheme("dark")).toBe("light");
    expect(toggleTheme("light")).toBe("dark");
  });
});
