export type PlanId = "free" | "pro" | "premium";
export type Metric = "image" | "story" | "voice" | "video" | "pdf";

export interface PlanDef {
  id: PlanId; name: string; tagline: string; priceMonth: number; priceYear: number;
  limits: { comics: number; panelsPerComic: number; monthly: Record<Metric, number> };
  features: string[];
}

export interface PublicUser {
  id: string; email: string; name: string; role: string; plan: string;
  subscriptionStatus: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; hasBilling: boolean;
  /** false mientras no se confirme el correo: la IA y las descargas responden 403 email_unverified. */
  emailVerified?: boolean;
}

export interface Me {
  user: PublicUser | null;
  effectivePlan?: PlanId;
  limits?: PlanDef["limits"];
  usage?: Record<Metric, number>;
  comics?: number;
  /** Estado de consentimientos (términos y envío de datos a IA de terceros, guía 5.1.2(i) de Apple). */
  consent?: { needsTerms: boolean; needsAiConsent: boolean; termsVersion?: string };
}

export interface AppConfig {
  plans: Record<PlanId, PlanDef>;
  stripe: boolean; ai: boolean; referenceImages: boolean; video: boolean; videoServer?: boolean; mail: boolean;
}

export interface PanelData {
  imageUrl: string | null; caption: string; dialogue: string; prompt: string; voiceUrl: string | null;
}

export interface ComicSettings {
  tone?: string; language?: string; palette?: string; layout?: "vertical" | "horizontal";
  characterReferenceUrl?: string; characterName?: string; characterDescription?: string;
}

export interface ComicSummary { id: number; title: string; synopsis: string; style: string; coverUrl: string | null; updatedAt: string }

export interface ComicData extends ComicSummary {
  story: string;
  settings: ComicSettings;
  panels: PanelData[];
}

export interface StoryResult { title: string; synopsis: string; panels: { caption: string; dialogue: string; prompt: string }[] }

export interface QuotaAuthorization { ok: true; reason: "admin" | "purchased" | "reused" | "quota"; used: number; limit: number }

export const STYLES: { id: string; name: string }[] = [
  { id: "comic", name: "Cómic americano" },
  { id: "manga", name: "Manga" },
  { id: "anime", name: "Anime" },
  { id: "cyberpunk", name: "Cyberpunk" },
  { id: "acuarela", name: "Acuarela" },
  { id: "pixel", name: "Pixel Art" },
  { id: "noir", name: "Noir" },
  { id: "_3d", name: "3D Render" },
];

/** Por encima de esto el servidor usa Number.MAX_SAFE_INTEGER (cuentas admin): se muestra «Ilimitado». */
export const UNLIMITED = 1_000_000;
export const isUnlimited = (n: number | undefined) => n === undefined || n >= UNLIMITED;
