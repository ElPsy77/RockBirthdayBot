import { describe, expect, it } from "vitest";
import { fetchSheetData } from "../src/clients/google-sheets";

describe("fetchSheetData", () => {
  it("fetches all 3 sheets in a single values:batchGet request and parses them", async () => {
    let capturedUrl = "";
    let capturedAuth = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedAuth = new Headers(init?.headers).get("Authorization") ?? "";
      return new Response(
        JSON.stringify({
          spreadsheetId: "sheet-123",
          valueRanges: [
            {
              range: "Именинники!A2:D",
              values: [["Алексей", "@alexey", "15.04.2001", "111222333"]],
            },
            {
              range: "Стихи!A2:C",
              values: [["С Днём Рождения!", "Да благословит тебя Господь!", "Числа 6:24"]],
            },
            {
              range: "Картинки!A2:B",
              values: [
                ["https://example.com/card1.jpg", "Открытка 1"],
                ["not-a-url", "Битая"],
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const data = await fetchSheetData("sheet-123", "ya29.token", mockFetch);

    expect(capturedAuth).toBe("Bearer ya29.token");
    expect(capturedUrl).toContain("https://sheets.googleapis.com/v4/spreadsheets/sheet-123/values:batchGet");
    expect(capturedUrl).toContain("majorDimension=ROWS");
    expect(capturedUrl).toContain("valueRenderOption=FORMATTED_VALUE");
    expect(data.birthdays).toHaveLength(1);
    expect(data.birthdays[0]?.name).toBe("Алексей");
    expect(data.birthdays[0]?.telegramId).toBe(111222333);
    expect(data.verses).toEqual([
      {
        greeting: "С Днём Рождения!",
        verse: "Да благословит тебя Господь!",
        reference: "Числа 6:24",
      },
    ]);
    expect(data.images).toEqual(["https://example.com/card1.jpg"]);
  });

  it("provides a default Bible verse if the Verses tab is empty", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          spreadsheetId: "sheet-123",
          valueRanges: [{ values: [] }, { values: [] }, { values: [] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const data = await fetchSheetData("sheet-123", "ya29.token", mockFetch);
    expect(data.verses.length).toBeGreaterThanOrEqual(1);
    expect(data.verses[0]?.reference).toBeTruthy();
  });
});
