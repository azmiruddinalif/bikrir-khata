/** @type {import('next').NextConfig} */
const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;

const nextConfig = {
  reactStrictMode: true,
  // lets a second local copy (e.g. a demo-mode test server) run beside the normal one
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Serve Firebase's sign-in helper from this app's own domain, so Google login works
  // even where the browser blocks third-party storage (redirect login, Safari, Chrome).
  async rewrites() {
    if (!authDomain) return [];
    return [
      { source: '/__/auth/:path*', destination: `https://${authDomain}/__/auth/:path*` },
      { source: '/__/firebase/:path*', destination: `https://${authDomain}/__/firebase/:path*` },
    ];
  },
};

export default nextConfig;
