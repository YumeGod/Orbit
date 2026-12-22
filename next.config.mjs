export default {
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: [
    'pg',
    'pg-boss',
    'sharp',
    'jsdom',
    'cheerio',
    'rss-parser',
    '@mozilla/readability',
    'twitter-text',
    'openai',
    '@aws-sdk/client-s3',
  ],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self' ws: wss:",
          },
        ],
      },
    ]
  },
}
