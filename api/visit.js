const { checkBotId } = require('botid/server');
const { neon } = require('@neondatabase/serverless');

const BOT_PATTERNS = /bot|spider|crawl|slurp|curl|wget|python-requests|python-urllib|headlesschrome|phantomjs|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|preview|monitor|uptime|pingdom|ahrefs|semrush|mj12|dotbot/i;

const sql = neon(process.env.DATABASE_URL);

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

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const ua = req.headers['user-agent'] || '';
  const uaLooksLikeBot = BOT_PATTERNS.test(ua);

  let botid = { isBot: false, isVerifiedBot: false, verifiedBotName: undefined };
  try {
    botid = await checkBotId({ advancedOptions: { headers: req.headers } });
  } catch (err) {
    console.error('BotID check failed', err);
  }

  const isBot = uaLooksLikeBot || botid.isBot;
  const botVerdict = botid.isVerifiedBot
    ? `verified:${botid.verifiedBotName || 'unknown'}`
    : botid.isBot
    ? 'botid'
    : uaLooksLikeBot
    ? 'ua-pattern'
    : 'human';

  const country = req.headers['x-vercel-ip-country'] || 'unknown';
  const city = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';

  const body = req.body || {};
  const sections = Array.isArray(body.sections) ? body.sections : [];
  const source = formatSource(body.referrer);

  try {
    await sql`
      INSERT INTO visits (country, city, referrer, sections, duration_ms, cv_downloaded, is_bot, bot_verdict)
      VALUES (${country}, ${city}, ${body.referrer || ''}, ${sections.join(' → ')}, ${Number(body.durationMs) || 0}, ${!!body.cvDownloaded}, ${isBot}, ${botVerdict})
    `;
  } catch (err) {
    console.error('Failed to save visit', err);
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (token && chatId) {
    const lines = [
      isBot ? `🤖 Похоже на бота/краулера (${botVerdict})` : '🧑 Новый визит на pavelpopkov.com',
      `Откуда: ${country}${city ? ', ' + city : ''} · ${source}`,
    ];
    if (sections.length) lines.push(`Смотрел: ${sections.join(' → ')}`);
    lines.push(`Провёл на сайте: ${formatDuration(body.durationMs)}`);
    lines.push(`Пытался скачать резюме: ${body.cvDownloaded ? 'да ✅' : 'нет'}`);

    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: lines.join('\n') }),
      });
    } catch (err) {
      console.error('Failed to notify Telegram', err);
    }
  }

  res.status(204).end();
};
