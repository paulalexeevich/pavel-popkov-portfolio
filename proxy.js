import { next, waitUntil } from '@vercel/functions';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);

// Known AI-assistant / LLM crawler user agents. These are plain HTTP
// fetchers that never execute client-side JS, so they are invisible to
// the browser-side event tracking in src/shell.html - this is the only
// place we can see them.
const AI_CRAWLERS = [
  [/GPTBot/i, 'GPTBot (OpenAI)'],
  [/ChatGPT-User/i, 'ChatGPT-User (OpenAI)'],
  [/OAI-SearchBot/i, 'OAI-SearchBot (OpenAI)'],
  [/PerplexityBot/i, 'PerplexityBot'],
  [/Perplexity-User/i, 'Perplexity-User'],
  [/ClaudeBot/i, 'ClaudeBot (Anthropic)'],
  [/Claude-User/i, 'Claude-User (Anthropic)'],
  [/anthropic-ai/i, 'anthropic-ai (Claude)'],
  [/Google-Extended/i, 'Google-Extended (Gemini)'],
  [/CCBot/i, 'CCBot (Common Crawl)'],
  [/Bytespider/i, 'Bytespider (ByteDance)'],
  [/Amazonbot/i, 'Amazonbot'],
  [/Applebot-Extended/i, 'Applebot-Extended'],
  [/Meta-ExternalAgent/i, 'Meta-ExternalAgent (Meta)'],
  [/Diffbot/i, 'Diffbot'],
];

function identifyCrawler(ua) {
  if (!ua) return null;
  for (const [pattern, name] of AI_CRAWLERS) {
    if (pattern.test(ua)) return name;
  }
  return null;
}

export default function proxy(request) {
  const ua = request.headers.get('user-agent') || '';
  const botName = identifyCrawler(ua);

  if (botName) {
    const path = new URL(request.url).pathname;
    waitUntil(
      sql`INSERT INTO crawler_visits (bot_name, path, user_agent) VALUES (${botName}, ${path}, ${ua})`.catch(
        (err) => console.error('Failed to log crawler visit', err)
      )
    );
  }

  return next();
}
