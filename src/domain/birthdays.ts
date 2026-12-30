export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export interface BirthdayEntry {
  name: string;
  username?: string;
  day: number;
  month: number;
  birthYear?: number;
  telegramId?: number;
}

export interface MatchedBirthday extends BirthdayEntry {
  age?: number;
}

const ALMATY_OFFSET_MS = 5 * 60 * 60 * 1000;

export function getAlmatyDate(utcTimestampMs: number): CalendarDate {
  const shifted = new Date(utcTimestampMs + ALMATY_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(month: number, year?: number): number {
  if (month === 2) {
    if (year === undefined) return 29;
    return isLeapYear(year) ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

function parseDateCell(raw: string): { day: number; month: number; birthYear?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month, year)) {
      return null;
    }
    return { day, month, birthYear: year };
  }

  // DD.MM.YYYY or D.M.YYYY or DD.MM or D.M (also accepts "/" separator)
  const dmyMatch = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(trimmed);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const birthYear = dmyMatch[3] ? Number(dmyMatch[3]) : undefined;
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month, birthYear)) {
      return null;
    }
    return { day, month, birthYear };
  }

  return null;
}

function normalizeUsername(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^@+/, "");
  if (!cleaned) return undefined;
  return `@${cleaned}`;
}

function parseTelegramId(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseBirthdayRows(rows: string[][]): BirthdayEntry[] {
  const entries: BirthdayEntry[] = [];

  for (const row of rows) {
    const name = row[0]?.trim() ?? "";
    const dateRaw = row[2]?.trim() ?? "";
    if (!name || !dateRaw) continue;

    const parsedDate = parseDateCell(dateRaw);
    if (!parsedDate) continue;

    entries.push({
      name,
      username: normalizeUsername(row[1]),
      day: parsedDate.day,
      month: parsedDate.month,
      birthYear: parsedDate.birthYear,
      telegramId: parseTelegramId(row[3]),
    });
  }

  return entries;
}

export function findTodaysBirthdays(
  entries: BirthdayEntry[],
  today: CalendarDate,
): MatchedBirthday[] {
  const leap = isLeapYear(today.year);

  return entries
    .filter((entry) => {
      if (entry.month === today.month && entry.day === today.day) {
        return true;
      }
      // Celebrate Feb 29 birthdays on Feb 28 in non-leap years
      if (!leap && entry.month === 2 && entry.day === 29 && today.month === 2 && today.day === 28) {
        return true;
      }
      return false;
    })
    .map((entry) => {
      const age =
        entry.birthYear !== undefined && today.year >= entry.birthYear
          ? today.year - entry.birthYear
          : undefined;
      return { ...entry, age };
    });
}

export function formatAgeRu(age: number): string {
  const mod100 = Math.abs(age) % 100;
  const mod10 = mod100 % 10;

  if (mod100 >= 11 && mod100 <= 14) {
    return `${age} лет`;
  }
  if (mod10 === 1) {
    return `${age} год`;
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return `${age} года`;
  }
  return `${age} лет`;
}

export function parseUserBirthdayInput(raw: string, currentYear: number): string | null {
  const parsed = parseDateCell(raw);
  if (!parsed) return null;

  const dd = String(parsed.day).padStart(2, "0");
  const mm = String(parsed.month).padStart(2, "0");

  if (parsed.birthYear !== undefined) {
    if (parsed.birthYear < 1940 || parsed.birthYear > currentYear - 5) {
      return null;
    }
    return `${dd}.${mm}.${parsed.birthYear}`;
  }

  return `${dd}.${mm}`;
}
