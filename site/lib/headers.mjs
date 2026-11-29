// The site's own Cloudflare _headers. Pure. GeoHarness appends its rules (Link, Content-Signal,
// Vary) and, with [analytics] cloudflareWebAnalytics = true, admits the Web Analytics beacon in the CSP.
//
// One inline <script> (the theme script, lib/themescript.mjs) and one inline <style> run, each
// allowed by its sha256 hash and nothing else: no 'unsafe-inline', no script or style files.
// An add-on (lib/addon.mjs) adds its boot script's hash and, only if it asks, 'self' scripts,
// 'wasm-unsafe-eval' and worker-src 'self'; never 'unsafe-inline' or 'unsafe-eval'.
// Fonts and images come only from the site; connect-src 'self' lets Lighthouse fetch /robots.txt.
export function headersFile({ styleHash, scriptHashes, csp, cached }) {
  const scriptSrc = [...(csp.selfScripts ? ["'self'"] : []), ...scriptHashes.map((h) => `'sha256-${h}'`), ...(csp.wasm ? ["'wasm-unsafe-eval'"] : [])];
  const policy = [
    "default-src 'none'",
    `script-src ${scriptSrc.join(' ')}`,
    `style-src 'sha256-${styleHash}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    ...(csp.workers ? ["worker-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    'upgrade-insecure-requests',
  ].join('; ');
  const caching = cached.map((pattern) => `${pattern}\n  Cache-Control: public, max-age=86400\n`).join('');
  return `/*
  Content-Security-Policy: ${policy}
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin
  X-Frame-Options: DENY
${caching}`;
}
