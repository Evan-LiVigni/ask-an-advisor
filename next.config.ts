import type { NextConfig } from 'next';

/**
 * pdf-parse loads its bundled pdf.js build with a dynamic require, so it is marked as a server
 * external: Next.js requires it from node_modules at runtime instead of bundling it.
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ['pdf-parse'],
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      // Degree audits are FERPA-protected education records: never let a proxy or browser cache API responses.
      { source: '/api/(.*)', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }] },
    ];
  },
};

export default nextConfig;
