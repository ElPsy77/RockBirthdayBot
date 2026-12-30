import { getGoogleAccessToken, SHEETS_READWRITE_SCOPE } from "./clients/google-auth";
import { fetchSheetData, upsertMemberBirthday } from "./clients/google-sheets";
import {
  answerCallbackQuery,
  answerWidgetQuery,
  editMessageReplyMarkup,
  editMessageWidgetData,
  isGroupMember,
  sendBirthdayCard,
  sendBirthdayWidget,
  sendDirectMessage,
  sendEphemeralWelcome,
  setBirthdayReaction,
  setMemberBirthdayTag,
} from "./clients/telegram";
import {
  findTodaysBirthdays,
  getAlmatyDate,
  parseUserBirthdayInput,
  type CalendarDate,
} from "./domain/birthdays";
import {
  buildBirthdayCaption,
  buildCongratsKeyboard,
  buildRichBirthdayMessage,
} from "./domain/formatter";
import { buildBirthdayWidgetHtml } from "./domain/widget";
import { buildBirthdayMiniAppHtml, verifyTelegramInitData } from "./domain/webapp";
import type { Env } from "./env";

const ACTIVE_TAGS_KV_KEY = "active_tags";
const BIRTHDAY_MEMBER_TAG = "Именинник"; // Bot API 9.5: 0-16 chars, no emoji allowed
const CONGRATS_KV_TTL_SEC = 60 * 60 * 24 * 14; // 14 days
const REGISTER_STATE_TTL_SEC = 60 * 60; // 1 hour

interface WorkerOptions {
  fetchImpl?: typeof fetch;
  interMessageDelayMs?: number;
}

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramWebhookUpdate {
  callback_query?: {
    id: string;
    from: TelegramUser;
    data?: string;
    message?: {
      message_id: number;
      chat: { id: number };
    };
  };
  widget_query?: {
    id: string;
    from: TelegramUser;
    chat?: { id: number; type: string };
    message_id?: number;
    data?: string;
  };
  chat_member?: {
    chat: { id: number; type: string };
    old_chat_member: { status: string; user: TelegramUser };
    new_chat_member: { status: string; user: TelegramUser };
  };
  message?: {
    chat: { id: number; type: string };
    from?: TelegramUser;
    text?: string;
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickRandom<T>(items: T[]): T | undefined {
  if (items.length === 0) return undefined;
  const idx = Math.floor(Math.random() * items.length);
  return items[idx];
}

function formatDateKey(d: CalendarDate): string {
  const mm = String(d.month).padStart(2, "0");
  const dd = String(d.day).padStart(2, "0");
  return `${d.year}-${mm}-${dd}`;
}

function parseIsoDateParam(raw: string | null): CalendarDate | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function clearPreviousBirthdayTags(
  env: Env,
  fetchImpl: typeof fetch,
): Promise<void> {
  if (!env.BIRTHDAY_KV) return;
  const raw = await env.BIRTHDAY_KV.get(ACTIVE_TAGS_KV_KEY);
  if (!raw) return;

  let prevUserIds: number[] = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      prevUserIds = parsed.filter((id): id is number => typeof id === "number");
    }
  } catch {
    return;
  }

  for (const userId of prevUserIds) {
    await setMemberBirthdayTag(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, userId, "", fetchImpl);
  }
  await env.BIRTHDAY_KV.delete(ACTIVE_TAGS_KV_KEY);
}

async function runBirthdayJob(
  env: Env,
  today: CalendarDate,
  opts: { fetchImpl: typeof fetch; interMessageDelayMs: number; dryRun?: boolean },
): Promise<{
  date: string;
  dryRun: boolean;
  matchedCount: number;
  sent: Array<{ name: string; method?: string; messageId?: number; tagged?: boolean }>;
}> {
  const dateKey = formatDateKey(today);

  if (!opts.dryRun) {
    await clearPreviousBirthdayTags(env, opts.fetchImpl);
  }

  const accessToken = await getGoogleAccessToken(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    env.GOOGLE_PRIVATE_KEY,
    opts.fetchImpl,
  );
  const sheetData = await fetchSheetData(env.GOOGLE_SHEET_ID, accessToken, opts.fetchImpl);
  const todaysBirthdays = findTodaysBirthdays(sheetData.birthdays, today);

  if (opts.dryRun) {
    return {
      date: dateKey,
      dryRun: true,
      matchedCount: todaysBirthdays.length,
      sent: todaysBirthdays.map((p) => ({ name: p.name })),
    };
  }

  const sent: Array<{ name: string; method: string; messageId: number; tagged: boolean }> = [];
  const newlyTaggedUserIds: number[] = [];

  for (let i = 0; i < todaysBirthdays.length; i++) {
    const person = todaysBirthdays[i]!;
    const verse = pickRandom(sheetData.verses)!;
    const photoUrl = pickRandom(sheetData.images);
    const congratsKey = `${dateKey}:${i}`;

    const richMessage = buildRichBirthdayMessage(person, verse, {
      photoUrl,
      groupName: env.GROUP_NAME,
    });
    const fallbackHtmlCaption = buildBirthdayCaption(person, verse);
    const replyMarkup = buildCongratsKeyboard(congratsKey, 0, env.TELEGRAM_BUTTON_EMOJI_ID);

    const delivery = await sendBirthdayCard(
      {
        token: env.TELEGRAM_BOT_TOKEN,
        chatId: env.TELEGRAM_CHAT_ID,
        threadId: env.TELEGRAM_THREAD_ID,
        richMessage,
        photoUrl,
        fallbackHtmlCaption,
        replyMarkup,
      },
      opts.fetchImpl,
    );

    // Best-effort Bot API auto-reaction 🎉
    await setBirthdayReaction(
      env.TELEGRAM_BOT_TOKEN,
      env.TELEGRAM_CHAT_ID,
      delivery.messageId,
      "🎉",
      opts.fetchImpl,
    );

    // Best-effort Bot API 9.5 member tag "Именинник" (auto-cleared tomorrow)
    let tagged = false;
    if (person.telegramId !== undefined) {
      tagged = await setMemberBirthdayTag(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
        person.telegramId,
        BIRTHDAY_MEMBER_TAG,
        opts.fetchImpl,
      );
      if (tagged) {
        newlyTaggedUserIds.push(person.telegramId);
      }
    }

    sent.push({
      name: person.name,
      method: delivery.method,
      messageId: delivery.messageId,
      tagged,
    });

    if (i < todaysBirthdays.length - 1) {
      await sleep(opts.interMessageDelayMs);
    }
  }

  if (env.BIRTHDAY_KV && newlyTaggedUserIds.length > 0) {
    await env.BIRTHDAY_KV.put(ACTIVE_TAGS_KV_KEY, JSON.stringify(newlyTaggedUserIds));
  }

  return {
    date: dateKey,
    dryRun: false,
    matchedCount: todaysBirthdays.length,
    sent,
  };
}

async function handleCongratsCallback(
  update: TelegramWebhookUpdate,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const cb = update.callback_query;
  if (!cb || !cb.data?.startsWith("congrats:")) {
    return new Response("ok", { status: 200 });
  }

  const congratsKey = cb.data.slice("congrats:".length);
  const userId = cb.from.id;
  const chatId = cb.message?.chat.id;
  const messageId = cb.message?.message_id;

  if (!env.BIRTHDAY_KV || chatId === undefined || messageId === undefined) {
    await answerCallbackQuery(env.TELEGRAM_BOT_TOKEN, cb.id, "Поздравление принято! 🎉", fetchImpl);
    return new Response("ok", { status: 200 });
  }

  const kvKey = `congrats:${chatId}:${messageId}`;
  const raw = await env.BIRTHDAY_KV.get(kvKey);
  let voters: number[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        voters = parsed.filter((id): id is number => typeof id === "number");
      }
    } catch {
      voters = [];
    }
  }

  if (voters.includes(userId)) {
    await answerCallbackQuery(env.TELEGRAM_BOT_TOKEN, cb.id, "Вы уже поздравили 💛", fetchImpl);
    return new Response("ok", { status: 200 });
  }

  voters.push(userId);
  await env.BIRTHDAY_KV.put(kvKey, JSON.stringify(voters), {
    expirationTtl: CONGRATS_KV_TTL_SEC,
  });

  const updatedKeyboard = buildCongratsKeyboard(
    congratsKey,
    voters.length,
    env.TELEGRAM_BUTTON_EMOJI_ID,
  );
  await editMessageReplyMarkup(env.TELEGRAM_BOT_TOKEN, chatId, messageId, updatedKeyboard, fetchImpl);
  await answerCallbackQuery(
    env.TELEGRAM_BOT_TOKEN,
    cb.id,
    "Вы поздравили именинника! 🎉",
    fetchImpl,
  );

  return new Response("ok", { status: 200 });
}

async function handleChatMemberUpdate(
  update: TelegramWebhookUpdate,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const cm = update.chat_member;
  if (!cm) return new Response("ok", { status: 200 });
  if (String(cm.chat.id) !== env.TELEGRAM_CHAT_ID.trim()) {
    return new Response("ok", { status: 200 });
  }

  const user = cm.new_chat_member.user;
  if (user.is_bot) return new Response("ok", { status: 200 });

  const wasOutside = cm.old_chat_member.status === "left" || cm.old_chat_member.status === "kicked";
  const isNowInside =
    cm.new_chat_member.status === "member" || cm.new_chat_member.status === "restricted";

  if (wasOutside && isNowInside) {
    const botUsername = env.TELEGRAM_BOT_USERNAME?.trim() || "RockYouthAlmatyBot";
    await sendEphemeralWelcome(
      env.TELEGRAM_BOT_TOKEN,
      env.TELEGRAM_CHAT_ID,
      user.id,
      user.first_name || "друг",
      botUsername,
      fetchImpl,
    );
  }

  return new Response("ok", { status: 200 });
}

async function handlePrivateMessage(
  update: TelegramWebhookUpdate,
  env: Env,
  origin: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const msg = update.message;
  if (!msg || msg.chat.type !== "private" || !msg.from || msg.from.is_bot) {
    return new Response("ok", { status: 200 });
  }

  const user = msg.from;
  const text = (msg.text ?? "").trim();
  if (!text) return new Response("ok", { status: 200 });

  const isMember = await isGroupMember(
    env.TELEGRAM_BOT_TOKEN,
    env.TELEGRAM_CHAT_ID,
    user.id,
    fetchImpl,
  );
  if (!isMember) {
    await sendDirectMessage(
      env.TELEGRAM_BOT_TOKEN,
      user.id,
      "Этот бот доступен только для участников группы молодёжки Rock.",
      fetchImpl,
    );
    return new Response("ok", { status: 200 });
  }

  const stateKey = `awaiting_bday:${user.id}`;

  if (text.startsWith("/start")) {
    if (env.BIRTHDAY_KV) {
      await env.BIRTHDAY_KV.put(stateKey, "1", { expirationTtl: REGISTER_STATE_TTL_SEC });
    }
    const safeFirst = (user.first_name || "друг")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    const widgetCaption =
      `Привет, <b>${safeFirst}</b>! 🎂\n` +
      `Выбери свою дату рождения в виджете выше или просто напиши её сюда в формате <code>ДД.ММ.ГГГГ</code> (например, <code>15.04.2005</code>).`;

    const widgetHtml = buildBirthdayWidgetHtml(user.first_name || "друг");
    const sentWidget = await sendBirthdayWidget(
      env.TELEGRAM_BOT_TOKEN,
      user.id,
      widgetHtml,
      widgetCaption,
      undefined,
      fetchImpl,
    );
    if (!sentWidget) {
      const miniAppUrl = `${origin}/app/birthday`;
      const fallbackText =
        `Привет, <b>${safeFirst}</b>! 🎂\n` +
        `Нажми кнопку ниже, чтобы выбрать свою дату рождения, или просто напиши её сюда в формате <code>ДД.ММ.ГГГГ</code> (например, <code>15.04.2005</code>).`;
      await sendDirectMessage(env.TELEGRAM_BOT_TOKEN, user.id, fallbackText, fetchImpl, {
        inline_keyboard: [
          [
            {
              text: "🎂 Выбрать дату рождения",
              web_app: { url: miniAppUrl },
              style: "success",
            },
          ],
        ],
      });
    }
    return new Response("ok", { status: 200 });
  }

  const today = getAlmatyDate(Date.now());
  const parsedDate = parseUserBirthdayInput(text, today.year);
  if (!parsedDate) {
    const isAwaiting = env.BIRTHDAY_KV ? Boolean(await env.BIRTHDAY_KV.get(stateKey)) : true;
    if (isAwaiting) {
      await sendDirectMessage(
        env.TELEGRAM_BOT_TOKEN,
        user.id,
        "Не получилось распознать дату 😅\nНапиши, пожалуйста, в формате <code>ДД.ММ.ГГГГ</code> (например, <code>15.04.2005</code>) или <code>ДД.ММ</code>.",
        fetchImpl,
      );
    }
    return new Response("ok", { status: 200 });
  }

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Участник";
  const accessToken = await getGoogleAccessToken(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    env.GOOGLE_PRIVATE_KEY,
    fetchImpl,
    SHEETS_READWRITE_SCOPE,
  );
  const res = await upsertMemberBirthday(
    env.GOOGLE_SHEET_ID,
    accessToken,
    {
      name: fullName,
      username: user.username,
      dateFormatted: parsedDate,
      telegramId: user.id,
    },
    fetchImpl,
  );

  if (env.BIRTHDAY_KV) {
    await env.BIRTHDAY_KV.delete(stateKey);
  }

  const actionText = res.action === "updated" ? "Обновил твою дату" : "Записал твою дату";
  await sendDirectMessage(
    env.TELEGRAM_BOT_TOKEN,
    user.id,
    `✅ ${actionText}: <b>${parsedDate}</b>! Спасибо 💛`,
    fetchImpl,
  );

  return new Response("ok", { status: 200 });
}

async function handleWidgetQuery(
  update: TelegramWebhookUpdate,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const q = update.widget_query;
  if (!q) return new Response("ok", { status: 200 });

  const user = q.from;
  const rawData = (q.data ?? "").trim();
  if (!rawData.startsWith("bday:")) {
    await answerWidgetQuery(
      env.TELEGRAM_BOT_TOKEN,
      q.id,
      JSON.stringify({ ok: false, error: "Неизвестный запрос" }),
      fetchImpl,
    );
    return new Response("ok", { status: 200 });
  }

  const isMember = await isGroupMember(
    env.TELEGRAM_BOT_TOKEN,
    env.TELEGRAM_CHAT_ID,
    user.id,
    fetchImpl,
  );
  if (!isMember) {
    await answerWidgetQuery(
      env.TELEGRAM_BOT_TOKEN,
      q.id,
      JSON.stringify({ ok: false, error: "Только для участников группы Rock" }),
      fetchImpl,
    );
    return new Response("ok", { status: 200 });
  }

  const today = getAlmatyDate(Date.now());
  const parsedDate = parseUserBirthdayInput(rawData.slice("bday:".length), today.year);
  if (!parsedDate) {
    await answerWidgetQuery(
      env.TELEGRAM_BOT_TOKEN,
      q.id,
      JSON.stringify({ ok: false, error: "Некорректная дата" }),
      fetchImpl,
    );
    return new Response("ok", { status: 200 });
  }

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Участник";
  const accessToken = await getGoogleAccessToken(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    env.GOOGLE_PRIVATE_KEY,
    fetchImpl,
    SHEETS_READWRITE_SCOPE,
  );
  await upsertMemberBirthday(
    env.GOOGLE_SHEET_ID,
    accessToken,
    {
      name: fullName,
      username: user.username,
      dateFormatted: parsedDate,
      telegramId: user.id,
    },
    fetchImpl,
  );

  await answerWidgetQuery(
    env.TELEGRAM_BOT_TOKEN,
    q.id,
    JSON.stringify({ ok: true, date: parsedDate }),
    fetchImpl,
  );

  if (q.chat?.id !== undefined && q.message_id !== undefined) {
    await editMessageWidgetData(
      env.TELEGRAM_BOT_TOKEN,
      q.chat.id,
      q.message_id,
      JSON.stringify({ saved: parsedDate }),
      fetchImpl,
    );
  }

  return new Response("ok", { status: 200 });
}

async function handleMiniAppBirthdaySave(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<Response> {
  let body: { initData?: string; birthday?: string };
  try {
    body = (await request.json()) as { initData?: string; birthday?: string };
  } catch {
    return Response.json({ ok: false, error: "Некорректный запрос" }, { status: 400 });
  }

  const user = await verifyTelegramInitData(body.initData ?? "", env.TELEGRAM_BOT_TOKEN);
  if (!user) {
    return Response.json(
      { ok: false, error: "Открой форму из Telegram-бота, чтобы сохранить дату." },
      { status: 401 },
    );
  }

  const isMember = await isGroupMember(
    env.TELEGRAM_BOT_TOKEN,
    env.TELEGRAM_CHAT_ID,
    user.id,
    fetchImpl,
  );
  if (!isMember) {
    return Response.json(
      { ok: false, error: "Доступно только для участников группы молодёжки Rock." },
      { status: 403 },
    );
  }

  const today = getAlmatyDate(Date.now());
  const parsedDate = parseUserBirthdayInput(body.birthday ?? "", today.year);
  if (!parsedDate) {
    return Response.json({ ok: false, error: "Некорректная дата рождения." }, { status: 400 });
  }

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Участник";
  const accessToken = await getGoogleAccessToken(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    env.GOOGLE_PRIVATE_KEY,
    fetchImpl,
    SHEETS_READWRITE_SCOPE,
  );
  const res = await upsertMemberBirthday(
    env.GOOGLE_SHEET_ID,
    accessToken,
    {
      name: fullName,
      username: user.username,
      dateFormatted: parsedDate,
      telegramId: user.id,
    },
    fetchImpl,
  );

  if (env.BIRTHDAY_KV) {
    await env.BIRTHDAY_KV.delete(`awaiting_bday:${user.id}`);
  }

  const actionText = res.action === "updated" ? "Обновил твою дату" : "Записал твою дату";
  await sendDirectMessage(
    env.TELEGRAM_BOT_TOKEN,
    user.id,
    `✅ ${actionText}: <b>${parsedDate}</b>! Спасибо 💛`,
    fetchImpl,
  );

  return Response.json({ ok: true, date: parsedDate, action: res.action });
}

export function createWorkerHandler(options: WorkerOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const interMessageDelayMs = options.interMessageDelayMs ?? 400;

  return {
    async scheduled(
      controller: ScheduledController,
      env: Env,
      _ctx: ExecutionContext,
    ): Promise<void> {
      const today = getAlmatyDate(controller.scheduledTime);
      const summary = await runBirthdayJob(env, today, {
        fetchImpl,
        interMessageDelayMs,
        dryRun: false,
      });
      console.log(JSON.stringify({ event: "birthday_cron_complete", ...summary }));
    },

    async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);

      if (url.pathname === "/health" && request.method === "GET") {
        return Response.json({ ok: true, service: "rock-birthday-bot" });
      }

      if (url.pathname === "/app/birthday" && request.method === "GET") {
        return new Response(buildBirthdayMiniAppHtml(), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }

      if (url.pathname === "/api/birthday" && request.method === "POST") {
        return handleMiniAppBirthdaySave(request, env, fetchImpl);
      }

      if (url.pathname === "/webhook" && request.method === "POST") {
        if (env.TELEGRAM_WEBHOOK_SECRET) {
          const headerSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
          if (!timingSafeEqual(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
            return new Response("Forbidden", { status: 403 });
          }
        }
        const update = (await request.json()) as TelegramWebhookUpdate;
        if (update.callback_query) {
          return handleCongratsCallback(update, env, fetchImpl);
        }
        if (update.widget_query) {
          return handleWidgetQuery(update, env, fetchImpl);
        }
        if (update.chat_member) {
          return handleChatMemberUpdate(update, env, fetchImpl);
        }
        if (update.message) {
          return handlePrivateMessage(update, env, url.origin, fetchImpl);
        }
        return new Response("ok", { status: 200 });
      }

      if (url.pathname === "/test" && request.method === "POST") {
        const secret = env.TEST_SECRET?.trim() ?? "";
        const authHeader = request.headers.get("Authorization")?.trim() ?? "";
        const headerSecret = request.headers.get("X-Test-Secret")?.trim() ?? "";
        const isAuthorized =
          Boolean(secret) &&
          (timingSafeEqual(authHeader, `Bearer ${secret}`) ||
            timingSafeEqual(headerSecret, secret));
        if (!isAuthorized) {
          return new Response("Unauthorized", { status: 401 });
        }

        const customDate = parseIsoDateParam(url.searchParams.get("date"));
        const targetDate = customDate ?? getAlmatyDate(Date.now());
        const dryRun = url.searchParams.get("dryRun") === "1";

        const result = await runBirthdayJob(env, targetDate, {
          fetchImpl,
          interMessageDelayMs,
          dryRun,
        });
        return Response.json(result);
      }

      return new Response("Not Found", { status: 404 });
    },
  } satisfies ExportedHandler<Env>;
}

export default createWorkerHandler();
