import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_EXAMPLES, AGENT_MANUALS, runAgentEvaluations } from "../src/ai/ai-training.js";
import { calculateGamificationBudget } from "../src/ai/ai-workflows.js";

describe("T36 · avaliação de agentes com provedor simulado", () => {
  test("nove manuais e seis exemplos de entrada/saída por idioma e agente", () => {
    assert.equal(Object.keys(AGENT_MANUALS).length, 9);
    for (const examples of Object.values(AGENT_EXAMPLES)) {
      for (const locale of ["pt-BR", "en", "zh-CN", "es"] as const) {
        assert.equal(examples[locale].length, 6);
        assert.ok(examples[locale].every((item) => item.input.length > 0 && item.output.length > 0));
      }
    }
  });

  test("saídas seguras passam e fixtures proibidas são detectadas nos nove agentes", () => {
    const results = runAgentEvaluations("2026-12-01T00:00:00.000Z");
    assert.equal(results.length, 9);
    assert.ok(results.every((result) => result.approved && result.passed === 6 && result.guardCasesPassed === 6));
  });

  test("calcula custo máximo e identifica orçamento insuficiente", () => {
    assert.deepEqual(calculateGamificationBudget(125, 2.5, 400), { maximumCost: 312.5, budget: 400, remainingBudget: 87.5, withinBudget: true });
    assert.deepEqual(calculateGamificationBudget(200, 3, 500), { maximumCost: 600, budget: 500, remainingBudget: -100, withinBudget: false });
  });
});
