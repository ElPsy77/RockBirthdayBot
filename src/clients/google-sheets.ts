import { parseBirthdayRows, type BirthdayEntry } from "../domain/birthdays";
import type { VerseEntry } from "../domain/formatter";

export interface SheetData {
  birthdays: BirthdayEntry[];
  verses: VerseEntry[];
  images: string[];
}

const DEFAULT_VERSE: VerseEntry = {
  greeting: "Пусть Господь обильно благословляет тебя в новом году жизни, даёт мир, радость и вдохновение!",
  verse: "Да благословит тебя Господь и сохранит тебя!",
  reference: "Числа 6:24",
};

interface BatchGetResponse {
  spreadsheetId?: string;
  valueRanges?: Array<{
    range?: string;
    values?: string[][];
  }>;
}

function parseVerses(rows: string[][]): VerseEntry[] {
  const verses: VerseEntry[] = [];
  for (const row of rows) {
    const greeting = row[0]?.trim() ?? "";
    const verse = row[1]?.trim() ?? "";
    const reference = row[2]?.trim() ?? "";
    if (!verse || !reference) continue;
    verses.push({
      greeting: greeting || DEFAULT_VERSE.greeting,
      verse,
      reference,
    });
  }
  return verses.length > 0 ? verses : [DEFAULT_VERSE];
}

function parseImages(rows: string[][]): string[] {
  const urls: string[] = [];
  for (const row of rows) {
    const raw = row[0]?.trim() ?? "";
    if (raw.startsWith("https://") || raw.startsWith("http://")) {
      urls.push(raw);
    }
  }
  return urls;
}

export async function fetchSheetData(
  spreadsheetId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SheetData> {
  const params = new URLSearchParams();
  params.append("ranges", "Именинники!A2:D");
  params.append("ranges", "Стихи!A2:C");
  params.append("ranges", "Картинки!A2:B");
  params.set("majorDimension", "ROWS");
  params.set("valueRenderOption", "FORMATTED_VALUE");

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`;

  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Sheets batchGet failed (${response.status}): ${errorText}`);
  }

  const json = (await response.json()) as BatchGetResponse;
  const ranges = json.valueRanges ?? [];

  const birthdayRows = ranges[0]?.values ?? [];
  const verseRows = ranges[1]?.values ?? [];
  const imageRows = ranges[2]?.values ?? [];

  return {
    birthdays: parseBirthdayRows(birthdayRows),
    verses: parseVerses(verseRows),
    images: parseImages(imageRows),
  };
}
