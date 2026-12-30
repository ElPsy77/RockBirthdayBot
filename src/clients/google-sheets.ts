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

export interface UpsertMemberInput {
  name: string;
  username?: string;
  dateFormatted: string;
  telegramId: number;
}

export async function upsertMemberBirthday(
  spreadsheetId: string,
  accessToken: string,
  entry: UpsertMemberInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ action: "updated"; rowNumber: number } | { action: "appended" }> {
  const encodedId = encodeURIComponent(spreadsheetId);
  const readRange = encodeURIComponent("Именинники!A2:D");
  const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${readRange}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;

  const readRes = await fetchImpl(readUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  if (!readRes.ok) {
    throw new Error(`Google Sheets read failed (${readRes.status}): ${await readRes.text()}`);
  }

  const readJson = (await readRes.json()) as { values?: string[][] };
  const rows = readJson.values ?? [];
  const targetIdStr = String(entry.telegramId);
  const normalizedUsername = entry.username?.trim()
    ? `@${entry.username.trim().replace(/^@+/, "")}`
    : "";
  const rowPayload = [[entry.name.trim(), normalizedUsername, entry.dateFormatted, targetIdStr]];

  // Find ONLY the row owned by this exact telegramId
  const existingIdx = rows.findIndex((row) => (row[3]?.trim() ?? "") === targetIdStr);

  if (existingIdx !== -1) {
    const rowNumber = existingIdx + 2; // A2 is index 0
    const updateRange = encodeURIComponent(`Именинники!A${rowNumber}:D${rowNumber}`);
    const updateUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${updateRange}?valueInputOption=USER_ENTERED`;
    const putRes = await fetchImpl(updateUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: rowPayload }),
    });
    if (!putRes.ok) {
      throw new Error(`Google Sheets update failed (${putRes.status}): ${await putRes.text()}`);
    }
    return { action: "updated", rowNumber };
  }

  const appendRange = encodeURIComponent("Именинники!A:D");
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${appendRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
  const postRes = await fetchImpl(appendUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values: rowPayload }),
  });
  if (!postRes.ok) {
    throw new Error(`Google Sheets append failed (${postRes.status}): ${await postRes.text()}`);
  }
  return { action: "appended" };
}
