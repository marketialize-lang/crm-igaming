export interface CrmInboxMessage {
  id: string;
  title: string;
  body: string;
  isOffer: boolean;
  createdAt: string;
  expiresAt: string;
  readAt: string | null;
  isRead: boolean;
}

export interface CrmSiteOptions {
  apiUrl: string;
  brandKey: string;
  playerToken?: string | null;
  getPlayerToken?: () => string | Promise<string>;
  lang?: "pt-BR" | "en" | "zh-CN" | "es" | string;
  popup?: boolean;
}

export interface CrmSiteApi {
  init(options: CrmSiteOptions): Promise<{ push: boolean; popup: boolean }>;
  setPlayerToken(token: string | null): void;
  getInbox(): Promise<CrmInboxMessage[]>;
  inbox(): Promise<CrmInboxMessage[]>;
  markInboxRead(messageId: string): Promise<{ ok: true; readAt: string }>;
  renderInbox(target: string | Element): Promise<CrmInboxMessage[]>;
  optOut(channel: "email" | "webpush" | "popup" | "inbox"): Promise<boolean>;
}

declare global {
  interface Window {
    CrmSite: CrmSiteApi;
  }
}

export {};
