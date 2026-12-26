import type { NextConfig } from "next";

// HSTS is not here: Caddy adds it, because Next also runs on plain http.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The profile page asks for the location, and the chat listens to spoken messages.
  // Both are allowed for our own pages only.
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), payment=(), usb=(), geolocation=(self)" },
];

// 'unsafe-inline': the pages are prerendered, so their inline scripts (our boot script and Next's
// own) cannot get a nonce. Styles are also set inline.
// No upgrade-insecure-requests: `npm start` on http://localhost must keep working.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    // Only in the built app: next dev needs eval and a websocket. `next build` fixes this choice.
    const csp =
      process.env.NODE_ENV === "production"
        ? [{ key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY }]
        : [];
    return [{ source: "/:path*", headers: [...SECURITY_HEADERS, ...csp] }];
  },
};

export default nextConfig;
