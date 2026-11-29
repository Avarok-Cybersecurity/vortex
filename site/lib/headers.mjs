// The site's own Cloudflare _headers. Pure. GeoHarness appends its rules (Link, Content-Signal,
// Vary) and, with [analytics] cloudflareWebAnalytics = true, admits the Web Analytics beacon in the CSP.
//
// One inline <script> (the theme script, lib/themescript.mjs) and one inline <style> run, each
// allowed by its sha256 hash and nothing else: no 'unsafe-inline', no script or style files.
// Fonts and images come only from the site; connect-src 'self' lets Lighthouse fetch /robots.txt.
export function headersFile({ styleHash, scriptHash, cached }) {
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    `style-src 'sha256-${styleHash}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    'upgrade-insecure-requests',
  ].join('; ');
  const caching = cached.map((pattern) => `${pattern}\n  Cache-Control: public, max-age=86400\n`).join('');
  return `/*
  Content-Security-Policy: ${csp}
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin
  X-Frame-Options: DENY
${caching}`;
}
