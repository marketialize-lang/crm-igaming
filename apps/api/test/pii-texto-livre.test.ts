/** T32: dados pessoais digitados em texto livre (4 idiomas) saem antes de chegar ao provedor de IA. Sem banco. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { redactPii } from "../src/ai/rg-guard.js";

const gone = (out: string, ...bits: string[]) => { for (const b of bits) assert.ok(!out.includes(b), `${b} -> ${out}`); };

describe("redactPii em texto livre", () => {
  test("português: nome, endereço e CEP", () => {
    const t = redactPii("Oi, meu nome é Ana Paula Souza, moro na Rua das Flores, 123, CEP 01310-100");
    gone(t, "Ana", "Souza", "Flores", "123", "01310-100");
    assert.match(t, /meu nome é \[nome\]/);
    assert.match(t, /\[endereco\]/);
  });
  test("inglês: nome e endereço (inclui Filipinas)", () => {
    const t = redactPii("My name is John Carter, I live at 742 Evergreen Terrace Drive and my friend at 12 Rizal Street");
    gone(t, "John", "Carter", "742", "Rizal");
  });
  test("espanhol: nome e endereço", () => {
    const t = redactPii("Me llamo Juan Pérez y vivo en Calle Mayor 45");
    gone(t, "Juan", "Pérez", "Mayor 45");
  });
  test("chinês: nome, endereço e documento", () => {
    const t = redactPii("我叫王小明，住在南京路100号，身份证11010519491231002X，电话 138 0013 8000");
    gone(t, "王小明", "南京路100号", "11010519491231002X", "138 0013 8000");
    assert.match(t, /我叫\[姓名\]/);
  });
  test("Índia: PAN", () => {
    gone(redactPii("my PAN is ABCDE1234F"), "ABCDE1234F");
  });
  test("texto comum continua igual", () => {
    for (const s of ["Quanto foi o GGR da casa ontem?", "Ative a régua de reativação para quem está há 7 dias sem depositar", "昨天的充值人数是多少？", "¿Cuántos jugadores depositaron hoy?", "Show me the top 10 games by margin"]) assert.equal(redactPii(s), s);
  });
});
