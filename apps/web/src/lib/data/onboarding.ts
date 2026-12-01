"use client";
/** Assistente de primeira configuracao (GET/PUT /onboarding, so dono/admin). So API real: apps/api/src/onboarding. */
import { req } from "./http";

export const ONBOARDING_FLOW = ["language", "company", "brand", "license", "apikey", "connection", "aiAgents", "whatsapp", "channels", "team"] as const;
export type OnboardingStepId = (typeof ONBOARDING_FLOW)[number] | "done";
export type OnboardingStepState = "done" | "skipped";

export interface OnboardingState {
  completed: boolean;
  completedAt: string | null;
  steps: Partial<Record<OnboardingStepId, OnboardingStepState>>;
  current: OnboardingStepId;
  next: OnboardingStepId;
  progress: { done: number; total: number };
  company: { name: string; baseCurrency: string };
  facts: { brands: number; apiKeys: number; eventsReceived: number; eventsRejected: number; firstEventAt: string | null; lastEventAt: string | null; users: number };
}

export interface OnboardingUpdate {
  steps?: Partial<Record<OnboardingStepId, OnboardingStepState | "pending">>;
  current?: OnboardingStepId;
  company?: { name: string; baseCurrency: string };
  complete?: boolean;
}

export const onboardingApi = {
  get: () => req<OnboardingState>("GET", "/onboarding"),
  put: (body: OnboardingUpdate) => req<OnboardingState>("PUT", "/onboarding", body),
};
