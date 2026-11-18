import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const API = process.env.API_INTERNAL_URL || "http://localhost:4000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "standalone",
  transpilePackages: ["@crm/shared"],
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API}/api/:path*` },
      { source: "/ws/:path*", destination: `${API}/ws/:path*` },
    ];
  },
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      // @crm/shared reexporta signature.ts (node:crypto). O painel so usa tipos e constantes;
      // no navegador o modulo de crypto e substituido por vazio.
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:crypto$/, (resource) => {
          resource.request = "crypto";
        }),
      );
      config.resolve.fallback = { ...(config.resolve.fallback || {}), crypto: false };
    }
    return config;
  },
};

export default withNextIntl(nextConfig);
