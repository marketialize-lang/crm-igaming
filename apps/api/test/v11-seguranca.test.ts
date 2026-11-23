/** Regressoes V11 (rede/SSRF): lista de bloqueio completa e checagem do IP na hora da conexao. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "./helpers.js";
const { isBlockedIp, isPrivateHost, resolveSafeIp } = await import("../src/common/net-guard.js");

describe("V11-4: bloqueio de rede interna", () => {
  test("IPv4 interno, nuvem e reservado", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "100.127.255.255", "100.100.100.200",
      "192.0.0.192", "192.0.0.1", "168.63.129.16", "198.18.0.1", "224.0.0.1", "255.255.255.255"]) assert.equal(isBlockedIp(ip), true, ip);
    for (const ip of ["8.8.8.8", "100.63.255.255", "100.128.0.1", "172.32.0.1", "168.63.129.17", "192.0.1.1"]) assert.equal(isBlockedIp(ip), false, ip);
  });
  test("IPv6: loopback, ULA, link-local, IPv4-mapeado (decimal e hex), NAT64", () => {
    for (const ip of ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::abcd%eth0", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "ff02::1", "2001:db8::1"]) assert.equal(isBlockedIp(ip), true, ip);
    for (const ip of ["2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isBlockedIp(ip), false, ip);
  });
  test("host: nomes internos e formas numericas nao canonicas", () => {
    for (const h of ["localhost", "localhost.", "a.localhost", "x.internal", "127.1", "2130706433", "0x7f000001", "[::1]", "100.64.0.1", "168.63.129.16"]) assert.equal(isPrivateHost(h), true, h);
    for (const h of ["smtp.casa.example", "mail.google.com", "8.8.8.8"]) assert.equal(isPrivateHost(h), false, h);
  });
  test("resolve e valida no momento da conexao: nome que resolve para interno e recusado; IP literal publico passa", async () => {
    await assert.rejects(resolveSafeIp("localhost"), /interno/);
    await assert.rejects(resolveSafeIp("127.0.0.1"), /interno/);
    await assert.rejects(resolveSafeIp("::ffff:7f00:1"), /interno/);
    assert.equal(await resolveSafeIp("8.8.8.8"), "8.8.8.8");
  });
  test("defaultSendMail nunca conecta em host interno (mesmo se a config foi salva antes)", async () => {
    const { defaultSendMail } = await import("../src/channels/channels.service.js");
    const { config } = await import("../src/config.js");
    const saved = config.mailTransport;
    (config as any).mailTransport = "smtp";
    try {
      for (const host of ["localhost", "127.0.0.1", "100.100.100.200", "::ffff:7f00:1"]) {
        await assert.rejects(defaultSendMail({ from: "a@b.c", to: "x@y.z", subject: "s", text: "t", html: "t", headers: {}, smtp: { host, port: 6379, secure: false } } as any), /indisponivel/, host);
      }
    } finally { (config as any).mailTransport = saved; }
  });
});
