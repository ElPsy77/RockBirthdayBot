import { describe, expect, it } from "vitest";
import { fetchSheetData, upsertMemberBirthday } from "../src/clients/google-sheets";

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

describe("upsertMemberBirthday", () => {
  it("updates ONLY the row matching telegramId when the user already exists", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });

      if (method === "GET") {
        return new Response(
          JSON.stringify({
            values: [
              ["Другой", "@other", "01.01.2000", "111"],
              ["Иван", "@ivan_old", "10.05.2004", "555"],
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
    };

    const result = await upsertMemberBirthday(
      "sheet-123",
      "ya29.write-token",
      { name: "Иван Петров", username: "@ivan_new", dateFormatted: "15.04.2005", telegramId: 555 },
      mockFetch,
    );

    expect(result).toEqual({ action: "updated", rowNumber: 3 });
    expect(calls[1]?.method).toBe("PUT");
    expect(calls[1]?.url).toContain(encodeURIComponent("Именинники!A3:D3"));
    expect(calls[1]?.body).toEqual({
      values: [["Иван Петров", "@ivan_new", "15.04.2005", "555"]],
    });
  });

  it("appends a new row when telegramId is not yet in the sheet", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });

      if (method === "GET") {
        return new Response(JSON.stringify({ values: [["Другой", "@other", "01.01.2000", "111"]] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
    };

    const result = await upsertMemberBirthday(
      "sheet-123",
      "ya29.write-token",
      { name: "Новичок", username: "@novice", dateFormatted: "20.08.2007", telegramId: 999 },
      mockFetch,
    );

    expect(result).toEqual({ action: "appended" });
    expect(calls[1]?.method).toBe("POST");
    expect(calls[1]?.url).toContain(":append");
    expect(calls[1]?.body).toEqual({
      values: [["Новичок", "@novice", "20.08.2007", "999"]],
    });
  });
});
