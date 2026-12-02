/**
 * Dados ficticios por pais: nomes, celulares (faixas ficticias), moeda, fuso e idioma.
 * Os celulares sao inventados e NAO devem ser usados para envio real.
 */
import type { Rng } from "./rng.js";

export interface CountryProfile {
  iso2: string;
  currency: string;
  timezone: string;
  language: string;
  /** Quanto vale 1 USD nesta moeda (aproximado, so para gerar valores realistas). */
  usdRate: number;
  /** Casas decimais tipicas da moeda. */
  decimals: number;
  firstNames: readonly string[];
  lastNames: readonly string[];
  phone: (rng: Rng) => string;
}

export const COUNTRIES: Record<string, CountryProfile> = {
  BR: {
    iso2: "BR", currency: "BRL", timezone: "America/Sao_Paulo", language: "pt", usdRate: 5.5, decimals: 2,
    firstNames: ["João", "Maria", "Pedro", "Ana", "Lucas", "Juliana", "Gabriel", "Fernanda", "Rafael", "Camila", "Bruno", "Larissa", "Thiago", "Patrícia", "Diego", "Aline"],
    lastNames: ["Silva", "Santos", "Oliveira", "Souza", "Lima", "Pereira", "Costa", "Rodrigues", "Almeida", "Nascimento", "Ferreira", "Gomes"],
    phone: (r) => `+55${r.pick(["11", "21", "31", "41", "51", "61", "71", "81", "85"])}9${r.digits(8)}`,
  },
  CO: {
    iso2: "CO", currency: "COP", timezone: "America/Bogota", language: "es", usdRate: 4000, decimals: 2,
    firstNames: ["Sofía", "Valentina", "Isabella", "Camila", "Mariana", "Luciana", "Daniel", "Samuel", "Mateo", "Sebastián", "Nicolás", "Andrés", "Laura", "Gabriela", "Manuela", "Tomás"],
    lastNames: ["García", "Rodríguez", "Martínez", "López", "González", "Hernández", "Pérez", "Sánchez", "Ramírez", "Torres", "Díaz", "Moreno"],
    // Faixa fictícia: os números não devem ser usados para envio real.
    phone: (r) => `+57${r.pick(["300", "301", "302", "310", "311", "312"])}${r.digits(7)}`,
  },
  PH: {
    iso2: "PH", currency: "PHP", timezone: "Asia/Manila", language: "en", usdRate: 58, decimals: 2,
    firstNames: ["Juan", "Maria", "Jose", "Angel", "Mark", "Princess", "John Paul", "Kristine", "Jerome", "Mae", "Carlo", "Joy"],
    lastNames: ["Santos", "Reyes", "Cruz", "Bautista", "Ocampo", "Garcia", "Mendoza", "Torres", "Dela Cruz", "Villanueva"],
    phone: (r) => `+639${r.pick(["17", "18", "19", "27", "45", "56", "77", "95"])}${r.digits(7)}`,
  },
  IN: {
    iso2: "IN", currency: "INR", timezone: "Asia/Kolkata", language: "en", usdRate: 84, decimals: 2,
    firstNames: ["Aarav", "Priya", "Rohan", "Ananya", "Vikram", "Sneha", "Arjun", "Kavya", "Rahul", "Pooja", "Aditya", "Neha"],
    lastNames: ["Sharma", "Patel", "Singh", "Kumar", "Gupta", "Reddy", "Iyer", "Nair", "Das", "Mehta"],
    phone: (r) => `+91${r.pick(["9", "8", "7"])}${r.digits(9)}`,
  },
  US: {
    iso2: "US", currency: "USD", timezone: "America/New_York", language: "en", usdRate: 1, decimals: 2,
    firstNames: ["James", "Emily", "Michael", "Olivia", "David", "Sophia", "Daniel", "Ava", "Chris", "Mia"],
    lastNames: ["Smith", "Johnson", "Williams", "Brown", "Jones", "Miller", "Davis", "Garcia", "Wilson", "Moore"],
    // 555-01XX e a faixa reservada para ficcao nos EUA.
    phone: (r) => `+1${r.pick(["212", "305", "702", "213"])}55501${r.digits(2)}`,
  },
  MX: {
    iso2: "MX", currency: "MXN", timezone: "America/Mexico_City", language: "es", usdRate: 18, decimals: 2,
    firstNames: ["José", "María", "Luis", "Guadalupe", "Carlos", "Fernanda", "Jorge", "Sofía", "Miguel", "Valeria"],
    lastNames: ["Hernández", "García", "Martínez", "López", "González", "Pérez", "Rodríguez", "Sánchez"],
    phone: (r) => `+52${r.pick(["55", "33", "81"])}${r.digits(8)}`,
  },
  ID: {
    iso2: "ID", currency: "IDR", timezone: "Asia/Jakarta", language: "id", usdRate: 16000, decimals: 0,
    firstNames: ["Budi", "Siti", "Agus", "Dewi", "Andi", "Putri", "Rizky", "Ayu", "Dimas", "Indah"],
    lastNames: ["Santoso", "Wijaya", "Saputra", "Hidayat", "Pratama", "Kusuma", "Nugroho", "Lestari"],
    phone: (r) => `+628${r.pick(["11", "12", "13", "21", "52", "57"])}${r.digits(8)}`,
  },
  VN: {
    iso2: "VN", currency: "VND", timezone: "Asia/Ho_Chi_Minh", language: "vi", usdRate: 25000, decimals: 0,
    firstNames: ["Minh", "Linh", "Huy", "Trang", "Nam", "Mai", "Tuan", "Thao", "Duc", "Hoa"],
    lastNames: ["Nguyen", "Tran", "Le", "Pham", "Hoang", "Vu", "Dang", "Bui"],
    phone: (r) => `+84${r.pick(["9", "3", "7"])}${r.digits(8)}`,
  },
  TH: {
    iso2: "TH", currency: "THB", timezone: "Asia/Bangkok", language: "th", usdRate: 36, decimals: 2,
    firstNames: ["Somchai", "Malee", "Anan", "Siriporn", "Kittisak", "Nok", "Prasert", "Ploy"],
    lastNames: ["Srisai", "Wongsa", "Chaiyaporn", "Suksawat", "Thongdee", "Rattana"],
    phone: (r) => `+66${r.pick(["8", "9", "6"])}${r.digits(8)}`,
  },
  NG: {
    iso2: "NG", currency: "NGN", timezone: "Africa/Lagos", language: "en", usdRate: 1600, decimals: 2,
    firstNames: ["Chinedu", "Aisha", "Emeka", "Ngozi", "Tunde", "Funmi", "Ibrahim", "Zainab"],
    lastNames: ["Okafor", "Adeyemi", "Bello", "Eze", "Abubakar", "Okeke", "Balogun"],
    phone: (r) => `+234${r.pick(["803", "806", "813", "703", "905"])}${r.digits(7)}`,
  },
};

export const SUPPORTED_COUNTRIES = Object.keys(COUNTRIES);

export function getCountry(iso2: string): CountryProfile {
  const c = COUNTRIES[iso2.toUpperCase()];
  if (!c) throw new Error(`Pais nao suportado pelo simulador: ${iso2}. Use um de: ${SUPPORTED_COUNTRIES.join(", ")}`);
  return c;
}

/** Converte valor em USD para string decimal na moeda (arredondado a passos "humanos"). */
export function usdToLocal(usd: number, c: CountryProfile, currencyOverride?: string): string {
  if (currencyOverride === "USDT" || currencyOverride === "USD") return roundHuman(usd).toFixed(2);
  const local = roundHuman(usd * c.usdRate);
  return local.toFixed(Math.max(2, c.decimals));
}

/** Arredonda para valores que pessoas digitam (10, 25, 50, 100, 150...). */
function roundHuman(v: number): number {
  if (v <= 0) return 0;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10];
  const norm = v / mag;
  const step = steps.reduce((best, s) => (Math.abs(s - norm) < Math.abs(best - norm) ? s : best), 1);
  return step * mag;
}
