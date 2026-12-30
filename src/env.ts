export interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_BOT_USERNAME?: string;
  TELEGRAM_CHAT_ID: string;
  TELEGRAM_THREAD_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_BUTTON_EMOJI_ID?: string;
  GROUP_NAME?: string;

  GOOGLE_SHEET_ID: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL: string;
  GOOGLE_PRIVATE_KEY: string;

  TEST_SECRET: string;

  /**
   * Cloudflare KV namespace for:
   * - Live "🎉 Поздравить (N)" button counters (deduplicated per user)
   * - Active birthday member tags ("Именинник") so they can be cleared the next day
   */
  BIRTHDAY_KV?: KVNamespace;
}
