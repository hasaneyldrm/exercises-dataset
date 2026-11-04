import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const config: NextConfig = {
  outputFileTracingIncludes: {
    // The list and sitemap read the server-side dataset.
    '/*': ['./data/exercises.json'],
    '/sitemap.xml': ['./data/exercises.json'],
  },
  async headers() {
    // Media and dataset downloads are content-stable between releases; the long
    // TTL lets Vercel and the CDN in front cache them instead of bypassing.
    const cacheControl = [
      { source: '/images/:path*', value: 'public, max-age=31536000, immutable' },
      { source: '/videos/:path*', value: 'public, max-age=31536000, immutable' },
      { source: '/data/:path*', value: 'public, max-age=86400' },
    ];
    return [
      ...(process.env.VERCEL_ENV === 'preview'
        ? [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }]
        : []),
      ...cacheControl.map(({ source, value }) => ({
        source,
        headers: [{ key: 'Cache-Control', value }],
      })),
    ];
  },
};
export default createNextIntlPlugin('./src/i18n/request.ts')(config);
