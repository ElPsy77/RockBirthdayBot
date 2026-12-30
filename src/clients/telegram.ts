import type { InlineKeyboardMarkup, InputRichMessage } from "../domain/formatter";

interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
}

export interface SendBirthdayCardOptions {
  token: string;
  chatId: string;
  threadId?: string;
  richMessage: InputRichMessage;
  photoUrl?: string;
  fallbackHtmlCaption: string;
  replyMarkup?: InlineKeyboardMarkup;
}

export interface SendBirthdayCardResult {
  method: "sendRichMessage" | "sendPhoto" | "sendMessage";
  messageId: number;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callTelegramApi<T>(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<TelegramApiResponse<T>> {
  const url = `https://api.telegram.org/bot${token}/${method}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = (await response.json()) as TelegramApiResponse<T>;
    if (data.ok) {
      return data;
    }

    if ((response.status === 429 || data.error_code === 429) && attempt === 0) {
      const retryAfterSec = data.parameters?.retry_after ?? 1;
      await sleep(Math.min(retryAfterSec, 10) * 1000);
      continue;
    }

    return data;
  }

  return { ok: false, description: "Telegram API request exhausted retries" };
}

function buildBaseChatPayload(chatId: string, threadId?: string): Record<string, unknown> {
  const base: Record<string, unknown> = { chat_id: chatId };
  if (threadId?.trim() && /^\d+$/.test(threadId.trim())) {
    base.message_thread_id = Number(threadId.trim());
  }
  return base;
}

export async function sendBirthdayCard(
  opts: SendBirthdayCardOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<SendBirthdayCardResult> {
  const base = buildBaseChatPayload(opts.chatId, opts.threadId);
  const markupField = opts.replyMarkup ? { reply_markup: opts.replyMarkup } : {};

  // 1. Primary: Telegram Bot API 10.1–10.5 Rich Message
  const richRes = await callTelegramApi<{ message_id: number }>(
    opts.token,
    "sendRichMessage",
    {
      ...base,
      rich_message: opts.richMessage,
      ...markupField,
    },
    fetchImpl,
  );
  if (richRes.ok && richRes.result?.message_id !== undefined) {
    return { method: "sendRichMessage", messageId: richRes.result.message_id };
  }

  // 2. Fallback: sendPhoto with HTML caption + blockquote
  if (opts.photoUrl) {
    const photoRes = await callTelegramApi<{ message_id: number }>(
      opts.token,
      "sendPhoto",
      {
        ...base,
        photo: opts.photoUrl,
        caption: opts.fallbackHtmlCaption,
        parse_mode: "HTML",
        ...markupField,
      },
      fetchImpl,
    );
    if (photoRes.ok && photoRes.result?.message_id !== undefined) {
      return { method: "sendPhoto", messageId: photoRes.result.message_id };
    }
  }

  // 3. Final fallback: sendMessage so no one ever misses a birthday greeting
  const textRes = await callTelegramApi<{ message_id: number }>(
    opts.token,
    "sendMessage",
    {
      ...base,
      text: opts.fallbackHtmlCaption,
      parse_mode: "HTML",
      ...markupField,
    },
    fetchImpl,
  );
  if (textRes.ok && textRes.result?.message_id !== undefined) {
    return { method: "sendMessage", messageId: textRes.result.message_id };
  }

  throw new Error(
    `Failed to send birthday message via all methods: ${textRes.description ?? "unknown error"}`,
  );
}

export async function setBirthdayReaction(
  token: string,
  chatId: string,
  messageId: number,
  emoji = "🎉",
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi<boolean>(
    token,
    "setMessageReaction",
    {
      chat_id: chatId,
      message_id: messageId,
      reaction: [{ type: "emoji", emoji }],
      is_big: true,
    },
    fetchImpl,
  );
  return res.ok;
}

/**
 * Bot API 9.5 setChatMemberTag:
 * - tag must be 0–16 characters and contain NO emoji (per official docs).
 * - pass "" to clear the tag the next day.
 * - best-effort: never throws if user is an admin or bot lacks can_manage_tags.
 */
export async function setMemberBirthdayTag(
  token: string,
  chatId: string,
  userId: number,
  tag: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi<boolean>(
    token,
    "setChatMemberTag",
    {
      chat_id: chatId,
      user_id: userId,
      tag: tag.slice(0, 16),
    },
    fetchImpl,
  );
  return res.ok;
}

export async function editMessageReplyMarkup(
  token: string,
  chatId: string | number,
  messageId: number,
  replyMarkup: InlineKeyboardMarkup,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi(
    token,
    "editMessageReplyMarkup",
    {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup,
    },
    fetchImpl,
  );
  return res.ok;
}

export async function answerCallbackQuery(
  token: string,
  callbackQueryId: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi<boolean>(
    token,
    "answerCallbackQuery",
    {
      callback_query_id: callbackQueryId,
      text,
      show_alert: false,
    },
    fetchImpl,
  );
  return res.ok;
}

/**
 * Bot API 10.3 Ephemeral Message: visible ONLY to receiver_user_id inside the group,
 * keeping the group chat completely clean while inviting the newcomer to DM the bot.
 */
export async function sendEphemeralWelcome(
  token: string,
  chatId: string,
  userId: number,
  firstName: string,
  botUsername: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const safeName = firstName.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const cleanBot = botUsername.trim().replace(/^@+/, "");
  const res = await callTelegramApi(
    token,
    "sendMessage",
    {
      chat_id: chatId,
      text:
        `👋 Привет, <b>${safeName}</b>! Добро пожаловать в молодёжку Rock 💛\n\n` +
        `Нажми кнопку ниже, чтобы указать свою дату рождения — это личное сообщение видишь только ты.`,
      parse_mode: "HTML",
      ephemeral_message_parameters: {
        receiver_user_id: userId,
      },
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "🎂 Указать дату рождения",
              url: `https://t.me/${cleanBot}?start=register`,
              style: "primary",
            },
          ],
        ],
      },
    },
    fetchImpl,
  );
  return res.ok;
}

export async function isGroupMember(
  token: string,
  chatId: string,
  userId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi<{ status?: string }>(
    token,
    "getChatMember",
    {
      chat_id: chatId,
      user_id: userId,
    },
    fetchImpl,
  );
  if (!res.ok || !res.result?.status) return false;
  return ["member", "administrator", "creator", "restricted"].includes(res.result.status);
}

export async function sendDirectMessage(
  token: string,
  userId: number,
  htmlText: string,
  fetchImpl: typeof fetch = fetch,
  replyMarkup?: InlineKeyboardMarkup,
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    chat_id: userId,
    text: htmlText,
    parse_mode: "HTML",
  };
  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }
  const res = await callTelegramApi(token, "sendMessage", payload, fetchImpl);
  return res.ok;
}

/**
 * Bot API 10.4 sendWidget (private chats in production):
 * Always includes a caption fallback for clients without widget support.
 */
export async function sendBirthdayWidget(
  token: string,
  userId: number,
  html: string,
  caption: string,
  chatData?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    chat_id: userId,
    html,
    caption,
    parse_mode: "HTML",
    allow_queries: true,
  };
  if (chatData) {
    payload.chat_data = chatData;
  }
  const res = await callTelegramApi(token, "sendWidget", payload, fetchImpl);
  return res.ok;
}

export async function answerWidgetQuery(
  token: string,
  widgetQueryId: string,
  data: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi<boolean>(
    token,
    "answerWidgetQuery",
    {
      widget_query_id: widgetQueryId,
      data,
    },
    fetchImpl,
  );
  return res.ok;
}

export async function editMessageWidgetData(
  token: string,
  chatId: number | string,
  messageId: number,
  chatData: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await callTelegramApi(
    token,
    "editMessageWidgetData",
    {
      chat_id: chatId,
      message_id: messageId,
      chat_data: chatData,
    },
    fetchImpl,
  );
  return res.ok;
}
