# RockBirthdayBot

Лёгкий Telegram-бот на бесплатном **Cloudflare Workers**, который каждый день ровно в **00:00 по времени Казахстана (`Asia/Almaty`, UTC+5)** читает приватную **Google Таблицу** и поздравляет каждого именинника в группе отдельным сообщением.

## Фишки Telegram Bot API 9.4 – 10.5
- **Rich Messages (`sendRichMessage`, Bot API 10.2+):** структурированная открытка с заголовком, встроенным фото, разделителем, цитатой стиха из Библии и подвалом `Церковь Rock` (с автоматическим fallback на `sendPhoto` и `sendMessage`).
- **Цветная кнопка-счётчик (Bot API 9.4):** зелёная inline-кнопка `🎉 Поздравить (0)` (`style: "success"` + опциональный `icon_custom_emoji_id`), где каждый участник засчитывается 1 раз через бесплатный Cloudflare KV.
- **Праздничный тег участнику (`setChatMemberTag`, Bot API 9.5):** в день рождения вешает тег `Именинник` (если указан числовой `Telegram ID` и у бота есть право управления тегами) и автоматически снимает на следующий день.
- **Авто-реакция (`setMessageReaction`):** сразу ставит праздничную реакцию 🎉 с большой анимацией.

## Структура Google Таблицы

### 1. Лист `Именинники`
| Имя | Telegram | Дата рождения | Telegram ID *(опц., для тега)* |
|---|---|---|---|
| Алексей | @alexey | 15.04.2001 | 111222333 |
| Мария | maria_k | 15.04 | |

### 2. Лист `Стихи`
| Поздравление | Стих из Библии | Ссылка |
|---|---|---|
| Пусть Господь обильно благословляет тебя в новом году жизни! | Да благословит тебя Господь и сохранит тебя! | Числа 6:24 |

### 3. Лист `Картинки`
| URL картинки | Описание *(опц.)* |
|---|---|
| https://... | Открытка 1 |

## Быстрый старт и деплой на Cloudflare Workers (бесплатно)

```bash
npm install
npm test
npm run typecheck
```

1. **Создайте KV-хранилище** (для счётчика кнопки и автоснятия тега):
   ```bash
   npx wrangler kv namespace create BIRTHDAY_KV
   ```
   Вставьте полученный `id` в `wrangler.jsonc`.

2. **Задайте секреты в Cloudflare:**
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_CHAT_ID
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put GOOGLE_SHEET_ID
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL
   npx wrangler secret put GOOGLE_PRIVATE_KEY
   npx wrangler secret put TEST_SECRET
   ```
   *(Опционально: `TELEGRAM_THREAD_ID`, `TELEGRAM_BUTTON_EMOJI_ID`, `GROUP_NAME`.)*

3. **Задеплойте воркер:**
   ```bash
   npx wrangler deploy
   ```

4. **Подключите webhook для кнопки «🎉 Поздравить»:**
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://rock-birthday-bot.<your-subdomain>.workers.dev/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>","allowed_updates":["callback_query"]}'
   ```

5. **Проверьте без ожидания полуночи:**
   ```bash
   curl -X POST "https://rock-birthday-bot.<your-subdomain>.workers.dev/test?date=2026-04-15&dryRun=1" \
     -H "Authorization: Bearer <TEST_SECRET>"
   ```
