import { NextRequest, NextResponse } from "next/server";
import { getApiBaseUrl, getStellarRpcUrl } from "@/lib/api/env";

/**
 * Per-request CSP nonce + security headers.
 *
 * Addresses issue #202 (Content-Security-Policy with nonces on Next.js
 * frontend). A fresh cryptographically random nonce is generated for every
 * request and forwarded to the app via the `x-nonce` request header (the
 * Next.js counterpart of Express' `res.locals`) so Server Components can
 * attach it to any inline `<script>` or `<Script>` tags. Next.js itself
 * applies the nonce to the scripts it injects, reading it from the CSP on the
 * forwarded *request* headers — see
 * https://nextjs.org/docs/app/building-your-application/configuring/content-security-policy
 *
 * This is the app's only CSP, so it is enforced by default. Set
 * CSP_ENFORCE=false to fall back to report-only while investigating
 * violations; both modes report to /api/csp-report.
 *
 * Wallet-frame exemption process: third-party wallet UIs that must be
 * embedded in an iframe (e.g. a hosted signing widget) should be added to
 * the `frame-src` allowlist below via WALLET_FRAME_ALLOWLIST (comma
 * separated origins) rather than relaxing the policy ad-hoc. Requires
 * security sign-off before merging an addition.
 */

const isDev = process.env.NODE_ENV !== "production";

/** Fixed third-party APIs called from the browser. */
const EXTERNAL_API_ORIGINS = [
  // Signed transaction submission (DisputeVerificationModal)
  "https://horizon.stellar.org",
  "https://horizon-testnet.stellar.org",
  // Evidence uploads (VideoUploadCard)
  "https://api.pinata.cloud",
];

function buildConnectSrc(): string {
  const origins = new Set<string>(["'self'", ...EXTERNAL_API_ORIGINS]);
  const configuredUrls = [
    getApiBaseUrl(),
    process.env.NEXT_PUBLIC_API_BASE_URL,
    getStellarRpcUrl(),
    process.env.NEXT_PUBLIC_ANALYTICS_ENDPOINT,
  ];
  for (const raw of configuredUrls) {
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // ignore unparsable/relative values
    }
  }
  // WebSocket upgrades share the same origins as their HTTP counterparts.
  for (const origin of Array.from(origins)) {
    if (origin.startsWith("https://")) origins.add(`wss://${origin.slice("https://".length)}`);
    if (origin.startsWith("http://")) origins.add(`ws://${origin.slice("http://".length)}`);
  }
  // The dev server pushes hot updates over a WebSocket.
  if (isDev) origins.add("ws:").add("wss:");
  return Array.from(origins).join(" ");
}

function buildFrameSrc(): string {
  const allowlist = (process.env.WALLET_FRAME_ALLOWLIST ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return ["'self'", ...allowlist].join(" ");
}

function buildCsp(nonce: string): string {
  const directives: Record<string, string> = {
    "default-src": "'self'",
    // React and the dev server need eval() for debugging; production does not.
    "script-src": `'self' 'nonce-${nonce}' 'strict-dynamic' https:${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src": "'self' 'unsafe-inline'",
    "img-src": "'self' data: blob: https:",
    "font-src": "'self' data:",
    // Evidence videos play from IPFS gateways, and from blob: URLs before upload.
    "media-src": "'self' blob: https:",
    "worker-src": "'self'",
    "connect-src": buildConnectSrc(),
    "frame-src": buildFrameSrc(),
    "object-src": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
    "report-uri": "/api/csp-report",
  };

  // Would break http://localhost in development.
  if (!isDev) directives["upgrade-insecure-requests"] = "";

  return Object.entries(directives)
    .map(([key, value]) => (value ? `${key} ${value}` : key))
    .join("; ");
}

export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID().replace(/-/g, "")).toString("base64");
  const csp = buildCsp(nonce);
  const enforce = process.env.CSP_ENFORCE !== "false";
  const headerName = enforce
    ? "Content-Security-Policy"
    : "Content-Security-Policy-Report-Only";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Next.js extracts the nonce from this request header while rendering.
  requestHeaders.set(headerName, csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  response.headers.set(headerName, csp);
  response.headers.set("x-nonce", nonce);

  // Defense-in-depth headers that pair naturally with the CSP rollout.
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, manifest.json (metadata files)
     */
    "/((?!_next/static|_next/image|favicon.ico|manifest.json).*)",
  ],
};
