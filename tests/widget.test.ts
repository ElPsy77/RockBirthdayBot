import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { buildBirthdayWidgetHtml } from "../src/domain/widget";

describe("buildBirthdayWidgetHtml", () => {
  it("produces valid Telegram Widget HTML under 4 KB compressed with no forbidden form elements", () => {
    const html = buildBirthdayWidgetHtml("Макжан");

    expect(html).not.toContain("\0");
    expect(html).not.toMatch(/<input\b|<select\b|<textarea\b/i);
    expect(html).toContain("window.TelegramWidget");
    expect(html).toContain(".request('bday:'");
    expect(html).toContain("--tg-theme-");
    expect(Buffer.byteLength(html, "utf8")).toBeLessThan(32768);
    expect(gzipSync(html, { level: 9 }).length).toBeLessThan(4096);
  });

  it("escapes user first name safely inside widget HTML", () => {
    const html = buildBirthdayWidgetHtml("Макс <script>");
    expect(html).toContain("Макс &lt;script&gt;");
    expect(html).not.toContain("<script>\"");
  });
});
