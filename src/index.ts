import { getGoogleAccessToken } from "./clients/google-auth";
import { fetchSheetData } from "./clients/google-sheets";
import {
  answerCallbackQuery,
  editMessageReplyMarkup,
  sendBirthdayCard,
  setBirthdayReaction,
  setMemberBirthdayTag,
} from "./clients/telegram";
import {
  findTodaysBirthdays,
  getAlmatyDate,
  type CalendarDate,
} from "./domain/birthdays";
import {
  buildBirthdayCaption,
  buildCongratsKeyboard,
  buildRichBirthdayMessage,
} from "./domain/formatter";
import type { Env } from "./env";

const ACTIVE_TAGS_KV_KEY = "active_tags";
const BIRTHDAY_MEMBER_TAG = "Именинник"; // Bot API 9.5: 0-16 chars, no emoji allowed
const CONGRATS_KV_TTL_SEC = 60 * 60 * 24 * 14; // 14 days

interface WorkerOptions {
  fetchImpl?: typeof fetch;
  interMessageDelayMs?: number;
}

interface TelegramWebhookUpdate {
  callback_query?: {
    id: string;
    from: { id: number; first_name?: string };
    data?: string;
    message?: {
      message_id: number;
      chat: { id: number };
    };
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

      if (url.pathname === "/webhook" && request.method === "POST") {
        if (env.TELEGRAM_WEBHOOK_SECRET) {
          const headerSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
          if (!timingSafeEqual(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
            return new Response("Forbidden", { status: 403 });
          }
        }
        const update = (await request.json()) as TelegramWebhookUpdate;
        return handleCongratsCallback(update, env, fetchImpl);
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
