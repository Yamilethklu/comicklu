import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { usage, users, comics, userCredits, creditTransactions, pdfExports, pdfOrders, type User } from "../shared/schema";
import { PLANS, METRIC_LABEL, type Metric, type ConsumableMetric, type PlanId } from "../shared/plans";

export const currentMonth = () => new Date().toISOString().slice(0, 7);

/** Primer día del mes siguiente (los cupos son por mes calendario en UTC), p. ej. «1 de enero». */
export function renewalDate(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return `1 de ${next.toLocaleString("es", { month: "long", timeZone: "UTC" })}`;
}

/** Plan efectivo: si la suscripción no está vigente, se aplica Gratis. */
export function effectivePlan(u: Pick<User, "plan" | "subscriptionStatus" | "currentPeriodEnd" | "role">): PlanId {
  if (u.role === "admin") return "premium";
  if (u.plan === "free") return "free";
  // Nunca autorizar pago pendiente, estado desconocido o un periodo vencido.
  // El usuario conserva la sesión y sus cómics en modo Gratis.
  const active = u.subscriptionStatus === "active" || u.subscriptionStatus === "trialing";
  const validPeriod = !!u.currentPeriodEnd && u.currentPeriodEnd.getTime() > Date.now();
  const knownPlan = u.plan === "pro" || u.plan === "premium";
  return active && validPeriod && knownPlan ? (u.plan as PlanId) : "free";
}

export async function getUsage(userId: string) {
  const rows = await db.select().from(usage).where(and(eq(usage.userId, userId), eq(usage.month, currentMonth())));
  const out: Record<Metric, number> = { image: 0, story: 0, voice: 0, video: 0, pdf: 0 };
  for (const r of rows) if (r.metric in out) out[r.metric as Metric] = r.count;
  return out;
}

export class LimitError extends Error {
  status = 402;
  constructor(message: string) { super(message); }
}

/**
 * Reserva una unidad de uso de forma atómica. Si supera el límite del plan lanza LimitError.
 * Devuelve una función `refund` para devolver la unidad si la operación externa falla.
 */
/** Envuelve un reembolso para que solo pueda ejecutarse una vez, aunque varias rutas de error lo llamen. */
export function once(fn: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | null = null;
  return () => (pending ??= fn().catch((e) => {
    console.error("[usage] reembolso fallido:", (e as Error).message);
  }));
}

export async function consume(user: User, metric: ConsumableMetric): Promise<() => Promise<void>> {
  if (user.role === "admin") return async () => {};
  const plan = PLANS[effectivePlan(user)];
  const limit = plan.limits.monthly[metric];
  if (limit <= 0) {
    throw new LimitError(`Tu plan ${plan.name} no incluye ${METRIC_LABEL[metric]}. Mejora tu plan para usarlo.`);
  }
  const month = currentMonth();
  const res = await db.execute(sql`
    INSERT INTO usage (user_id, month, metric, count) VALUES (${user.id}, ${month}, ${metric}, 1)
    ON CONFLICT (user_id, month, metric)
    DO UPDATE SET count = usage.count + 1 WHERE usage.count < ${limit}
    RETURNING count`);
  if (res.rows.length === 0) {
    const cost = {story:1,image:2,voice:5,video:25}[metric];
    const reference = randomUUID();
    await db.transaction(async tx=>{
      const debit=await tx.update(userCredits).set({balance:sql`${userCredits.balance} - ${cost}`,updatedAt:new Date()}).where(and(eq(userCredits.userId,user.id),sql`${userCredits.balance} >= ${cost}`)).returning({id:userCredits.id});
      if (!debit.length) throw new LimitError(`Usaste ${limit === 1 ? "tu" : `tus ${limit}`} ${METRIC_LABEL[metric]} de este mes del plan ${plan.name}. Se renuevan el ${renewalDate()}. Para seguir hoy, mejora tu plan o usa KluCredits.`);
      await tx.insert(creditTransactions).values({userId:user.id,type:"usage",amount:-cost,reference});
    });
    return once(async()=>{
      await db.transaction(async tx=>{
        await tx.select({id:users.id}).from(users).where(eq(users.id,user.id)).for("update");
        const [prior]=await tx.select({id:creditTransactions.id}).from(creditTransactions).where(and(eq(creditTransactions.userId,user.id),eq(creditTransactions.type,"refund"),eq(creditTransactions.reference,reference))).limit(1);
        if(prior)return;
        await tx.update(userCredits).set({balance:sql`${userCredits.balance} + ${cost}`,updatedAt:new Date()}).where(eq(userCredits.userId,user.id));
        await tx.insert(creditTransactions).values({userId:user.id,type:"refund",amount:cost,reference});
      });
    });
  }
  return once(async () => {
    await db.execute(sql`UPDATE usage SET count = GREATEST(count - 1, 0)
      WHERE user_id = ${user.id} AND month = ${month} AND metric = ${metric}`);
  });
}

export type PdfReservation =
  | { ok: true; reason: "admin" | "purchased" | "reused" | "quota"; used: number; limit: number }
  | { ok: false; used: number; limit: number };

/**
 * Autoriza una descarga PDF con el cupo mensual del plan (Gratis 2, Pro 8, Premium 15).
 * - Atómico: el contador vive en `usage` (metric = 'pdf') y nunca supera el límite, aun con peticiones simultáneas.
 * - Idempotente: la misma `key` (un intento de exportación del cliente) no descuenta dos veces.
 * - Un PDF ya comprado por Stripe para ese cómic no consume cupo.
 * - Nunca cobra excedentes: si no queda cupo devuelve ok=false.
 */
export async function reservePdfExport(user: User, key: string, source: "studio" | "generator", comicId?: number): Promise<PdfReservation> {
  return reserveExport(user, "pdf", key, source, comicId);
}

/**
 * Autoriza un video animado con el cupo mensual del plan (metric = 'video'), con las mismas garantías
 * que el PDF: atómico, idempotente por `key` y sin cobrar excedentes. El registro del intento reutiliza
 * la tabla `pdf_exports` con `source = "video:<origen>"` para no exigir una migración nueva.
 */
export async function reserveVideoExport(user: User, key: string, source: "studio" | "generator", comicId?: number): Promise<PdfReservation> {
  return reserveExport(user, "video", key, source, comicId);
}

async function reserveExport(user: User, metric: "pdf" | "video", key: string, source: "studio" | "generator", comicId?: number): Promise<PdfReservation> {
  const plan = PLANS[effectivePlan(user)];
  const limit = plan.limits.monthly[metric];
  if (user.role === "admin") return { ok: true, reason: "admin", used: 0, limit: Number.MAX_SAFE_INTEGER };
  const month = currentMonth();
  if (metric === "pdf" && comicId) {
    const [paid] = await db.select({ id: pdfOrders.id }).from(pdfOrders)
      .where(and(eq(pdfOrders.comicId, comicId), eq(pdfOrders.userId, user.id))).limit(1);
    if (paid) return { ok: true, reason: "purchased", used: 0, limit };
  }
  if (limit <= 0) throw new LimitError(`Tu plan ${plan.name} no incluye ${METRIC_LABEL[metric]}. Mejora tu plan para usarlo.`);
  // La clave se separa por tipo para que un PDF y un video nunca compartan intento.
  const scopedKey = metric === "pdf" ? key : `v.${key}`.slice(0, 64);
  return db.transaction(async (tx) => {
    // Registrar primero el intento: si la clave ya existe, es un reintento y no se descuenta otra vez.
    const inserted = await tx.insert(pdfExports)
      .values({ userId: user.id, comicId: comicId ?? null, month, idempotencyKey: scopedKey, source: metric === "pdf" ? source : `video:${source}` })
      .onConflictDoNothing().returning({ id: pdfExports.id, month: pdfExports.month });
    const current = async () => {
      const [r] = await tx.select({ n: usage.count }).from(usage)
        .where(and(eq(usage.userId, user.id), eq(usage.month, month), eq(usage.metric, metric)));
      return r?.n ?? 0;
    };
    if (!inserted.length) return { ok: true as const, reason: "reused" as const, used: await current(), limit };
    const res = await tx.execute(sql`
      INSERT INTO usage (user_id, month, metric, count) VALUES (${user.id}, ${month}, ${metric}, 1)
      ON CONFLICT (user_id, month, metric)
      DO UPDATE SET count = usage.count + 1 WHERE usage.count < ${limit}
      RETURNING count`);
    if (res.rows.length === 0) {
      // Sin cupo: deshacer el registro del intento (rollback de la transacción) y avisar.
      throw new PdfQuotaExceeded(await current(), limit);
    }
    return { ok: true as const, reason: "quota" as const, used: Number((res.rows[0] as { count: number }).count), limit };
  }).catch((e) => {
    if (e instanceof PdfQuotaExceeded) return { ok: false as const, used: e.used, limit: e.limit };
    throw e;
  });
}

class PdfQuotaExceeded extends Error {
  constructor(public used: number, public limit: number) { super("pdf quota exceeded"); }
}

export async function comicCount(userId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(comics).where(eq(comics.userId, userId));
  return r?.n ?? 0;
}

export async function refreshUser(id: string) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  return u;
}
