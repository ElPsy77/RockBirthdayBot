import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { buildBirthdayMiniAppHtml, verifyTelegramInitData } from "../src/domain/webapp";

function signInitData(params: Record<string, string>, botToken: string): string {
  const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const usp = new URLSearchParams(params);
  usp.set("hash", hash);
  return usp.toString();
}

describe("verifyTelegramInitData", () => {
  const botToken = "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11";
  const now = 1_767_000_000;

  it("verifies valid HMAC-SHA256 initData and returns the Telegram user", async () => {
    const initData = signInitData(
      {
        auth_date: String(now - 60),
        query_id: "AAEAAAE",
        user: JSON.stringify({ id: 605576519, first_name: "Макжан", username: "ladno_ok" }),
      },
      botToken,
    );

    const user = await verifyTelegramInitData(initData, botToken, now);
    expect(user).toEqual({ id: 605576519, first_name: "Макжан", username: "ladno_ok" });
  });

  it("rejects tampered user id or invalid hash", async () => {
    const initData = signInitData(
      {
        auth_date: String(now - 60),
        user: JSON.stringify({ id: 605576519, first_name: "Макжан" }),
      },
      botToken,
    );
    const tampered = initData.replace("605576519", "999999999");

    const user = await verifyTelegramInitData(tampered, botToken, now);
    expect(user).toBeNull();
  });

  it("rejects expired auth_date", async () => {
    const initData = signInitData(
      {
        auth_date: String(now - 100_000),
        user: JSON.stringify({ id: 605576519, first_name: "Макжан" }),
      },
      botToken,
    );

    const user = await verifyTelegramInitData(initData, botToken, now);
    expect(user).toBeNull();
  });
});

describe("buildBirthdayMiniAppHtml", () => {
  it("renders a self-contained Telegram Mini App posting to /api/birthday", () => {
    const html = buildBirthdayMiniAppHtml();
    expect(html).toContain("telegram-web-app.js");
    expect(html).toContain("--tg-theme-");
    expect(html).toContain("/api/birthday");
  });
});
