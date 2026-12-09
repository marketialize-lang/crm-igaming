/** Compatibilidade do modo de avaliação hospedada e configuração do envio de convites. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { assertDeploymentConfig, config, deploymentModeFromEnv, smtpUrlFromEnv } from "../src/config.js";

describe("configuração das avaliações", () => {
  test("o modo hosted_trial mantém integrações reais desativadas e exige configuração segura", () => {
    assert.equal(deploymentModeFromEnv({ TRIAL_MODE: "1" }), "hosted_trial");
    assert.equal(deploymentModeFromEnv({ TRIAL_MODE: "true" }), "hosted_trial");
    assert.equal(deploymentModeFromEnv({}), "self_hosted");
    assert.equal(deploymentModeFromEnv({ DEPLOYMENT_MODE: "self_hosted", TRIAL_MODE: "1" }), "self_hosted");
    assert.equal(smtpUrlFromEnv({ SMTP_HOST: "smtp.example", SMTP_PORT: "465", SMTP_USER: "u@x", SMTP_PASS: "p:w" }), "smtps://u%40x:p%3Aw@smtp.example:465");
    assert.equal(smtpUrlFromEnv({ SMTP_HOST: "smtp.example", SMTP_USER: "u", SMTP_PASSWORD: "s" }), "smtp://u:s@smtp.example:587");
    assert.equal(smtpUrlFromEnv({ SMTP_URL: "smtp://a@b:25", SMTP_HOST: "x" }), "smtp://a@b:25");

    const production = { ...config, isProd: true, deploymentMode: "hosted_trial" as const, mailTransport: "smtp" as const };
    assert.throws(() => assertDeploymentConfig({ ...production, trialVendorTenantId: "", smtpUrl: "smtp://x:25" }), /TRIAL_VENDOR_TENANT_ID/);
    assert.throws(() => assertDeploymentConfig({ ...production, trialVendorTenantId: "8d80221c-5e56-4c84-a63e-37b50d3016f3", smtpUrl: "" }), /SMTP/);
    assert.doesNotThrow(() => assertDeploymentConfig({ ...production, trialVendorTenantId: "8d80221c-5e56-4c84-a63e-37b50d3016f3", smtpUrl: "smtp://x:25" }));
  });
});
