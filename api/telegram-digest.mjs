import { handleSchedule } from '@vercel/schedules';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);
const SESSION_GAP_MS = 30 * 60 * 1000;

function formatDuration(ms) {
  const sec = Math.round((Number(ms) || 0) / 1000);
  if (sec < 60) return `${sec} сек`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min} мин${rem ? ' ' + rem + ' сек' : ''}`;
}

function formatSource(referrer) {
  if (!referrer) return 'прямой заход';
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, '');
    return host === 'pavelpopkov.com' ? 'прямой заход' : host;
  } catch (e) {
    return 'прямой заход';
  }
}

function splitIntoSessions(events) {
  const sessions = [];
  let current = [];
  let prevTime = null;
  for (const ev of events) {
    const t = new Date(ev.created_at).getTime();
    if (prevTime !== null && t - prevTime > SESSION_GAP_MS) {
      sessions.push(current);
      current = [];
    }
    current.push(ev);
    prevTime = t;
  }
  if (current.length) sessions.push(current);
  return sessions;
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error('Telegram sendMessage failed', res.status, body);
    }
  } catch (err) {
    console.error('Telegram sendMessage threw', err);
  }
}

export async function processVisitor(visitorId, events, isReturningVisitor) {
  const sessions = splitIntoSessions(events);

  for (const session of sessions) {
    const first = session[0];
    const last = session[session.length - 1];

    // Majority vote rather than "any flagged event": BotID's client instrumentation
    // loads as a deferred module script, so the very first request of a session can
    // occasionally race ahead of it and get misclassified even for a real visitor.
    const botCount = session.filter((e) => e.is_bot).length;
    const isBot = botCount > session.length / 2;
    const botVerdicts = [...new Set(session.filter((e) => e.is_bot).map((e) => e.bot_verdict))];

    const sections = [...new Set(
      session
        .filter((e) => e.type === 'section_view')
        .map((e) => e.payload && e.payload.section)
        .filter(Boolean)
    )];

    const cvDownloaded = session.some((e) => e.type === 'cv_download');
    const pageload = session.find((e) => e.type === 'pageload');
    const referrer = pageload && pageload.payload ? pageload.payload.referrer : '';
    const durationMs = new Date(last.created_at).getTime() - new Date(first.created_at).getTime();

    // No heartbeat means the tab was never visible for even one 15s tick, and a
    // near-zero duration means every event in the session landed in the same
    // batch. BotID can pass a real headless browser that never gets flagged as
    // is_bot, so this catches automated traffic behaviorally instead: real
    // engagement (even a quick one) almost always trips at least one of these.
    const hasHeartbeat = session.some((e) => e.type === 'heartbeat');
    const noActivity = !isBot && !hasHeartbeat && durationMs < 2000;

    const lines = [
      isBot
        ? `🤖 Похоже на бота/краулера (${botVerdicts.join(', ') || 'unknown'})`
        : noActivity
        ? '⚠️ Визит без активности (возможно, сканер/бот)'
        : isReturningVisitor
        ? '🧑 Повторный визит на pavelpopkov.com'
        : '🧑 Новый визит на pavelpopkov.com',
      `Откуда: ${first.country || 'unknown'}${first.city ? ', ' + first.city : ''} · ${formatSource(referrer)}`,
    ];
    if (sections.length) lines.push(`Смотрел: ${sections.join(' → ')}`);
    lines.push(`Провёл на сайте: ${formatDuration(durationMs)}`);
    lines.push(`Пытался скачать резюме: ${cvDownloaded ? 'да ✅' : 'нет'}`);

    await sendTelegram(lines.join('\n'));
  }
}

export async function runDigest() {
  const events = await sql`
    SELECT id, visitor_id, type, payload, country, city, is_bot, bot_verdict, created_at
    FROM events
    WHERE notified_at IS NULL
    ORDER BY visitor_id, created_at
  `;

  if (!events.length) return;

  const byVisitor = new Map();
  for (const ev of events) {
    if (!byVisitor.has(ev.visitor_id)) byVisitor.set(ev.visitor_id, []);
    byVisitor.get(ev.visitor_id).push(ev);
  }

  for (const [visitorId, visitorEvents] of byVisitor) {
    // Isolate failures per visitor (e.g. a transient Telegram API network
    // error) so one bad send doesn't abort the whole run and leave every
    // other visitor's events stuck unnotified until the next schedule tick.
    try {
      const [{ seen_before: seenBefore }] = await sql`
        SELECT EXISTS(
          SELECT 1 FROM events WHERE visitor_id = ${visitorId} AND notified_at IS NOT NULL
        ) AS seen_before
      `;

      await processVisitor(visitorId, visitorEvents, seenBefore);

      const ids = visitorEvents.map((e) => e.id);
      await sql`UPDATE events SET notified_at = now() WHERE id = ANY(${ids})`;
    } catch (err) {
      console.error('Failed to process visitor digest', visitorId, err);
    }
  }
}

export async function runCrawlerDigest() {
  const visits = await sql`
    SELECT id, bot_name, path, created_at
    FROM crawler_visits
    WHERE notified_at IS NULL
    ORDER BY bot_name, created_at
  `;

  if (!visits.length) return;

  const byBot = new Map();
  for (const v of visits) {
    if (!byBot.has(v.bot_name)) byBot.set(v.bot_name, []);
    byBot.get(v.bot_name).push(v);
  }

  for (const [botName, botVisits] of byBot) {
    // Isolate failures per bot for the same reason as processVisitor above.
    try {
      const paths = [...new Set(botVisits.map((v) => v.path))];
      const lines = [`🤖 ${botName} заходил на pavelpopkov.com`, `Смотрел: ${paths.join(' → ')}`];
      await sendTelegram(lines.join('\n'));

      const ids = botVisits.map((v) => v.id);
      await sql`UPDATE crawler_visits SET notified_at = now() WHERE id = ANY(${ids})`;
    } catch (err) {
      console.error('Failed to process crawler digest', botName, err);
    }
  }
}

export const POST = handleSchedule(async (metadata) => {
  console.log(`telegram-digest run ${metadata.executionId} scheduled at ${metadata.scheduledAt.toISOString()}`);
  await runDigest();
  await runCrawlerDigest();
});
