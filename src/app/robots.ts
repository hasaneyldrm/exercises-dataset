import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/seo';

// AI training and aggressive scraping bots burn origin quota; search crawlers stay allowed.
const blockedBots = [
  'GPTBot', // OpenAI training
  'ClaudeBot', 'Claude-Web', // Anthropic training
  'Google-Extended', // Gemini training (search indexing unaffected)
  'CCBot', // Common Crawl, feeds many LLMs
  'Bytespider', // ByteDance, notoriously aggressive
  'FacebookBot', 'Meta-ExternalAgent', // Meta
  'Amazonbot', 'Applebot-Extended', 'PerplexityBot', 'YouBot', 'Diffbot', 'Omgilibot', 'ImagesiftBot',
];

export default function robots(): MetadataRoute.Robots {
  if (process.env.VERCEL_ENV === 'preview') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: [
      ...blockedBots.map(userAgent => ({ userAgent, disallow: '/' })),
      { userAgent: '*', allow: '/', disallow: '/api/' },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
