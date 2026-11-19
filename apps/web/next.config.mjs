import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const API = process.env.API_INTERNAL_URL || "http://localhost:4000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "standalone",
  // socket.io usa /ws/ com barra final; sem isso o Next redireciona e o upgrade do WebSocket falha
  skipTrailingSlashRedirect: true,
  transpilePackages: ["@crm/shared"],
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API}/api/:path*` },
      { source: "/ws/:path*", destination: `${API}/ws/:path*` },
    ];
  },
};

export default withNextIntl(nextConfig);
