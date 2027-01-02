const { checkBotId } = require('botid/server');
const { neon } = require('@neondatabase/serverless');

const BOT_PATTERNS = /bot|spider|crawl|slurp|curl|wget|python-requests|python-urllib|headlesschrome|phantomjs|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|preview|monitor|uptime|pingdom|ahrefs|semrush|mj12|dotbot/i;
const VISITOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(['pageload', 'section_view', 'cv_download', 'heartbeat']);
const MAX_EVENTS_PER_REQUEST = 20;

const sql = neon(process.env.DATABASE_URL);

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const body = req.body || {};
  const visitorId = typeof body.visitorId === 'string' ? body.visitorId : '';
  const rawEvents = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS_PER_REQUEST) : [];

  if (!VISITOR_ID_PATTERN.test(visitorId) || !rawEvents.length) {
    res.status(204).end();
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

  try {
    await sql`
      INSERT INTO visitors (id, country, city)
      VALUES (${visitorId}, ${country}, ${city})
      ON CONFLICT (id) DO UPDATE SET last_seen = now(), country = EXCLUDED.country, city = EXCLUDED.city
    `;

    for (const ev of rawEvents) {
      const type = ev && ALLOWED_TYPES.has(ev.type) ? ev.type : null;
      if (!type) continue;
      const createdAt = typeof ev.ts === 'string' && !Number.isNaN(Date.parse(ev.ts)) ? ev.ts : new Date().toISOString();
      const payload = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};

      await sql`
        INSERT INTO events (visitor_id, type, payload, country, city, is_bot, bot_verdict, created_at)
        VALUES (${visitorId}, ${type}, ${JSON.stringify(payload)}::jsonb, ${country}, ${city}, ${isBot}, ${botVerdict}, ${createdAt})
      `;
    }
  } catch (err) {
    console.error('Failed to save events', err);
  }

  res.status(204).end();
};
