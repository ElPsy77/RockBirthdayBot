import { describe, expect, it } from "vitest";
import {
  buildBirthdayCaption,
  buildCongratsKeyboard,
  buildRichBirthdayMessage,
  escapeHtml,
  type VerseEntry,
} from "../src/domain/formatter";

const sampleVerse: VerseEntry = {
  greeting: "Пусть Господь обильно благословляет тебя в новом году жизни!",
  verse: "Да благословит тебя Господь и сохранит тебя!",
  reference: "Числа 6:24",
};

describe("escapeHtml", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml("A & <B> > C")).toBe("A &amp; &lt;B&gt; &gt; C");
  });
});

describe("buildBirthdayCaption", () => {
  it("formats HTML caption with username, age, greeting, and Bible verse blockquote", () => {
    const caption = buildBirthdayCaption(
      { name: "Алексей", username: "@alexey", day: 15, month: 4, birthYear: 2001, age: 25 },
      sampleVerse,
    );

    expect(caption).toContain("<b>С Днём Рождения, Алексей (@alexey)!</b>");
    expect(caption).toContain("Сегодня тебе исполняется <b>25 лет</b>!");
    expect(caption).toContain(sampleVerse.greeting);
    expect(caption).toContain("<blockquote>📖 «Да благословит тебя Господь и сохранит тебя!»\n— <i>Числа 6:24</i></blockquote>");
    expect(caption.length).toBeLessThanOrEqual(1024);
  });

  it("omits username and age cleanly when absent and escapes special characters", () => {
    const caption = buildBirthdayCaption(
      { name: "Иван <Рок & Ко>", day: 15, month: 4 },
      sampleVerse,
    );

    expect(caption).toContain("<b>С Днём Рождения, Иван &lt;Рок &amp; Ко&gt;!</b>");
    expect(caption).not.toContain("исполняется");
    expect(caption).not.toContain("()");
  });

  it("uses clickable tg://user?id mention when username is missing but telegramId is present", () => {
    const caption = buildBirthdayCaption(
      { name: "Мандро Анфиса", day: 9, month: 7, telegramId: 622133818, age: 20 },
      sampleVerse,
    );
    expect(caption).toContain('<a href="tg://user?id=622133818">Мандро Анфиса</a>');
  });

  it("truncates safely within Telegram 1024-character photo caption limit", () => {
    const longVerse: VerseEntry = {
      greeting: "А".repeat(600),
      verse: "Б".repeat(600),
      reference: "Псалом 118",
    };

    const caption = buildBirthdayCaption(
      { name: "Алексей", username: "@alexey", day: 15, month: 4, age: 25 },
      longVerse,
    );

    expect(caption.length).toBeLessThanOrEqual(1024);
  });
});

describe("buildRichBirthdayMessage", () => {
  it("builds Bot API 10.2 InputRichMessage with heading, embedded photo, divider, blockquote, and footer", () => {
    const rich = buildRichBirthdayMessage(
      { name: "Алексей", username: "@alexey", day: 15, month: 4, age: 25 },
      sampleVerse,
      { photoUrl: "https://example.com/card.jpg", groupName: "Церковь Rock" },
    );

    expect(rich.html).toContain("<h1>🎉 С Днём Рождения, Алексей (@alexey)!</h1>");
    expect(rich.html).toContain('<img src="tg://photo?id=card">');
    expect(rich.html).toContain("<hr>");
    expect(rich.html).toContain("<blockquote>");
    expect(rich.html).toContain("<footer>Церковь Rock</footer>");
    expect(rich.media).toEqual([
      {
        id: "card",
        media: {
          type: "photo",
          media: "https://example.com/card.jpg",
        },
      },
    ]);
  });

  it("omits media array and img tag when photoUrl is absent", () => {
    const rich = buildRichBirthdayMessage(
      { name: "Давид", day: 15, month: 4 },
      sampleVerse,
      { groupName: "Церковь Rock" },
    );

    expect(rich.html).not.toContain("<img");
    expect(rich.media).toBeUndefined();
  });
});

describe("buildCongratsKeyboard", () => {
  it("creates Bot API 9.4 colored success inline button with counter and optional custom emoji", () => {
    const kb = buildCongratsKeyboard("2026-04-15:0", 3, "5310169226856644648");

    expect(kb).toEqual({
      inline_keyboard: [
        [
          {
            text: "🎉 Поздравить (3)",
            callback_data: "congrats:2026-04-15:0",
            style: "success",
            icon_custom_emoji_id: "5310169226856644648",
          },
        ],
      ],
    });
  });

  it("omits icon_custom_emoji_id when not configured", () => {
    const kb = buildCongratsKeyboard("2026-04-15:0", 0);
    expect(kb.inline_keyboard[0]?.[0]).toEqual({
      text: "🎉 Поздравить (0)",
      callback_data: "congrats:2026-04-15:0",
      style: "success",
    });
  });
});
