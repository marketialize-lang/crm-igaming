// Conector real com o Baileys (WhatsApp Web). Carregado so quando o plugin esta ligado.
// Baileys e MIT; a dependencia libsignal e GPL-3.0 — por isso este plugin e um programa separado, com licenca propria.
import { accountDir, deleteSession, useEncryptedAuthState } from "./auth-state.mjs";

const STATUS = { 0: "failed", 2: "sent", 3: "delivered", 4: "read", 5: "read" };
const RECONNECT_MS = 5_000;

export async function createBaileysConnector({ sessionDir, sessionKey, log = () => {} }) {
  const baileys = await import("@whiskeysockets/baileys");
  const pino = (await import("pino")).default;
  const makeWASocket = baileys.default?.default ?? baileys.default ?? baileys.makeWASocket;
  const { DisconnectReason, BufferJSON, initAuthCreds, proto } = baileys;
  const logger = pino({ level: "silent" });

  return {
    async start(account, emit) {
      let sock = null;
      let stopped = false;

      const open = async () => {
        const { state, saveCreds } = await useEncryptedAuthState(accountDir(sessionDir, account.id), sessionKey, { BufferJSON, initAuthCreds, proto });
        sock = makeWASocket({ auth: state, logger, printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false, browser: ["CRM", "Chrome", "1.0"] });
        sock.ev.on("creds.update", saveCreds);
        sock.ev.on("connection.update", async (u) => {
          // O QR nunca vai para log: segue direto para o gateway, que entrega so ao painel de quem tem permissao.
          if (u.qr) emit({ type: "qr", qr: u.qr, expiresAt: new Date(Date.now() + 60_000).toISOString() });
          if (u.connection === "open") emit({ type: "account", status: "connected", detail: null });
          if (u.connection === "close") {
            const code = u.lastDisconnect?.error?.output?.statusCode;
            if (code === DisconnectReason.loggedOut) {
              await deleteSession(sessionDir, account.id);
              emit({ type: "account", status: "disconnected", detail: "sessao encerrada no celular" });
              return;
            }
            if (code === DisconnectReason.forbidden) {
              // Numero banido: para de vez. Nada de trocar por outro numero automaticamente.
              stopped = true;
              emit({ type: "account", status: "banned", detail: "numero bloqueado pelo WhatsApp" });
              return;
            }
            emit({ type: "account", status: "connecting", detail: `conexao caiu (${code ?? "?"})` });
            if (!stopped) setTimeout(() => !stopped && open().catch((e) => log("falha ao reconectar", { error: String(e?.message ?? e).slice(0, 200) })), RECONNECT_MS);
          }
        });
        sock.ev.on("messages.update", (updates) => {
          for (const x of updates) {
            const st = STATUS[x.update?.status];
            if (x.key?.fromMe && st) emit({ type: "status", providerMessageId: x.key.id, status: st, at: new Date().toISOString() });
          }
        });
        sock.ev.on("messages.upsert", ({ messages, type }) => {
          if (type !== "notify") return;
          for (const m of messages) {
            const jid = m.key?.remoteJid ?? "";
            if (m.key?.fromMe || !jid.endsWith("@s.whatsapp.net")) continue; // ignora grupos, status e listas
            const msg = m.message ?? {};
            const text = msg.conversation ?? msg.extendedTextMessage?.text ?? msg.buttonsResponseMessage?.selectedDisplayText ?? msg.imageMessage?.caption ?? null;
            const mediaType = msg.imageMessage ? "image" : msg.videoMessage ? "video" : msg.audioMessage ? "audio" : msg.documentMessage ? "document" : msg.stickerMessage ? "sticker" : msg.locationMessage ? "location" : null;
            emit({
              type: "inbound",
              providerMessageId: m.key.id,
              fromPhone: "+" + jid.split("@")[0].replace(/\D/g, ""),
              text,
              mediaType,
              replyToProviderMessageId: msg.extendedTextMessage?.contextInfo?.stanzaId ?? null,
              at: new Date(Number(m.messageTimestamp ?? Date.now() / 1000) * 1000).toISOString(),
            });
          }
        });
      };

      await open();
      return {
        async send(to, { text, media }) {
          if (!sock) throw new Error("socket nao iniciado");
          const jid = to.replace(/\D/g, "") + "@s.whatsapp.net";
          let content;
          if (media) {
            const kind = media.type === "document" ? "document" : media.type;
            content = { [kind]: { url: media.link }, ...(media.caption ? { caption: media.caption } : {}), ...(media.filename ? { fileName: media.filename } : {}) };
            if (kind === "document") content.mimetype = "application/octet-stream";
          } else content = { text };
          const r = await sock.sendMessage(jid, content);
          return r.key.id;
        },
        async stop() {
          stopped = true;
          sock?.end(undefined);
        },
        async logout() {
          stopped = true;
          try {
            await sock?.logout();
          } catch {
            /* ja desconectado */
          }
          await deleteSession(sessionDir, account.id);
        },
      };
    },
  };
}
