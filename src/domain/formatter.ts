import { formatAgeRu, type MatchedBirthday } from "./birthdays";

export interface VerseEntry {
  greeting: string;
  verse: string;
  reference: string;
}

export interface InputRichMessageMedia {
  id: string;
  media: {
    type: "photo";
    media: string;
  };
}

export interface InputRichMessage {
  html: string;
  media?: InputRichMessageMedia[];
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
  style?: "primary" | "success" | "danger";
  icon_custom_emoji_id?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

const MAX_TELEGRAM_CAPTION_LENGTH = 1024;

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatPersonTitle(person: MatchedBirthday): string {
  const safeName = escapeHtml(person.name);
  if (person.username) {
    return `${safeName} (${escapeHtml(person.username)})`;
  }
  if (person.telegramId !== undefined) {
    return `<a href="tg://user?id=${person.telegramId}">${safeName}</a>`;
  }
  return safeName;
}

export function buildBirthdayCaption(person: MatchedBirthday, verse: VerseEntry): string {
  const title = formatPersonTitle(person);
  const ageLine =
    person.age !== undefined
      ? `\nСегодня тебе исполняется <b>${escapeHtml(formatAgeRu(person.age))}</b>!`
      : "";

  const header = `🎉 <b>С Днём Рождения, ${title}!</b> 🎂${ageLine}`;
  const safeRef = escapeHtml(verse.reference);
  const safeGreeting = escapeHtml(verse.greeting);
  const safeVerse = escapeHtml(verse.verse);

  const buildFull = (g: string, v: string): string =>
    `${header}\n\n${g}\n\n<blockquote>📖 «${v}»\n— <i>${safeRef}</i></blockquote>`;

  const full = buildFull(safeGreeting, safeVerse);
  if (full.length <= MAX_TELEGRAM_CAPTION_LENGTH) {
    return full;
  }

  // Safely fit within Telegram's 1024-char sendPhoto caption limit
  const overhead = buildFull("", "").length + 2; // room for two ellipses
  const budget = Math.max(40, MAX_TELEGRAM_CAPTION_LENGTH - overhead);
  const greetingBudget = Math.floor(budget * 0.45);
  const verseBudget = budget - greetingBudget;

  const trimmedGreeting =
    safeGreeting.length > greetingBudget
      ? `${safeGreeting.slice(0, Math.max(0, greetingBudget - 1))}…`
      : safeGreeting;
  const trimmedVerse =
    safeVerse.length > verseBudget
      ? `${safeVerse.slice(0, Math.max(0, verseBudget - 1))}…`
      : safeVerse;

  return buildFull(trimmedGreeting, trimmedVerse).slice(0, MAX_TELEGRAM_CAPTION_LENGTH);
}

export function buildRichBirthdayMessage(
  person: MatchedBirthday,
  verse: VerseEntry,
  options: { photoUrl?: string; groupName?: string } = {},
): InputRichMessage {
  const title = formatPersonTitle(person);
  const groupName = escapeHtml(options.groupName?.trim() || "Церковь Rock");

  const blocks: string[] = [];
  blocks.push(`<h1>🎉 С Днём Рождения, ${title}!</h1>`);

  if (options.photoUrl) {
    blocks.push('<img src="tg://photo?id=card">');
  }

  if (person.age !== undefined) {
    blocks.push(`<p>🎂 Сегодня тебе исполняется <b>${escapeHtml(formatAgeRu(person.age))}</b>!</p>`);
  }

  blocks.push(`<p>${escapeHtml(verse.greeting)} 💛</p>`);
  blocks.push("<hr>");
  blocks.push(
    `<blockquote>📖 «${escapeHtml(verse.verse)}» — <i>${escapeHtml(verse.reference)}</i></blockquote>`,
  );
  blocks.push(`<footer>${groupName}</footer>`);

  const result: InputRichMessage = {
    html: blocks.join("\n"),
  };

  if (options.photoUrl) {
    result.media = [
      {
        id: "card",
        media: {
          type: "photo",
          media: options.photoUrl,
        },
      },
    ];
  }

  return result;
}

export function buildCongratsKeyboard(
  congratsKey: string,
  count: number,
  customEmojiId?: string,
): InlineKeyboardMarkup {
  const button: InlineKeyboardButton = {
    text: `🎉 Поздравить (${count})`,
    callback_data: `congrats:${congratsKey}`,
    style: "success",
  };

  if (customEmojiId?.trim()) {
    button.icon_custom_emoji_id = customEmojiId.trim();
  }

  return {
    inline_keyboard: [[button]],
  };
}
