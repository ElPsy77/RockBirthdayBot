import { describe, expect, it } from "vitest";
import {
  findTodaysBirthdays,
  formatAgeRu,
  getAlmatyDate,
  parseBirthdayRows,
  parseUserBirthdayInput,
  type BirthdayEntry,
} from "../src/domain/birthdays";

describe("getAlmatyDate", () => {
  it("converts 19:00 UTC to 00:00 next day in Asia/Almaty (UTC+5)", () => {
    const utcMs = Date.UTC(2026, 1, 27, 19, 0, 0); // 2026-02-27 19:00 UTC
    expect(getAlmatyDate(utcMs)).toEqual({ year: 2026, month: 2, day: 28 });
  });

  it("handles New Year rollover across UTC+5", () => {
    const utcMs = Date.UTC(2026, 11, 31, 19, 0, 0); // 2026-12-31 19:00 UTC
    expect(getAlmatyDate(utcMs)).toEqual({ year: 2027, month: 1, day: 1 });
  });
});

describe("parseBirthdayRows", () => {
  it("parses DD.MM.YYYY, D.M.YYYY, DD.MM, and YYYY-MM-DD formats", () => {
    const rows: string[][] = [
      ["Алексей", "@alexey", "15.04.2001", "111222333"],
      ["Мария", "maria_k", "5.4.1999", ""],
      ["Давид", "@@david_kz", "15.04"],
      ["Анна", "  ", "2000-02-29", "444555666"],
    ];

    const parsed = parseBirthdayRows(rows);

    expect(parsed).toEqual([
      { name: "Алексей", username: "@alexey", day: 15, month: 4, birthYear: 2001, telegramId: 111222333 },
      { name: "Мария", username: "@maria_k", day: 5, month: 4, birthYear: 1999, telegramId: undefined },
      { name: "Давид", username: "@david_kz", day: 15, month: 4, birthYear: undefined, telegramId: undefined },
      { name: "Анна", username: undefined, day: 29, month: 2, birthYear: 2000, telegramId: 444555666 },
    ]);
  });

  it("skips empty rows, missing names, and invalid dates without throwing", () => {
    const rows: string[][] = [
      [],
      ["", "@nobody", "10.05.2000"],
      ["Битая дата", "@bad", "32.13.2000"],
      ["Не дата", "@bad2", "завтра"],
      ["Олег", "@oleg", "01.01.1995", "not-a-number"],
    ];

    const parsed = parseBirthdayRows(rows);

    expect(parsed).toEqual([
      { name: "Олег", username: "@oleg", day: 1, month: 1, birthYear: 1995, telegramId: undefined },
    ]);
  });
});

describe("findTodaysBirthdays", () => {
  const entries: BirthdayEntry[] = [
    { name: "Алексей", username: "@alexey", day: 15, month: 4, birthYear: 2001 },
    { name: "Давид", day: 15, month: 4 },
    { name: "Анна", day: 29, month: 2, birthYear: 2000 },
  ];

  it("matches birthdays and computes age when birthYear is set", () => {
    const result = findTodaysBirthdays(entries, { year: 2026, month: 4, day: 15 });
    expect(result).toEqual([
      { name: "Алексей", username: "@alexey", day: 15, month: 4, birthYear: 2001, age: 25 },
      { name: "Давид", day: 15, month: 4, age: undefined },
    ]);
  });

  it("celebrates Feb 29 birthdays on Feb 28 in non-leap years", () => {
    const result = findTodaysBirthdays(entries, { year: 2026, month: 2, day: 28 });
    expect(result).toEqual([
      { name: "Анна", day: 29, month: 2, birthYear: 2000, age: 26 },
    ]);
  });

  it("celebrates Feb 29 birthdays on Feb 29 (not Feb 28) in leap years", () => {
    expect(findTodaysBirthdays(entries, { year: 2028, month: 2, day: 28 })).toEqual([]);
    expect(findTodaysBirthdays(entries, { year: 2028, month: 2, day: 29 })).toEqual([
      { name: "Анна", day: 29, month: 2, birthYear: 2000, age: 28 },
    ]);
  });
});

describe("formatAgeRu", () => {
  it("formats Russian declensions accurately", () => {
    expect(formatAgeRu(1)).toBe("1 год");
    expect(formatAgeRu(2)).toBe("2 года");
    expect(formatAgeRu(4)).toBe("4 года");
    expect(formatAgeRu(5)).toBe("5 лет");
    expect(formatAgeRu(11)).toBe("11 лет");
    expect(formatAgeRu(12)).toBe("12 лет");
    expect(formatAgeRu(14)).toBe("14 лет");
    expect(formatAgeRu(21)).toBe("21 год");
    expect(formatAgeRu(22)).toBe("22 года");
    expect(formatAgeRu(25)).toBe("25 лет");
    expect(formatAgeRu(30)).toBe("30 лет");
  });
});

describe("parseUserBirthdayInput", () => {
  it("accepts valid DD.MM.YYYY and DD.MM formats", () => {
    expect(parseUserBirthdayInput("15.04.2005", 2026)).toBe("15.04.2005");
    expect(parseUserBirthdayInput("5.4.2001", 2026)).toBe("05.04.2001");
    expect(parseUserBirthdayInput("09.07", 2026)).toBe("09.07");
  });

  it("rejects invalid dates and implausible birth years like current year 2026", () => {
    expect(parseUserBirthdayInput("31.02.2005", 2026)).toBeNull();
    expect(parseUserBirthdayInput("09.07.2026", 2026)).toBeNull();
    expect(parseUserBirthdayInput("15.04.1900", 2026)).toBeNull();
    expect(parseUserBirthdayInput("привет", 2026)).toBeNull();
  });
});
