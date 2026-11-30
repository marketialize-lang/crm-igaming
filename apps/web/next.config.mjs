import path from "node:path";
import { fileURLToPath } from "node:url";
import createNextIntlPlugin from "next-intl/plugin";

const here = path.dirname(fileURLToPath(import.meta.url));
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const API = process.env.API_INTERNAL_URL || "http://localhost:4000";
// Mock (dados ficticios + login de demo) so entra no bundle com NEXT_PUBLIC_USE_MOCKS=1 explicito (A1 W-BAIXO).
const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "1";

/** Cabecalhos de seguranca fixos (A1 W-1). A CSP com nonce e montada por requisicao em src/middleware.ts. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "standalone",
  poweredByHeader: false,
  // Sem o indicador "N" do modo dev (aparecia nos screenshots).
  devIndicators: false,
  // Sempre definida no build ("0"/"1") para o Next embutir a constante e remover o codigo de demonstracao do bundle.
  env: { NEXT_PUBLIC_USE_MOCKS: USE_MOCKS ? "1" : "0" },
  // Permite rodar um segundo servidor (ex.: mock e API real ao mesmo tempo) sem disputar a pasta .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // socket.io usa /ws/ com barra final; sem isso o Next redireciona e o upgrade do WebSocket falha
  skipTrailingSlashRedirect: true,
  transpilePackages: ["@crm/shared"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/influencer-statement",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API}/api/:path*` },
      // socket.io chama "/ws/?EIO=..." (barra final obrigatoria); com caminho vazio o ":path*" viraria "/ws" e a API responde 404
      { source: "/ws/", destination: `${API}/ws/` },
      { source: "/ws/:path*", destination: `${API}/ws/:path*` },
      // Links rastreados (/r/<codigo>): o proxy do Next repassa os cabecalhos da requisicao, inclusive CF-IPCountry
      // (pais do clique) e X-Forwarded-For; em producao o Caddy manda /r/* direto para a API.
      { source: "/r/:path*", destination: `${API}/r/:path*` },
    ];
  },
  webpack(config) {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@mock-source": path.join(here, "src/lib/data", USE_MOCKS ? "mock.ts" : "mock-stub.ts"),
    };
    return config;
  },
};

export default withNextIntl(nextConfig);
