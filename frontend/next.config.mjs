/** @type {import('next').NextConfig} */
// The Content-Security-Policy is set per request, with a nonce, in src/middleware.ts.
// Don't add a static one here: browsers enforce every policy they receive.
const nextConfig = {
  // Emit a self-contained server bundle for the slim Docker runtime stage.
  output: "standalone",
};

export default nextConfig;
