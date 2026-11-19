import type {
  ApiKeyCreated,
  ApiKeySummary,
  BoardResponse,
  Brand,
  BrandSettings,
  DashboardSummary,
  IngestStatus,
  Locale,
  Paginated,
  PlayerCard,
  PlayerDetail,
  PlayerFilters,
  Role,
  SessionUser,
  Temperature,
  WsServerMessage,
} from "@crm/shared/browser";

export interface FieldMappingRule {
  from: string;
  to: string;
  transform?: "cents_to_decimal" | "unix_to_iso" | "lowercase" | "status_map";
  map?: Record<string, string>;
}

export interface ConnectionTestResult {
  ok: boolean;
  mapped: Record<string, unknown>;
  errors: { path: string; message: string }[];
}

export interface EventLogItem {
  id: string;
  eventId: string;
  type: string;
  status: IngestStatus | "processed" | "failed";
  reason?: string | null;
  receivedAt: string;
  occurredAt: string;
  playerId: string;
}

export interface UserItem {
  id: string;
  name: string;
  email: string;
  role: Role;
  brandIds: string[] | "all";
  createdAt: string;
  lastLoginAt: string | null;
}

export interface CreatedUser extends UserItem {
  tempPassword: string;
}

/** Interface unica de dados do painel. Implementacoes: API real (api.ts) e mock (mock.ts). */
export interface DataSource {
  readonly mode: "api" | "mock";
  // autenticacao
  login(email: string, password: string): Promise<SessionUser>;
  logout(): Promise<void>;
  me(): Promise<SessionUser>;
  updateMe(patch: { locale?: Locale; name?: string }): Promise<SessionUser>;
  // casas
  listBrands(): Promise<Brand[]>;
  createBrand(input: { name: string; settings?: Partial<BrandSettings> }): Promise<Brand>;
  updateBrand(id: string, input: { name?: string; settings?: Partial<BrandSettings> }): Promise<Brand>;
  cloneBrand(id: string, name: string): Promise<Brand>;
  // integracao
  listApiKeys(brandId: string): Promise<ApiKeySummary[]>;
  createApiKey(brandId: string, input: { name: string; allowedIps?: string[] }): Promise<ApiKeyCreated>;
  revokeApiKey(brandId: string, keyId: string): Promise<void>;
  getFieldMapping(brandId: string): Promise<{ rules: FieldMappingRule[] }>;
  putFieldMapping(brandId: string, rules: FieldMappingRule[]): Promise<{ rules: FieldMappingRule[] }>;
  connectionTest(brandId: string, sample: unknown): Promise<ConnectionTestResult>;
  listEvents(brandId: string, params: { status?: string; type?: string; cursor?: string | null }): Promise<Paginated<EventLogItem>>;
  reprocessEvent(brandId: string, eventId: string): Promise<void>;
  // kanban e jogadores
  getBoard(filters: PlayerFilters, perColumn?: number): Promise<BoardResponse>;
  getColumn(temperature: Temperature, filters: PlayerFilters, cursor: string | null): Promise<Paginated<PlayerCard>>;
  listPlayers(filters: PlayerFilters, cursor: string | null, limit?: number): Promise<Paginated<PlayerCard>>;
  getPlayer(id: string): Promise<PlayerDetail>;
  revealPhone(id: string): Promise<{ phone: string }>;
  patchPlayer(id: string, patch: { tags?: string[]; assigneeId?: string | null }): Promise<PlayerDetail>;
  addNote(id: string, text: string): Promise<void>;
  movePlayer(id: string, temperature: Temperature, lock: boolean): Promise<PlayerCard>;
  exportPlayers(filters: PlayerFilters): Promise<void>;
  // dashboard
  dashboard(params: { brandId?: string; from?: string; to?: string }): Promise<DashboardSummary>;
  // usuarios
  listUsers(): Promise<UserItem[]>;
  createUser(input: { name: string; email: string; role: Role; brandIds: string[] | "all" }): Promise<CreatedUser>;
  updateUser(id: string, patch: Partial<Pick<UserItem, "name" | "role" | "brandIds">>): Promise<UserItem>;
  // tempo real
  subscribe(handler: (msg: WsServerMessage) => void): () => void;
}

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
