import { describe, expect, it } from "vitest";
import {
  isGroupMember,
  sendBirthdayCard,
  sendEphemeralWelcome,
  setBirthdayReaction,
  setMemberBirthdayTag,
} from "../src/clients/telegram";
import { buildCongratsKeyboard } from "../src/domain/formatter";

describe("sendBirthdayCard", () => {
  const richMessage = {
    html: "<h1>🎉 С Днём Рождения!</h1>",
    media: [{ id: "card", media: { type: "photo" as const, media: "https://example.com/card.jpg" } }],
  };
  const replyMarkup = buildCongratsKeyboard("2026-04-15:0", 0);

  it("sends Bot API 10.2 sendRichMessage first with colored inline keyboard", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
    };

    const res = await sendBirthdayCard(
      {
        token: "BOT_TOKEN",
        chatId: "-100123",
        threadId: "42",
        richMessage,
        photoUrl: "https://example.com/card.jpg",
        fallbackHtmlCaption: "<b>С Днём Рождения!</b>",
        replyMarkup,
      },
      mockFetch,
    );

    expect(res).toEqual({ method: "sendRichMessage", messageId: 77 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.telegram.org/botBOT_TOKEN/sendRichMessage");
    expect(calls[0]?.body.chat_id).toBe("-100123");
    expect(calls[0]?.body.message_thread_id).toBe(42);
    expect(calls[0]?.body.rich_message).toEqual(richMessage);
    expect(calls[0]?.body.reply_markup).toEqual(replyMarkup);
  });

  it("falls back to sendPhoto when sendRichMessage fails, and to sendMessage when sendPhoto fails", async () => {
    const methods: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      const method = url.split("/").pop() ?? "";
      methods.push(method);

      if (method === "sendRichMessage" || method === "sendPhoto") {
        return new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request" }), {
          status: 400,
        });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 88 } }), { status: 200 });
    };

    const res = await sendBirthdayCard(
      {
        token: "BOT_TOKEN",
        chatId: "-100123",
        richMessage,
        photoUrl: "https://example.com/broken.jpg",
        fallbackHtmlCaption: "<b>С Днём Рождения!</b>",
        replyMarkup,
      },
      mockFetch,
    );

    expect(methods).toEqual(["sendRichMessage", "sendPhoto", "sendMessage"]);
    expect(res).toEqual({ method: "sendMessage", messageId: 88 });
  });

  it("retries once on 429 Too Many Requests respecting retry_after", async () => {
    let attempts = 0;
    const mockFetch: typeof fetch = async () => {
      attempts++;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 0 } }),
          { status: 429 },
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    };

    const res = await sendBirthdayCard(
      {
        token: "BOT_TOKEN",
        chatId: "-100123",
        richMessage,
        fallbackHtmlCaption: "<b>Hi</b>",
        replyMarkup,
      },
      mockFetch,
    );

    expect(attempts).toBe(2);
    expect(res.messageId).toBe(99);
  });
});

describe("setBirthdayReaction", () => {
  it("posts setMessageReaction with big 🎉 emoji", async () => {
    let payload: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      payload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    };

    const ok = await setBirthdayReaction("BOT_TOKEN", "-100123", 77, "🎉", mockFetch);

    expect(ok).toBe(true);
    expect(payload).toEqual({
      chat_id: "-100123",
      message_id: 77,
      reaction: [{ type: "emoji", emoji: "🎉" }],
      is_big: true,
    });
  });
});

describe("setMemberBirthdayTag", () => {
  it("calls Bot API 9.5 setChatMemberTag without emoji and returns false on permission error without throwing", async () => {
    let payload: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      payload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: "not enough rights" }), {
        status: 400,
      });
    };

    const ok = await setMemberBirthdayTag("BOT_TOKEN", "-100123", 111222333, "Именинник", mockFetch);

    expect(ok).toBe(false);
    expect(payload).toEqual({
      chat_id: "-100123",
      user_id: 111222333,
      tag: "Именинник",
    });
  });
});

describe("sendEphemeralWelcome", () => {
  it("sends Bot API 10.3 ephemeral message visible only to receiver_user_id with deep-link button", async () => {
    let payload: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      payload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 12 } }), { status: 200 });
    };

    const ok = await sendEphemeralWelcome(
      "BOT_TOKEN",
      "-100123",
      555,
      "Иван",
      "RockYouthAlmatyBot",
      mockFetch,
    );

    expect(ok).toBe(true);
    expect(payload.chat_id).toBe("-100123");
    expect(payload.ephemeral_message_parameters).toEqual({ receiver_user_id: 555 });
    expect(payload.reply_markup).toEqual({
      inline_keyboard: [
        [
          {
            text: "🎂 Указать дату рождения",
            url: "https://t.me/RockYouthAlmatyBot?start=register",
            style: "primary",
          },
        ],
      ],
    });
  });
});

describe("isGroupMember", () => {
  it("returns true for member/administrator/creator and false for left/kicked", async () => {
    const mockMember: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true, result: { status: "member" } }), { status: 200 });
    const mockLeft: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true, result: { status: "left" } }), { status: 200 });

    expect(await isGroupMember("BOT_TOKEN", "-100123", 555, mockMember)).toBe(true);
    expect(await isGroupMember("BOT_TOKEN", "-100123", 999, mockLeft)).toBe(false);
  });
});
