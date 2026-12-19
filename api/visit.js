const BOT_PATTERNS = /bot|spider|crawl|slurp|curl|wget|python-requests|python-urllib|headlesschrome|phantomjs|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|preview|monitor|uptime|pingdom|ahrefs|semrush|mj12|dotbot/i;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    res.status(500).json({ error: 'Telegram not configured' });
    return;
  }

  const ua = req.headers['user-agent'] || '';
  const isBot = BOT_PATTERNS.test(ua);

  const country = req.headers['x-vercel-ip-country'] || 'unknown';
  const city = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';
  const path = (req.body && req.body.path) || '/';
  const referrer = (req.body && req.body.referrer) || req.headers['referer'] || 'direct';

  const text = [
    `${isBot ? '🤖 Likely bot/crawler' : '🧑 Visit'} on pavelpopkov.com`,
    `Page: ${path}`,
    `From: ${country}${city ? ', ' + city : ''}`,
    `Referrer: ${referrer}`,
    `UA: ${ua || 'unknown'}`,
  ].join('\n');

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
  } catch (err) {
    console.error('Failed to notify Telegram', err);
  }

  res.status(204).end();
};
