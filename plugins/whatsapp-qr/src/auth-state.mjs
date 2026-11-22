// Estado de autenticacao do WhatsApp (credenciais do pareamento) CRIPTOGRAFADO em disco (checklist A1 item 11).
// Mesma estrutura do useMultiFileAuthState do Baileys, mas cada arquivo e gravado com AES-256-GCM usando a chave
// PROPRIA do plugin (PLUGIN_SESSION_KEY), diferente da chave do CRM. `logout` apaga a pasta da conta.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

export function loadSessionKey(b64) {
  if (!b64) throw new Error("PLUGIN_SESSION_KEY nao definida (openssl rand -base64 32)");
  const k = Buffer.from(b64, "base64");
  if (k.length !== 32) throw new Error("PLUGIN_SESSION_KEY deve ter 32 bytes em base64");
  return k;
}

function encrypt(plain, key) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([Buffer.from("WQ1"), iv, c.getAuthTag(), ct]);
}

function decrypt(buf, key) {
  if (buf.subarray(0, 3).toString() !== "WQ1") throw new Error("arquivo de sessao em formato desconhecido");
  const d = createDecipheriv("aes-256-gcm", key, buf.subarray(3, 15));
  d.setAuthTag(buf.subarray(15, 31));
  return Buffer.concat([d.update(buf.subarray(31)), d.final()]).toString("utf8");
}

/** Nome de arquivo sem revelar o tipo/id da chave e sem caracteres perigosos. */
function fileName(name) {
  return createHash("sha256").update(name).digest("hex").slice(0, 40) + ".bin";
}

/** Pasta da conta: so caracteres seguros (o id vem do gateway, mas nunca confiamos). */
export function accountDir(baseDir, accountId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(accountId)) throw new Error("id de conta invalido");
  return join(baseDir, accountId);
}

/**
 * @param {string} dir pasta da conta
 * @param {Buffer} key chave de sessao
 * @param {{ BufferJSON: any, initAuthCreds: () => any, proto?: any }} lib funcoes do Baileys (injetadas para teste)
 */
export async function useEncryptedAuthState(dir, key, lib) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = (name) => join(dir, fileName(name));
  const write = async (name, data) => {
    const tmp = path(name) + ".tmp";
    await writeFile(tmp, encrypt(JSON.stringify(data, lib.BufferJSON.replacer), key), { mode: 0o600 });
    await rename(tmp, path(name));
  };
  const read = async (name) => {
    try {
      return JSON.parse(decrypt(await readFile(path(name)), key), lib.BufferJSON.reviver);
    } catch (e) {
      if (e && e.code === "ENOENT") return null;
      throw e;
    }
  };
  const remove = async (name) => rm(path(name), { force: true });

  const creds = (await read("creds")) ?? lib.initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          for (const id of ids) {
            let v = await read(`${type}-${id}`);
            if (type === "app-state-sync-key" && v && lib.proto) v = lib.proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        set: async (data) => {
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category])) {
              const v = data[category][id];
              if (v) await write(`${category}-${id}`, v);
              else await remove(`${category}-${id}`);
            }
          }
        },
      },
    },
    saveCreds: () => write("creds", creds),
  };
}

export async function deleteSession(baseDir, accountId) {
  await rm(accountDir(baseDir, accountId), { recursive: true, force: true });
}
