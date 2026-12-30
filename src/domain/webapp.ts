export interface TelegramWebAppUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256(keyData: BufferSource, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

/**
 * Verifies Telegram Mini App `initData` using HMAC-SHA256 per
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export async function verifyTelegramInitData(
  initData: string,
  botToken: string,
  nowSec: number = Math.floor(Date.now() / 1000),
  maxAgeSec: number = 86400,
): Promise<TelegramWebAppUser | null> {
  const trimmed = initData.trim();
  if (!trimmed || !botToken) return null;

  const params = new URLSearchParams(trimmed);
  const hash = params.get("hash");
  if (!hash) return null;

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  if (nowSec - authDate > maxAgeSec || authDate - nowSec > 300) return null;

  const pairs: string[] = [];
  for (const [k, v] of params.entries()) {
    if (k === "hash") continue;
    pairs.push(`${k}=${v}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = await hmacSha256(new TextEncoder().encode("WebAppData"), botToken);
  const computed = bytesToHex(await hmacSha256(secretKey as unknown as BufferSource, dataCheckString));

  if (!timingSafeEqualStr(computed, hash.toLowerCase())) {
    return null;
  }

  const userRaw = params.get("user");
  if (!userRaw) return null;
  try {
    const user = JSON.parse(userRaw) as TelegramWebAppUser;
    if (typeof user?.id !== "number" || user.is_bot) return null;
    return user;
  } catch {
    return null;
  }
}

/**
 * Self-contained Telegram Mini App page served by Cloudflare Workers at /app/birthday.
 * Uses native Telegram theme variables, HapticFeedback, and MainButton.
 */
export function buildBirthdayMiniAppHtml(): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Дата рождения — Rock Молодёжка</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  *{box-sizing:border-box}
  body{
    margin:0;padding:20px 16px 32px;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    background:var(--tg-theme-bg-color,#ffffff);
    color:var(--tg-theme-text-color,#111111);
  }
  .card{
    max-width:420px;margin:0 auto;
    background:var(--tg-theme-secondary-bg-color,#f4f4f5);
    border-radius:18px;padding:20px;
  }
  .emoji{font-size:36px;text-align:center;margin-bottom:6px}
  h1{font-size:20px;margin:0 0 6px;text-align:center}
  .sub{font-size:14px;color:var(--tg-theme-hint-color,#707579);text-align:center;margin:0 0 18px;line-height:1.4}
  .preview{
    background:var(--tg-theme-bg-color,#ffffff);
    border-radius:14px;padding:14px;text-align:center;
    font-size:20px;font-weight:700;margin-bottom:16px;
    color:var(--tg-theme-accent-text-color,var(--tg-theme-button-color,#2481cc));
  }
  .grid{display:grid;grid-template-columns:1fr 1.4fr 1.1fr;gap:8px;margin-bottom:14px}
  label.fld{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--tg-theme-hint-color,#707579)}
  select{
    width:100%;padding:11px 8px;border-radius:12px;border:1px solid transparent;
    background:var(--tg-theme-bg-color,#ffffff);
    color:var(--tg-theme-text-color,#111111);
    font-size:15px;font-weight:600;outline:none;
  }
  select:disabled{opacity:.45}
  .toggle{
    display:flex;align-items:center;gap:10px;
    background:var(--tg-theme-bg-color,#ffffff);
    padding:12px 14px;border-radius:12px;margin-bottom:16px;
    font-size:14px;cursor:pointer;user-select:none;
  }
  .toggle input{width:18px;height:18px;accent-color:var(--tg-theme-button-color,#2481cc)}
  .btn{
    width:100%;padding:14px;border:0;border-radius:14px;
    background:var(--tg-theme-button-color,#2481cc);
    color:var(--tg-theme-button-text-color,#ffffff);
    font-size:16px;font-weight:600;cursor:pointer;
  }
  .btn:disabled{opacity:.6;cursor:default}
  .status{margin-top:12px;text-align:center;font-size:14px;min-height:20px;color:var(--tg-theme-hint-color,#707579)}
  .status.ok{color:#16a34a;font-weight:600}
  .status.err{color:#dc2626}
</style>
</head>
<body>
<div class="card">
  <div class="emoji">🎂</div>
  <h1>Твой день рождения</h1>
  <p class="sub" id="greeting">Выбери дату — мы запишем только твою строчку в таблице молодёжки Rock.</p>
  <div class="preview" id="preview">15 апреля 2005</div>
  <div class="grid">
    <label class="fld">День
      <select id="day"></select>
    </label>
    <label class="fld">Месяц
      <select id="month"></select>
    </label>
    <label class="fld">Год
      <select id="year"></select>
    </label>
  </div>
  <label class="toggle">
    <input type="checkbox" id="hideYear">
    <span>Не указывать год рождения (скрыть возраст)</span>
  </label>
  <button class="btn" id="saveBtn" type="button">Сохранить дату</button>
  <div class="status" id="status"></div>
</div>
<script>
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  const u = tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (u && u.first_name) {
    document.getElementById('greeting').textContent =
      'Привет, ' + u.first_name + '! Выбери дату — обновится только твоя запись в таблице Rock.';
  }
}

const MONTHS = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const MONTHS_GEN = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];

const dayEl = document.getElementById('day');
const monthEl = document.getElementById('month');
const yearEl = document.getElementById('year');
const hideYearEl = document.getElementById('hideYear');
const previewEl = document.getElementById('preview');
const saveBtn = document.getElementById('saveBtn');
const statusEl = document.getElementById('status');

MONTHS.forEach((name, idx) => {
  const o = document.createElement('option');
  o.value = String(idx + 1);
  o.textContent = name;
  monthEl.appendChild(o);
});

const maxYear = new Date().getFullYear() - 5;
for (let y = maxYear; y >= 1950; y--) {
  const o = document.createElement('option');
  o.value = String(y);
  o.textContent = String(y);
  yearEl.appendChild(o);
}

monthEl.value = '4';
yearEl.value = '2005';

function daysInMonth(m, y) {
  if (m === 2) return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function populateDays(keepDay) {
  const m = Number(monthEl.value);
  const y = hideYearEl.checked ? 2024 : Number(yearEl.value);
  const max = daysInMonth(m, y);
  const target = Math.min(keepDay || 15, max);
  dayEl.innerHTML = '';
  for (let d = 1; d <= max; d++) {
    const o = document.createElement('option');
    o.value = String(d);
    o.textContent = String(d).padStart(2, '0');
    dayEl.appendChild(o);
  }
  dayEl.value = String(target);
}

function syncPreview() {
  const d = Number(dayEl.value);
  const m = Number(monthEl.value);
  const y = Number(yearEl.value);
  yearEl.disabled = hideYearEl.checked;
  previewEl.textContent = hideYearEl.checked
    ? (d + ' ' + MONTHS_GEN[m - 1])
    : (d + ' ' + MONTHS_GEN[m - 1] + ' ' + y);
}

populateDays(15);
syncPreview();

const haptic = () => { try { tg && tg.HapticFeedback && tg.HapticFeedback.selectionChanged(); } catch {} };
monthEl.addEventListener('change', () => { populateDays(Number(dayEl.value)); syncPreview(); haptic(); });
yearEl.addEventListener('change', () => { populateDays(Number(dayEl.value)); syncPreview(); haptic(); });
dayEl.addEventListener('change', () => { syncPreview(); haptic(); });
hideYearEl.addEventListener('change', () => { populateDays(Number(dayEl.value)); syncPreview(); haptic(); });

async function submitBirthday() {
  const pad = (n) => String(n).padStart(2, '0');
  const d = pad(dayEl.value);
  const m = pad(monthEl.value);
  const birthday = hideYearEl.checked ? (d + '.' + m) : (d + '.' + m + '.' + yearEl.value);

  saveBtn.disabled = true;
  statusEl.className = 'status';
  statusEl.textContent = 'Сохраняю…';

  try {
    const res = await fetch('/api/birthday', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData: tg ? tg.initData : '',
        birthday,
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      statusEl.className = 'status ok';
      statusEl.textContent = '✅ Сохранено: ' + data.date + ' 💛';
      try { tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred('success'); } catch {}
      setTimeout(() => { if (tg) tg.close(); }, 900);
    } else {
      statusEl.className = 'status err';
      statusEl.textContent = data.error || 'Не удалось сохранить дату';
      try { tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred('error'); } catch {}
      saveBtn.disabled = false;
    }
  } catch {
    statusEl.className = 'status err';
    statusEl.textContent = 'Ошибка сети. Попробуй ещё раз.';
    saveBtn.disabled = false;
  }
}

saveBtn.addEventListener('click', submitBirthday);
</script>
</body>
</html>`;
}
