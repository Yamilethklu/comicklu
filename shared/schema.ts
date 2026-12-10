import { sql } from "drizzle-orm";
import {
  pgTable, serial, integer, text, boolean, timestamp, jsonb, varchar, uniqueIndex, index,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"), // user | admin
  plan: text("plan").notNull().default("free"), // free | pro | premium
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id"),
  subscriptionStatus: text("subscription_status"), // active, trialing, past_due, canceled...
  currentPeriodEnd: timestamp("current_period_end"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const comics = pgTable("comics", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  synopsis: text("synopsis").notNull().default(""),
  story: text("story").notNull().default(""),
  style: text("style").notNull().default("comic"),
  settings: jsonb("settings").$type<ComicSettings>().notNull().default({}),
  coverUrl: text("cover_url"),
  isPublic: boolean("is_public").notNull().default(false),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("comics_user_idx").on(t.userId), index("comics_public_idx").on(t.isPublic, t.createdAt)]);

export const panels = pgTable("panels", {
  id: serial("id").primaryKey(),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  imageUrl: text("image_url"),
  caption: text("caption").notNull().default(""),
  dialogue: text("dialogue").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  voiceUrl: text("voice_url"),
}, (t) => [index("panels_comic_idx").on(t.comicId)]);

export const assets = pgTable("assets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // image | audio | video
  url: text("url").notNull(),
  prompt: text("prompt"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("assets_user_idx").on(t.userId)]);

export const usage = pgTable("usage", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  month: varchar("month").notNull(), // YYYY-MM (UTC)
  metric: text("metric").notNull(),
  count: integer("count").notNull().default(0),
}, (t) => [uniqueIndex("usage_unique").on(t.userId, t.month, t.metric)]);

export const renders = pgTable("renders", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("queued"), // queued | processing | done | failed
  url: text("url"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Idempotencia de webhooks de Stripe
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: timestamp("processed_at").notNull().defaultNow(),
});

// Likes en cómics públicos
export const comicLikes = pgTable("comic_likes", {
  id: serial("id").primaryKey(),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("comic_likes_unique").on(t.comicId, t.userId)]);

// Comentarios en cómics públicos
export const comicComments = pgTable("comic_comments", {
  id: serial("id").primaryKey(),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull().default(""),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("comic_comments_comic_idx").on(t.comicId)]);

// Seguidores entre usuarios
export const userFollowers = pgTable("user_followers", {
  id: serial("id").primaryKey(),
  followerId: varchar("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  followingId: varchar("following_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("user_followers_unique").on(t.followerId, t.followingId)]);

// Créditos IA sueltos (pay-as-you-go, no suscripción)
export const userCredits = pgTable("user_credits", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  balance: integer("balance").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("user_credits_user_idx").on(t.userId)]);

// Historial de movimientos de crédito
export const creditTransactions = pgTable("credit_transactions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // purchase | refund | usage
  amount: integer("amount").notNull(),
  reference: text("reference"), // stripe payment id, render id, etc.
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("credit_transactions_user_idx").on(t.userId)]);

// Tokens de push para notificaciones móviles
export const pushTokens = pgTable("push_tokens", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  platform: text("platform").notNull(), // ios | android | web
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("push_tokens_user_idx").on(t.userId)]);

// Notificaciones del usuario
export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // like | comment | follow | mention | system
  title: text("title").notNull(),
  body: text("body").notNull(),
  data: jsonb("data").$type<Record<string, any>>().notNull().default({}),
  read: boolean("read").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)]);

// Códigos promocionales y tarjetas de regalo
export const promoCodes = pgTable("promo_codes", {
  id: serial("id").primaryKey(),
  code: varchar("code").notNull().unique(),
  type: text("type").notNull(), // discount | credits | free_month
  value: integer("value").notNull(), // porcentaje o monto o créditos
  maxUses: integer("max_uses").notNull().default(1),
  currentUses: integer("current_uses").notNull().default(0),
  expiresAt: timestamp("expires_at"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Uso de códigos promocionales por usuario
export const promoCodeUses = pgTable("promo_code_uses", {
  id: serial("id").primaryKey(),
  promoCodeId: integer("promo_code_id").notNull().references(() => promoCodes.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  usedAt: timestamp("used_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("promo_code_uses_unique").on(t.promoCodeId, t.userId)]);

// Códigos de referidos
export const referrals = pgTable("referrals", {
  id: serial("id").primaryKey(),
  code: varchar("code").notNull().unique(),
  ownerId: varchar("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  referredUserId: varchar("referred_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("referrals_owner_idx").on(t.ownerId)]);

// Tokens de recuperación de contraseña (solo se guarda el hash del token)
export const passwordResets = pgTable("password_resets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("password_resets_user_idx").on(t.userId)]);

export interface ComicSettings {
  tone?: string;      // ej. "épico", "humor", "oscuro"
  language?: string;  // idioma del cómic
  palette?: string;   // descripción libre de colores
  layout?: "vertical" | "horizontal";
  characterReferenceUrl?: string;
  characterName?: string;
  characterDescription?: string;
}

export type User = typeof users.$inferSelect;
export type Comic = typeof comics.$inferSelect;
export type Panel = typeof panels.$inferSelect;

/** Cada exportación PDF se compra una sola vez por cómic y usuario. */
export const pdfOrders = pgTable("pdf_orders", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  stripeSessionId: text("stripe_session_id").notNull().unique(),
  amountCents: integer("amount_cents").notNull(),
  paidAt: timestamp("paid_at").notNull().defaultNow(),
}, (t) => [index("pdf_orders_comic_user_idx").on(t.comicId, t.userId)]);

/** Descargas PDF incluidas en el plan. La clave idempotente evita descontar dos veces el mismo intento. */
export const pdfExports = pgTable("pdf_exports", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  comicId: integer("comic_id").references(() => comics.id, { onDelete: "set null" }),
  month: varchar("month").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
  source: text("source").notNull(), // studio | generator
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("pdf_exports_user_key_idx").on(t.userId, t.idempotencyKey), index("pdf_exports_user_month_idx").on(t.userId, t.month)]);

/** Opiniones sobre ComicKlu, moderadas antes de aparecer públicamente. */
export const siteFeedback = pgTable("site_feedback", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(),
  comment: varchar("comment", { length: 1500 }).notNull(),
  status: text("status").notNull().default("pending"), // pending | approved | rejected
  adminReply: varchar("admin_reply", { length: 1000 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("site_feedback_status_idx").on(t.status, t.createdAt), index("site_feedback_user_idx").on(t.userId)]);

/** Verificación de correo (migración 0012). Sin fila = cuenta nueva aún no verificada. */
export const emailVerifications = pgTable("email_verifications", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  verifiedAt: timestamp("verified_at"),
  tokenHash: text("token_hash").unique(),
  tokenExpiresAt: timestamp("token_expires_at"),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Registros por IP (hash con sal), para frenar la creación masiva de cuentas Gratis. */
export const signupAttempts = pgTable("signup_attempts", {
  id: serial("id").primaryKey(),
  ipHash: varchar("ip_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("signup_attempts_ip_time_idx").on(t.ipHash, t.createdAt)]);

/** Consentimientos (aviso de privacidad, términos, edad mínima y envío a IA de terceros, App Store 5.1.2(i)). */
export const userConsents = pgTable("user_consents", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  termsVersion: varchar("terms_version", { length: 20 }).notNull(),
  termsAcceptedAt: timestamp("terms_accepted_at").notNull(),
  ageConfirmedAt: timestamp("age_confirmed_at").notNull(),
  aiConsentAt: timestamp("ai_consent_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Cuentas suspendidas por moderación: no pueden iniciar sesión ni usar la API. */
export const accountSuspensions = pgTable("account_suspensions", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 500 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Denuncias de contenido o de usuarios (App Store 1.2). target_type: comic | comment | user. */
export const contentReports = pgTable("content_reports", {
  id: serial("id").primaryKey(),
  reporterId: varchar("reporter_id").references(() => users.id, { onDelete: "set null" }),
  targetType: text("target_type").notNull(),
  targetId: varchar("target_id", { length: 64 }).notNull(),
  targetUserId: varchar("target_user_id").references(() => users.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  details: varchar("details", { length: 1000 }).notNull().default(""),
  status: text("status").notNull().default("open"), // open | dismissed | actioned
  resolution: varchar("resolution", { length: 500 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at"),
}, (t) => [
  uniqueIndex("content_reports_unique_idx").on(t.reporterId, t.targetType, t.targetId),
  index("content_reports_status_idx").on(t.status, t.createdAt),
  index("content_reports_target_idx").on(t.targetType, t.targetId),
]);

/** Bloqueos entre usuarios: quien bloquea deja de ver al bloqueado y este no puede interactuar con él. */
export const userBlocks = pgTable("user_blocks", {
  id: serial("id").primaryKey(),
  blockerId: varchar("blocker_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  blockedId: varchar("blocked_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("user_blocks_unique_idx").on(t.blockerId, t.blockedId), index("user_blocks_blocked_idx").on(t.blockedId)]);
