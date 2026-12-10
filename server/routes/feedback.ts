import { Router } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { db } from "../db";
import { comics, comicComments, pdfOrders, siteFeedback, users, userCredits, contentReports, accountSuspensions } from "../../shared/schema";
import { assertAllowed, missingComplianceTable } from "../compliance";
import { env, stripeEnabled } from "../env";
import { getStripe } from "../stripe";
import { effectivePlan } from "../usage";
import { requireAuth } from "../auth";

export const feedbackRouter = Router();
feedbackRouter.get("/", async (_req, res) => {
  const rows = await db.select({
    id: siteFeedback.id, rating: siteFeedback.rating, comment: siteFeedback.comment,
    adminReply: siteFeedback.adminReply, createdAt: siteFeedback.createdAt,
    author: users.name,
  }).from(siteFeedback).innerJoin(users, eq(siteFeedback.userId, users.id))
    .where(eq(siteFeedback.status, "approved")).orderBy(desc(siteFeedback.createdAt)).limit(40);
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(rows);
});
feedbackRouter.post("/", requireAuth,
  rateLimit({ windowMs: 60 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.user!.id, validate: { keyGeneratorIpFallback: false },
    message: { message: "Has enviado varios comentarios. Inténtalo más tarde." } }),
  async (req, res) => {
    const body = z.object({ rating: z.number().int().min(1).max(5),
      comment: z.string().trim().min(12).max(1500) }).parse(req.body);
    assertAllowed(body.comment);
    const [entry] = await db.insert(siteFeedback).values({ ...body, userId: req.user!.id }).returning({ id: siteFeedback.id });
    res.status(201).json({ id: entry.id, message: "Gracias. Revisaremos tu opinión antes de publicarla." });
  },
);

export const adminRouter = Router();
// Protección por duplicado: rol persistido + lista del propietario en el servidor.
export function requireOwner(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  if (!req.user || req.user.role !== "admin" || !env.adminEmails.includes(req.user.email.toLowerCase()))
    return void res.status(403).json({ message: "Acceso reservado a administración." });
  next();
}
adminRouter.use(requireAuth, requireOwner);
adminRouter.get("/summary", async (_req, res) => {
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000);
  const [people, comicsTotal, pdfGross, latest, feedback] = await Promise.all([
    db.select({
      id: users.id, role: users.role, plan: users.plan, subscriptionStatus: users.subscriptionStatus,
      currentPeriodEnd: users.currentPeriodEnd, stripeCustomerId: users.stripeCustomerId,
      createdAt: users.createdAt,
    }).from(users),
    db.select({ n: sql<number>`count(*)::int` }).from(comics),
    db.select({ total: sql<number>`coalesce(sum(${pdfOrders.amountCents}),0)::int`, n: sql<number>`count(*)::int` }).from(pdfOrders),
    db.select({ id: users.id, email: users.email, name: users.name, plan: users.plan, status: users.subscriptionStatus, periodEnd: users.currentPeriodEnd, joined: users.createdAt })
      .from(users).orderBy(desc(users.createdAt)).limit(75),
    db.select({ n: sql<number>`count(*)::int` }).from(siteFeedback).where(eq(siteFeedback.status, "pending")),
  ]);
  const plans = { free: 0, pro: 0, premium: 0 };
  for (const p of people) plans[effectivePlan(p)]++;
  const activeCustomers = new Set(people.filter(p=>p.stripeCustomerId).map(p=>p.stripeCustomerId!));
  const prices = new Set([env.prices.pro.month, env.prices.pro.year, env.prices.premium.month, env.prices.premium.year].filter(Boolean));
  let paidInvoicesCents: number | null = null;
  let invoicePartial = false;
  let invoicesRead = 0;
  if (stripeEnabled()) {
    try {
      let total = 0;
      const invoicePages = getStripe().invoices.list({
        limit: 100, created: { gte: Math.floor(monthAgo.getTime() / 1000) },
      });
      for await (const invoice of invoicePages) {
        invoicesRead++;
        if (invoicesRead > 1000) { invoicePartial = true; break; }
        const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
        if (!customerId || !activeCustomers.has(customerId) || invoice.status !== "paid" || invoice.currency !== "usd") continue;
        const invoiceLines = invoice.lines.data as unknown as Array<{ price?: { id?: string }, pricing?: { price_details?: { price?: string } } }>;
        if (invoiceLines.some(line => prices.has(line.price?.id ?? line.pricing?.price_details?.price ?? ""))) {
          total += invoice.amount_paid || 0;
        }
      }
      paidInvoicesCents = total;

    } catch (error) {
      paidInvoicesCents = null;
      console.warn("[admin] No se pudieron obtener ingresos de Stripe:", (error as Error).message);
    }
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    registered: people.length, newUsers30d: people.filter(p=>p.createdAt>=monthAgo).length,
    plans, comics: comicsTotal[0]?.n ?? 0, pdfSales: pdfGross[0]?.n ?? 0,
    pdfGrossCents: pdfGross[0]?.total ?? 0,
    subscriptionGross30dCents: paidInvoicesCents, invoicesTruncated: invoicePartial,
    pendingFeedback: feedback[0]?.n ?? 0,
    recentUsers: latest.map(u=>({...u, effectivePlan: effectivePlan(people.find(p=>p.id===u.id)!)})),
  });
});
adminRouter.get("/feedback", async (_req, res) => {
  const rows = await db.select({ id: siteFeedback.id, rating: siteFeedback.rating, comment: siteFeedback.comment,
    status: siteFeedback.status, adminReply: siteFeedback.adminReply, createdAt: siteFeedback.createdAt,
    name: users.name }).from(siteFeedback).innerJoin(users, eq(siteFeedback.userId, users.id))
    .orderBy(desc(siteFeedback.createdAt)).limit(100);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(rows);
});
adminRouter.patch("/feedback/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({ status: z.enum(["approved","rejected"]), adminReply: z.string().trim().max(1000).optional() }).parse(req.body);
  const [updated] = await db.update(siteFeedback).set({ ...body, updatedAt: new Date() })
    .where(eq(siteFeedback.id,id)).returning({id:siteFeedback.id});
  if (!updated) return res.status(404).json({message:"Comentario no encontrado"});
  res.json({ok:true});
});

adminRouter.get("/users", async (req,res) => {
 const q=z.object({page:z.coerce.number().int().min(1).default(1),search:z.string().max(200).default(""),plan:z.enum(["all","free","pro","premium"]).default("all")}).parse(req.query);
 const rows=await db.select({id:users.id,name:users.name,email:users.email,role:users.role,plan:users.plan,subscriptionStatus:users.subscriptionStatus,currentPeriodEnd:users.currentPeriodEnd,createdAt:users.createdAt,balance:userCredits.balance}).from(users).leftJoin(userCredits,eq(users.id,userCredits.userId)).orderBy(desc(users.createdAt),desc(users.id));
 const needle=q.search.trim().toLowerCase();
 const filtered=rows.map(r=>({...r,effectivePlan:effectivePlan(r)})).filter(r=>(q.plan==="all"||r.effectivePlan===q.plan)&&(!needle||r.email.toLowerCase().includes(needle)||r.name.toLowerCase().includes(needle)));
 res.setHeader("Cache-Control","private, no-store");
 res.json({total:filtered.length,rows:filtered.slice((q.page-1)*50,q.page*50)});
});

// ---------- Moderación (App Store 1.2): cola de denuncias y suspensiones ----------
adminRouter.get("/reports", async (req, res) => {
  const { status } = z.object({ status: z.enum(["open", "dismissed", "actioned", "all"]).default("open") }).parse(req.query);
  try {
    const rows = await db.select({
      id: contentReports.id, targetType: contentReports.targetType, targetId: contentReports.targetId,
      targetUserId: contentReports.targetUserId, reason: contentReports.reason, details: contentReports.details,
      status: contentReports.status, resolution: contentReports.resolution, createdAt: contentReports.createdAt,
      targetUserName: users.name,
    }).from(contentReports).leftJoin(users, eq(contentReports.targetUserId, users.id))
      .where(status === "all" ? undefined : eq(contentReports.status, status))
      .orderBy(desc(contentReports.createdAt)).limit(200);
    // Vista previa del contenido denunciado para decidir sin salir del panel.
    const withPreview = await Promise.all(rows.map(async (r) => {
      let preview = "";
      if (r.targetType === "comic") {
        const [c] = await db.select({ title: comics.title, synopsis: comics.synopsis, isPublic: comics.isPublic }).from(comics).where(eq(comics.id, Number(r.targetId) || 0));
        preview = c ? `${c.title} — ${c.synopsis.slice(0, 200)}${c.isPublic ? "" : " (no publicado)"}` : "(cómic borrado)";
      } else if (r.targetType === "comment") {
        const [cm] = await db.select({ content: comicComments.content }).from(comicComments).where(eq(comicComments.id, Number(r.targetId) || 0));
        preview = cm ? cm.content : "(comentario borrado)";
      }
      return { ...r, preview };
    }));
    res.setHeader("Cache-Control", "private, no-store");
    res.json(withPreview);
  } catch (e) {
    if (missingComplianceTable(e)) return void res.json([]);
    throw e;
  }
});

/**
 * Resolver una denuncia:
 * - dismiss: no infringe las normas (si el cómic se ocultó automáticamente, vuelve a publicarse).
 * - remove: retira el contenido (despublica el cómic o borra el comentario).
 * - suspend: retira el contenido y suspende la cuenta del autor.
 */
adminRouter.patch("/reports/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({ action: z.enum(["dismiss", "remove", "suspend"]), note: z.string().trim().max(500).default("") }).parse(req.body);
  const [r] = await db.select().from(contentReports).where(eq(contentReports.id, id));
  if (!r) return res.status(404).json({ message: "Denuncia no encontrada" });
  const sameTarget = and(eq(contentReports.targetType, r.targetType), eq(contentReports.targetId, r.targetId), eq(contentReports.status, "open"));
  const resolvedAt = new Date();
  if (body.action === "dismiss") {
    await db.update(contentReports).set({ status: "dismissed", resolution: body.note || "Sin infracción", resolvedAt }).where(eq(contentReports.id, id));
    return res.json({ ok: true });
  }
  if (r.targetType === "comic") await db.update(comics).set({ isPublic: false }).where(eq(comics.id, Number(r.targetId) || 0));
  if (r.targetType === "comment") await db.delete(comicComments).where(eq(comicComments.id, Number(r.targetId) || 0));
  if (body.action === "suspend" && r.targetUserId && r.targetUserId !== req.user!.id) {
    await db.insert(accountSuspensions).values({ userId: r.targetUserId, reason: body.note || `Denuncia #${id}: ${r.reason}` }).onConflictDoNothing();
    // Su contenido deja de ser público mientras dure la suspensión.
    await db.update(comics).set({ isPublic: false }).where(eq(comics.userId, r.targetUserId));
  }
  await db.update(contentReports).set({ status: "actioned", resolution: body.note || (body.action === "suspend" ? "Contenido retirado y cuenta suspendida" : "Contenido retirado"), resolvedAt })
    .where(sameTarget);
  await db.update(contentReports).set({ status: "actioned", resolvedAt }).where(eq(contentReports.id, id));
  res.json({ ok: true });
});

adminRouter.delete("/suspensions/:userId", async (req, res) => {
  const { userId } = z.object({ userId: z.string().min(1).max(64) }).parse(req.params);
  await db.delete(accountSuspensions).where(eq(accountSuspensions.userId, userId));
  res.json({ ok: true });
});
