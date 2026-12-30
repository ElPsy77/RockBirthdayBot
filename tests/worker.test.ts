import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { createWorkerHandler } from "../src/index";

function createMemoryKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
    delete: async (key: string) => {
      store.delete(key);
    },
  } as unknown as KVNamespace;
}

async function generateTestPem(): Promise<string> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)) as ArrayBuffer,
  );
  const b64 = Buffer.from(pkcs8).toString("base64");
  return `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)?.join("\n")}\n-----END PRIVATE KEY-----`;
}

function makeEnv(kv: KVNamespace, pem: string): Env {
  return {
    TELEGRAM_BOT_TOKEN: "TEST_TOKEN",
    TELEGRAM_CHAT_ID: "-100999",
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
    GROUP_NAME: "Церковь Rock",
    GOOGLE_SHEET_ID: "sheet-1",
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@rock.iam.gserviceaccount.com",
    GOOGLE_PRIVATE_KEY: pem,
    TEST_SECRET: "super-secret",
    BIRTHDAY_KV: kv,
  };
}

describe("RockBirthdayBot Worker", () => {
  it("runs scheduled() at 19:00 UTC (00:00 UTC+5), clears yesterday tags, sends 2 cards, reacts, and tags", async () => {
    const kv = createMemoryKv();
    await kv.put("active_tags", JSON.stringify([777001]));
    const pem = await generateTestPem();
    const env = makeEnv(kv, pem);

    const tgCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let nextMessageId = 100;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.mock" }), { status: 200 });
      }
      if (url.includes("sheets.googleapis.com")) {
        return new Response(
          JSON.stringify({
            valueRanges: [
              {
                values: [
                  ["Алексей", "@alexey", "15.04.2001", "111222333"],
                  ["Мария", "@maria", "15.04", ""],
                  ["Другой", "@other", "16.04.2000", ""],
                ],
              },
              {
                values: [["С Днём Рождения!", "Да благословит тебя Господь!", "Числа 6:24"]],
              },
              {
                values: [["https://example.com/card.jpg"]],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.telegram.org")) {
        const method = url.split("/").pop() ?? "";
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        tgCalls.push({ method, body });
        if (method === "sendRichMessage") {
          nextMessageId++;
          return new Response(JSON.stringify({ ok: true, result: { message_id: nextMessageId } }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const worker = createWorkerHandler({ fetchImpl: mockFetch, interMessageDelayMs: 0 });
    const controller = {
      cron: "0 19 * * *",
      scheduledTime: Date.UTC(2026, 3, 14, 19, 0, 0), // 2026-04-14 19:00 UTC = 2026-04-15 00:00 Almaty
      noRetry: () => {},
    } as ScheduledController;
    const ctx = {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    await worker.scheduled(controller, env, ctx);

    // Cleared yesterday's tag
    expect(tgCalls[0]).toEqual({
      method: "setChatMemberTag",
      body: { chat_id: "-100999", user_id: 777001, tag: "" },
    });

    // Sent 2 separate birthday cards + 2 reactions + 1 new tag
    const sentCards = tgCalls.filter((c) => c.method === "sendRichMessage");
    const reactions = tgCalls.filter((c) => c.method === "setMessageReaction");
    const setTags = tgCalls.filter(
      (c) => c.method === "setChatMemberTag" && c.body.tag === "Именинник",
    );

    expect(sentCards).toHaveLength(2);
    expect(reactions).toHaveLength(2);
    expect(setTags).toHaveLength(1);
    expect(setTags[0]?.body.user_id).toBe(111222333);

    // Saved today's tagged user to KV for tomorrow's cleanup
    expect(await kv.get("active_tags")).toBe(JSON.stringify([111222333]));
  });

  it("handles /health, protects /test with Bearer auth, and supports dryRun", async () => {
    const kv = createMemoryKv();
    const pem = await generateTestPem();
    const env = makeEnv(kv, pem);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.mock" }), { status: 200 });
      }
      if (url.includes("sheets.googleapis.com")) {
        return new Response(
          JSON.stringify({
            valueRanges: [
              { values: [["Алексей", "@alexey", "15.04.2001"]] },
              { values: [["С ДР!", "Да благословит тебя Господь!", "Числа 6:24"]] },
              { values: [["https://example.com/card.jpg"]] },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Should not call Telegram during dryRun: ${url}`);
    };

    const worker = createWorkerHandler({ fetchImpl: mockFetch, interMessageDelayMs: 0 });
    const ctx = {} as ExecutionContext;

    const healthRes = await worker.fetch(new Request("https://worker.dev/health"), env, ctx);
    expect(healthRes.status).toBe(200);

    const unauthRes = await worker.fetch(
      new Request("https://worker.dev/test?date=2026-04-15&dryRun=1", { method: "POST" }),
      env,
      ctx,
    );
    expect(unauthRes.status).toBe(401);

    const dryRes = await worker.fetch(
      new Request("https://worker.dev/test?date=2026-04-15&dryRun=1", {
        method: "POST",
        headers: { "X-Test-Secret": "super-secret" },
      }),
      env,
      ctx,
    );
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as { dryRun: boolean; matchedCount: number };
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.matchedCount).toBe(1);
  });

  it("handles Telegram webhook callback_query for live congrats button counter without double-counting", async () => {
    const kv = createMemoryKv();
    const pem = await generateTestPem();
    const env = makeEnv(kv, pem);

    const tgCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const method = String(input).split("/").pop() ?? "";
      tgCalls.push({ method, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    };

    const worker = createWorkerHandler({ fetchImpl: mockFetch });
    const ctx = {} as ExecutionContext;

    // Wrong webhook secret -> 403
    const badSecretRes = await worker.fetch(
      new Request("https://worker.dev/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong" },
        body: "{}",
      }),
      env,
      ctx,
    );
    expect(badSecretRes.status).toBe(403);

    const makeClickReq = (userId: number) =>
      new Request("https://worker.dev/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "hook-secret",
        },
        body: JSON.stringify({
          update_id: 1,
          callback_query: {
            id: `cb-${userId}`,
            from: { id: userId, first_name: "Елена" },
            data: "congrats:2026-04-15:0",
            message: { message_id: 101, chat: { id: -100999 } },
          },
        }),
      });

    // First click by user 555 -> count becomes 1
    const res1 = await worker.fetch(makeClickReq(555), env, ctx);
    expect(res1.status).toBe(200);
    expect(tgCalls.find((c) => c.method === "editMessageReplyMarkup")?.body).toMatchObject({
      chat_id: -100999,
      message_id: 101,
      reply_markup: {
        inline_keyboard: [[{ text: "🎉 Поздравить (1)", style: "success" }]],
      },
    });

    // Second click by SAME user 555 on same message -> no editMessageReplyMarkup, toast says already congratulated
    tgCalls.length = 0;
    const res2 = await worker.fetch(makeClickReq(555), env, ctx);
    expect(res2.status).toBe(200);
    expect(tgCalls.find((c) => c.method === "editMessageReplyMarkup")).toBeUndefined();
    expect(tgCalls.find((c) => c.method === "answerCallbackQuery")?.body.text).toContain("уже");

    // Click by SAME user 555 on a DIFFERENT message_id (e.g. re-sent test) -> counts independently as 1
    tgCalls.length = 0;
    const resOtherMsg = await worker.fetch(
      new Request("https://worker.dev/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "hook-secret",
        },
        body: JSON.stringify({
          update_id: 2,
          callback_query: {
            id: "cb-555-msg2",
            from: { id: 555, first_name: "Елена" },
            data: "congrats:2026-04-15:0",
            message: { message_id: 102, chat: { id: -100999 } },
          },
        }),
      }),
      env,
      ctx,
    );
    expect(resOtherMsg.status).toBe(200);
    expect(tgCalls.find((c) => c.method === "editMessageReplyMarkup")?.body).toMatchObject({
      chat_id: -100999,
      message_id: 102,
      reply_markup: {
        inline_keyboard: [[{ text: "🎉 Поздравить (1)", style: "success" }]],
      },
    });
  });

  it("sends ephemeral welcome on chat_member join and allows only group members to upsert their own birthday in DM", async () => {
    const kv = createMemoryKv();
    const pem = await generateTestPem();
    const env = makeEnv(kv, pem);

    const tgCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    const sheetCalls: Array<{ method: string; url: string; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.rw" }), { status: 200 });
      }
      if (url.includes("sheets.googleapis.com")) {
        const method = init?.method ?? "GET";
        sheetCalls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (method === "GET") {
          return new Response(JSON.stringify({ values: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
      }
      if (url.includes("api.telegram.org")) {
        const method = url.split("/").pop() ?? "";
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        tgCalls.push({ method, body });
        if (method === "getChatMember") {
          const isMember = body.user_id === 888;
          return new Response(
            JSON.stringify({ ok: true, result: { status: isMember ? "member" : "left" } }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 50 } }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const worker = createWorkerHandler({ fetchImpl: mockFetch });
    const ctx = {} as ExecutionContext;
    const postWebhook = (payload: unknown) =>
      worker.fetch(
        new Request("https://worker.dev/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Telegram-Bot-Api-Secret-Token": "hook-secret",
          },
          body: JSON.stringify(payload),
        }),
        env,
        ctx,
      );

    // 1. New member 888 joins target group -> ephemeral welcome sent ONLY to user 888
    await postWebhook({
      update_id: 10,
      chat_member: {
        chat: { id: -100999, type: "supergroup" },
        old_chat_member: { status: "left", user: { id: 888, is_bot: false, first_name: "Иван" } },
        new_chat_member: { status: "member", user: { id: 888, is_bot: false, first_name: "Иван" } },
      },
    });
    expect(tgCalls[0]?.method).toBe("sendMessage");
    expect(tgCalls[0]?.body.ephemeral_message_parameters).toEqual({ receiver_user_id: 888 });

    // 2. Outsider 999 sends /start register in DM -> rejected, no Sheet call
    tgCalls.length = 0;
    await postWebhook({
      update_id: 11,
      message: {
        chat: { id: 999, type: "private" },
        from: { id: 999, first_name: "Чужой" },
        text: "/start register",
      },
    });
    expect(tgCalls.find((c) => c.method === "sendMessage")?.body.text).toContain("участников группы");
    expect(sheetCalls).toHaveLength(0);

    // 3. Real member 888 sends /start register -> receives Bot API 10.4 HTML Widget
    tgCalls.length = 0;
    await postWebhook({
      update_id: 12,
      message: {
        chat: { id: 888, type: "private" },
        from: { id: 888, first_name: "Иван", last_name: "Петров", username: "ivan_p" },
        text: "/start register",
      },
    });
    expect(tgCalls.find((c) => c.method === "sendWidget")?.body.allow_queries).toBe(true);

    // 4. Member submits birthday via widget_query -> saves to Sheet, answers query, updates widget chat_data
    tgCalls.length = 0;
    sheetCalls.length = 0;
    await postWebhook({
      update_id: 13,
      widget_query: {
        id: "wq-1",
        from: { id: 888, first_name: "Иван", last_name: "Петров", username: "ivan_p" },
        chat: { id: 888, type: "private" },
        message_id: 50,
        data: "bday:15.04.2005",
      },
    });
    expect(sheetCalls.some((c) => c.method === "POST" && c.url.includes(":append"))).toBe(true);
    expect(tgCalls.find((c) => c.method === "answerWidgetQuery")?.body).toEqual({
      widget_query_id: "wq-1",
      data: JSON.stringify({ ok: true, date: "15.04.2005" }),
    });
    expect(tgCalls.find((c) => c.method === "editMessageWidgetData")?.body).toEqual({
      chat_id: 888,
      message_id: 50,
      chat_data: JSON.stringify({ saved: "15.04.2005" }),
    });
  });
});
