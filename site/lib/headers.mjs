// The site's own Cloudflare _headers. Pure. GeoHarness appends its rules (Link, Content-Signal,
// Vary) and, with [analytics] cloudflareWebAnalytics = true, admits the Web Analytics beacon in the CSP.
//
// No script runs on the site, so the policy allows none; the one inline <style> is allowed by
// its hash, images only from the site, and connect-src 'self' lets Lighthouse fetch /robots.txt.
export function headersFile({ styleHash, assets }) {
  const csp = [
    "default-src 'none'",
    `style-src 'sha256-${styleHash}'`,
    "img-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    'upgrade-insecure-requests',
  ].join('; ');
  return `/*
  Content-Security-Policy: ${csp}
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin
  X-Frame-Options: DENY
${assets}
  Cache-Control: public, max-age=86400
`;
}
