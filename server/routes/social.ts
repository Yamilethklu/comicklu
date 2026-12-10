import { Router } from "express";
import { and, asc, desc, eq, count, ilike, or, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { users, comics, comicLikes, comicComments, userFollowers, referrals, contentReports, userBlocks, panels as panelsTable } from "../../shared/schema";
import { assertAllowed, hiddenUserIds, isBlockedBetween, missingComplianceTable, suspendedIds } from "../compliance";
import { requireAuth } from "../auth";
import { httpError } from "../ssrf";
import { PLANS } from "../../shared/plans";
import { effectivePlan } from "../usage";
import { createNotification } from "./notifications";

export const socialRouter = Router();

/** Listar cómics públicos (galería). Query: ?style=&search=&limit= */
socialRouter.get("/comics/public", async (req, res) => {
  const { search, style, limit, offset } = z.object({
    search: z.string().max(200).optional(),
    style: z.string().max(40).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).max(10000).default(0),
  }).parse(req.query);

  const conditions: any[] = [eq(comics.isPublic, true)];
  // Usuarios bloqueados (en cualquier sentido) no aparecen en la galería.
  const hidden = await hiddenUserIds(req.user?.id);
  if (hidden.length) conditions.push(notInArray(comics.userId, hidden));
  if (search) conditions.push(or(ilike(comics.title, `%${search}%`), ilike(comics.synopsis, `%${search}%`)));
  if (style) conditions.push(eq(comics.style, style));

  const rows = await db.select({
    id: comics.id, title: comics.title, synopsis: comics.synopsis, style: comics.style,
    coverUrl: comics.coverUrl, createdAt: comics.createdAt, publishedAt: comics.publishedAt,
    userId: comics.userId,
  })
    .from(comics)
    .where(and(...conditions))
    .orderBy(desc(comics.createdAt))
    .limit(Number(limit))
    .offset(Number(offset));

  const suspended = await suspendedIds([...new Set(rows.map((r) => r.userId))]);
  const enriched = await Promise.all(rows.filter((c) => !suspended.has(c.userId)).map(async (c) => {
    const [author] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, c.userId));
    const [{ count: likeCount }] = await db.select({ count: count() }).from(comicLikes).where(eq(comicLikes.comicId, c.id));
    const [myLike] = req.user ? await db.select().from(comicLikes).where(and(eq(comicLikes.comicId, c.id), eq(comicLikes.userId, req.user.id))) : [];
    return { ...c, author: { id: author!.id, name: author!.name }, likeCount: Number(likeCount), likedByMe: !!myLike };
  }));
  res.json(enriched);
});

socialRouter.use(requireAuth);

/** Marcar/desmarcar un cómic como público (solo el autor). */
socialRouter.post("/comics/:id/toggle-public", async (req, res) => {
  const id = Number(req.params.id);
  const [c] = await db.select().from(comics).where(and(eq(comics.id, id), eq(comics.userId, req.user!.id)));
  if (!c) throw httpError(404, "Cómic no encontrado");
  if (!c.isPublic) {
    // Antes de publicar en la galería se revisa el texto con las Normas de la comunidad.
    const ps = await db.select({ caption: panelsTable.caption, dialogue: panelsTable.dialogue }).from(panelsTable).where(eq(panelsTable.comicId, id));
    assertAllowed(c.title, c.synopsis, ...ps.flatMap((p) => [p.caption, p.dialogue]));
  }
  const updated = await db.update(comics).set({
    isPublic: !c.isPublic,
    publishedAt: !c.isPublic ? new Date() : c.publishedAt,
  }).where(eq(comics.id, id)).returning();
  res.json({ isPublic: updated[0].isPublic, publishedAt: updated[0].publishedAt });
});

/** Toggle like en un cómic público. */
socialRouter.post("/comics/:id/like", async (req, res) => {
  const comicId = Number(req.params.id);
  const [c] = await db.select().from(comics).where(and(eq(comics.id, comicId), eq(comics.isPublic, true)));
  if (!c) throw httpError(404, "Cómic público no encontrado");
  if (await isBlockedBetween(req.user!.id, c.userId)) throw httpError(403, "No puedes interactuar con este creador.");
  const existing = await db.select().from(comicLikes).where(and(eq(comicLikes.comicId, comicId), eq(comicLikes.userId, req.user!.id)));
  if (existing.length) {
    await db.delete(comicLikes).where(and(eq(comicLikes.comicId, comicId), eq(comicLikes.userId, req.user!.id)));
    res.json({ liked: false });
  } else {
    await db.insert(comicLikes).values({ comicId, userId: req.user!.id });
    res.json({ liked: true });
    if (c.userId !== req.user!.id) {
      await createNotification(c.userId, "like", "Nuevo like en tu cómic", `${req.user!.name} le dio like a "${c.title}"`, { comicId }).catch(() => {});
    }
  }
});

/** Listar comentarios de un cómic público. */
socialRouter.get("/comics/:id/comments", async (req, res) => {
  const comicId = Number(req.params.id);
  const [visible] = await db.select({id: comics.id}).from(comics).where(and(eq(comics.id, comicId), or(eq(comics.isPublic, true), eq(comics.userId, req.user!.id))));
  if (!visible) throw httpError(404, "Cómic no encontrado");
  const pagination = z.object({limit:z.coerce.number().int().min(1).max(50).default(50),offset:z.coerce.number().int().min(0).max(10000).default(0)}).parse(req.query);
  const hidden = await hiddenUserIds(req.user!.id);
  const reported = await hiddenCommentIds(comicId);
  const filters: any[] = [eq(comicComments.comicId, comicId)];
  if (hidden.length) filters.push(notInArray(comicComments.userId, hidden));
  if (reported.length) filters.push(notInArray(comicComments.id, reported));
  const rows = await db.select({
    id: comicComments.id, content: comicComments.content, createdAt: comicComments.createdAt,
    userId: comicComments.userId,
  }).from(comicComments).where(and(...filters)).orderBy(desc(comicComments.createdAt)).limit(pagination.limit).offset(pagination.offset);
  const enriched = await Promise.all(rows.map(async (cm) => {
    const [u] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, cm.userId));
    return { ...cm, author: u ? { id: u.id, name: u.name } : null };
  }));
  res.json(enriched);
});

/** Agregar comentario a un cómic público. */
socialRouter.post("/comics/:id/comments", async (req, res) => {
  const comicId = Number(req.params.id);
  const [c] = await db.select().from(comics).where(and(eq(comics.id, comicId), eq(comics.isPublic, true)));
  if (!c) throw httpError(404, "Cómic público no encontrado");
  const { content } = z.object({ content: z.string().trim().min(1).max(500) }).parse(req.body);
  if (await isBlockedBetween(req.user!.id, c.userId)) throw httpError(403, "No puedes comentar en los cómics de este creador.");
  assertAllowed(content);
  const [cm] = await db.insert(comicComments).values({ comicId, userId: req.user!.id, content }).returning();
  if (c.userId !== req.user!.id) {
    await createNotification(c.userId, "comment", "Nuevo comentario en tu cómic", `${req.user!.name} comentó en "${c.title}"`, { comicId, commentId: cm.id }).catch(() => {});
  }
  res.status(201).json(cm);
});

/** Perfil público de creador. */
socialRouter.get("/creador/:userId", async (req, res) => {
  const { userId } = z.object({ userId: z.string() }).parse(req.params);
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw httpError(404, "Usuario no encontrado");
  if (req.user!.id !== userId && (await isBlockedBetween(req.user!.id, userId))) throw httpError(404, "Usuario no encontrado");
  if ((await suspendedIds([userId])).has(userId)) throw httpError(404, "Usuario no encontrado");
  const rows = await db.select({
    id: comics.id, title: comics.title, synopsis: comics.synopsis, style: comics.style,
    coverUrl: comics.coverUrl, createdAt: comics.createdAt, publishedAt: comics.publishedAt,
  }).from(comics).where(and(eq(comics.userId, userId), eq(comics.isPublic, true))).orderBy(desc(comics.publishedAt ?? comics.createdAt));
  const [[{ count: followerCount }], [{ count: followingCount }]] = await Promise.all([
    db.select({ count: count() }).from(userFollowers).where(eq(userFollowers.followingId, userId)),
    db.select({ count: count() }).from(userFollowers).where(eq(userFollowers.followerId, userId)),
  ]);
  const [myFollow] = await db.select().from(userFollowers).where(and(eq(userFollowers.followingId, userId), eq(userFollowers.followerId, req.user!.id)));
  res.json({
    author: { id: u.id, name: u.name },
    comics: rows,
    followerCount: Number(followerCount),
    followingCount: Number(followingCount),
    followingByMe: !!myFollow,
  });
});

/** Seguir / dejar de seguir a un creador. */
socialRouter.post("/creador/:userId/follow", async (req, res) => {
  const { userId } = z.object({ userId: z.string() }).parse(req.params);
  if (userId === req.user!.id) throw httpError(400, "No puedes seguirte a ti mismo");
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw httpError(404, "Usuario no encontrado");
  if (await isBlockedBetween(req.user!.id, userId)) throw httpError(403, "No puedes seguir a este creador.");
  const existing = await db.select().from(userFollowers).where(and(eq(userFollowers.followingId, userId), eq(userFollowers.followerId, req.user!.id)));
  if (existing.length) {
    await db.delete(userFollowers).where(and(eq(userFollowers.followingId, userId), eq(userFollowers.followerId, req.user!.id)));
    res.json({ following: false });
  } else {
    await db.insert(userFollowers).values({ followerId: req.user!.id, followingId: userId });
    res.json({ following: true });
    if (userId !== req.user!.id) {
      await createNotification(userId, "follow", "Nuevo seguidor", `${req.user!.name} ahora te sigue en ComicKlu`, { followingId: req.user!.id }).catch(() => {});
    }
  }
});

/** Remix (fork) de un cómic público a tu propia biblioteca. */
socialRouter.post("/comics/:id/remix", async (req, res) => {
  const comicId = Number(req.params.id);
  const [c] = await db.select().from(comics).where(and(eq(comics.id, comicId), eq(comics.isPublic, true)));
  if (!c) throw httpError(404, "Cómic público no encontrado");
  if (await isBlockedBetween(req.user!.id, c.userId)) throw httpError(403, "No puedes usar los cómics de este creador.");
  const currentCount = await db.select({ n: count() }).from(comics).where(eq(comics.userId, req.user!.id));
  if (Number((currentCount[0] as any).n) >= PLANS[effectivePlan(req.user!)].limits.comics) {
    return res.status(402).json({ message: "Límite de cómics alcanzado para tu plan." });
  }
  const { panels } = await import("../../shared/schema");
  const panelRows = await db.select().from(panels).where(eq(panels.comicId, comicId)).orderBy(asc(panels.position));
  const [nuevo] = await db.insert(comics).values({
    userId: req.user!.id,
    title: `Remix de ${c.title}`,
    synopsis: c.synopsis,
    story: c.story,
    style: c.style,
    settings: c.settings,
    coverUrl: c.coverUrl,
    isPublic: false,
  }).returning();
  if (panelRows.length) {
    await db.insert(panels).values(panelRows.map((p, i) => ({
      comicId: nuevo.id, position: i, imageUrl: p.imageUrl, caption: p.caption,
      dialogue: p.dialogue, prompt: p.prompt, voiceUrl: p.voiceUrl,
    })));
  }
  res.status(201).json({ id: nuevo.id });
});

/** Obtener código de referido del usuario (crear si no existe). */
socialRouter.get("/referrals/me", async (req, res) => {
  let [r] = await db.select().from(referrals).where(eq(referrals.ownerId, req.user!.id));
  if (!r) {
    const code = `PF-${req.user!.id.slice(0, 6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    [r] = await db.insert(referrals).values({ code, ownerId: req.user!.id }).returning();
  }
  res.json({ code: r.code });
});

/** Canjear un código de referido (valida que exista y no sea propio). */
socialRouter.post("/referrals/claim", async (req, res) => {
  const { code } = z.object({ code: z.string().min(3) }).parse(req.body);
  const [r] = await db.select().from(referrals).where(eq(referrals.code, code.toUpperCase()));
  if (!r) throw httpError(404, "Código de referido no válido");
  if (r.ownerId === req.user!.id) throw httpError(400, "No puedes usar tu propio código");
  res.json({ valid: true, ownerId: r.ownerId });
});
// ---------- Moderación: denuncias y bloqueos (App Store 1.2) ----------

/** Con este número de denuncias distintas, el contenido se oculta automáticamente hasta que lo revise administración. */
export const AUTO_HIDE_REPORTS = 3;

/** Comentarios ocultos por acumular denuncias abiertas. */
async function hiddenCommentIds(comicId: number): Promise<number[]> {
  try {
    const { rows } = await (await import("../db")).pool.query<{ id: number }>(
      `SELECT cc.id FROM comic_comments cc
         JOIN content_reports r ON r.target_type = 'comment' AND r.target_id = cc.id::text AND r.status IN ('open', 'actioned')
        WHERE cc.comic_id = $1 GROUP BY cc.id HAVING count(*) >= $2 OR bool_or(r.status = 'actioned')`, [comicId, AUTO_HIDE_REPORTS]);
    return rows.map((r) => r.id);
  } catch (e) {
    if (missingComplianceTable(e)) return [];
    throw e;
  }
}

export const REPORT_REASONS = ["sexual", "menores", "odio", "acoso", "violencia", "spam", "derechos", "datos_personales", "otro"] as const;

/** Denunciar un cómic, un comentario o un usuario. Una denuncia por persona y elemento. */
socialRouter.post("/report", async (req, res) => {
  const body = z.object({
    targetType: z.enum(["comic", "comment", "user"]),
    targetId: z.union([z.string().trim().min(1).max(64), z.number().int().positive()]).transform(String),
    reason: z.enum(REPORT_REASONS),
    details: z.string().trim().max(1000).default(""),
  }).parse(req.body);

  let targetUserId: string | null = null;
  if (body.targetType === "comic") {
    const [c] = await db.select({ userId: comics.userId, isPublic: comics.isPublic }).from(comics).where(eq(comics.id, Number(body.targetId) || 0));
    if (!c || !c.isPublic) throw httpError(404, "Cómic no encontrado");
    targetUserId = c.userId;
  } else if (body.targetType === "comment") {
    const [cm] = await db.select({ userId: comicComments.userId }).from(comicComments).where(eq(comicComments.id, Number(body.targetId) || 0));
    if (!cm) throw httpError(404, "Comentario no encontrado");
    targetUserId = cm.userId;
  } else {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, body.targetId));
    if (!u) throw httpError(404, "Usuario no encontrado");
    targetUserId = u.id;
  }
  if (targetUserId === req.user!.id) throw httpError(400, "No puedes denunciar tu propio contenido.");

  try {
    await db.insert(contentReports).values({
      reporterId: req.user!.id, targetType: body.targetType, targetId: body.targetId, targetUserId,
      reason: body.reason, details: body.details,
    }).onConflictDoNothing();
  } catch (e) {
    if (missingComplianceTable(e)) throw httpError(503, "Las denuncias aún no están activas en este servidor. Escríbenos al correo de soporte.");
    throw e;
  }

  // Ocultación automática del cómic si acumula denuncias de varias personas (revisión humana después).
  if (body.targetType === "comic") {
    const [{ n }] = await db.select({ n: count() }).from(contentReports)
      .where(and(eq(contentReports.targetType, "comic"), eq(contentReports.targetId, body.targetId), eq(contentReports.status, "open")));
    if (Number(n) >= AUTO_HIDE_REPORTS) await db.update(comics).set({ isPublic: false }).where(eq(comics.id, Number(body.targetId)));
  }
  // Notifica a administración (cuentas admin) para que responda a tiempo.
  const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
  await Promise.all(admins.map((a) => createNotification(a.id, "system", "Nueva denuncia", `Denuncia de ${body.targetType} por «${body.reason}». Revísala en Administración.`, { report: true }).catch(() => {})));
  res.status(201).json({ ok: true, message: "Gracias. Revisaremos la denuncia en un plazo máximo de 24 horas." });
});

/** Bloquear a un usuario: deja de verse su contenido y no puede interactuar contigo. */
socialRouter.post("/block/:userId", async (req, res) => {
  const { userId } = z.object({ userId: z.string().min(1).max(64) }).parse(req.params);
  if (userId === req.user!.id) throw httpError(400, "No puedes bloquearte a ti mismo.");
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (!u) throw httpError(404, "Usuario no encontrado");
  try {
    await db.insert(userBlocks).values({ blockerId: req.user!.id, blockedId: userId }).onConflictDoNothing();
  } catch (e) {
    if (missingComplianceTable(e)) throw httpError(503, "El bloqueo aún no está activo en este servidor.");
    throw e;
  }
  // Se rompe el seguimiento en ambos sentidos.
  await db.delete(userFollowers).where(or(
    and(eq(userFollowers.followerId, req.user!.id), eq(userFollowers.followingId, userId)),
    and(eq(userFollowers.followerId, userId), eq(userFollowers.followingId, req.user!.id)),
  ));
  res.json({ blocked: true });
});

socialRouter.delete("/block/:userId", async (req, res) => {
  const { userId } = z.object({ userId: z.string().min(1).max(64) }).parse(req.params);
  try {
    await db.delete(userBlocks).where(and(eq(userBlocks.blockerId, req.user!.id), eq(userBlocks.blockedId, userId)));
  } catch (e) {
    if (!missingComplianceTable(e)) throw e;
  }
  res.json({ blocked: false });
});

/** Usuarios que bloqueé (para poder desbloquearlos desde Cuenta). */
socialRouter.get("/blocks", async (req, res) => {
  try {
    const rows = await db.select({ id: users.id, name: users.name, blockedAt: userBlocks.createdAt })
      .from(userBlocks).innerJoin(users, eq(userBlocks.blockedId, users.id))
      .where(eq(userBlocks.blockerId, req.user!.id)).orderBy(desc(userBlocks.createdAt));
    res.json(rows);
  } catch (e) {
    if (missingComplianceTable(e)) return void res.json([]);
    throw e;
  }
});

/** Borrar un comentario: su autor o el autor del cómic. */
socialRouter.delete("/comics/:id/comments/:commentId", async (req, res) => {
  const comicId = Number(req.params.id);
  const commentId = Number(req.params.commentId);
  const [row] = await db.select({ authorId: comicComments.userId, ownerId: comics.userId }).from(comicComments)
    .innerJoin(comics, eq(comicComments.comicId, comics.id))
    .where(and(eq(comicComments.id, commentId), eq(comicComments.comicId, comicId)));
  if (!row) throw httpError(404, "Comentario no encontrado");
  if (row.authorId !== req.user!.id && row.ownerId !== req.user!.id) throw httpError(403, "Solo el autor del comentario o del cómic puede borrarlo.");
  await db.delete(comicComments).where(eq(comicComments.id, commentId));
  res.json({ ok: true });
});
