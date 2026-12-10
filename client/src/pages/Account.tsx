import { useEffect, useState } from "react";
import { Loader2, CreditCard } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg } from "@/lib/api";
import { allowNativeCheckout, openExternal } from "@/lib/native";
import { useConfig, useMe } from "@/lib/hooks";
import { Page, ErrorNote } from "@/components/Layout";
import { PLANS, METRIC_LABEL, formatLimit, formatUsage, isUnlimited, type Metric } from "@shared/plans";
import type { CreditPackage, CreditBalance } from "@/lib/types";

const STATUS: Record<string, string> = {
  active: "Activa", trialing: "En prueba", past_due: "Pago pendiente", canceled: "Cancelada",
  unpaid: "Sin pagar", incomplete: "Incompleta", incomplete_expired: "Expirada", paused: "En pausa",
};

export default function Account() {
  const { me, user, refetch } = useMe();
  const cfg = useConfig();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [, nav] = useLocation();
  const [pw, setPw] = useState({ current: "", next: "" });
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [delPw, setDelPw] = useState("");
  const [delOpen, setDelOpen] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("checkout") !== "success") return;
    window.history.replaceState({}, "", "/account");
    setWelcome(true);
    api("POST", "/api/billing/sync").then(() => qc.invalidateQueries({ queryKey: ["me"] })).catch((e) => setError(errMsg(e)));
  }, [qc]);

  const { data: creditBalance, isError: creditError, refetch: reloadCredits } = useQuery<CreditBalance>({
    queryKey: ["credits-balance", user?.id],
    queryFn: () => api<CreditBalance>("GET", "/api/billing/credits/balance"),
  });
  const { data: creditPackages } = useQuery<CreditPackage[]>({
    queryKey: ["credits-packages", user?.id],
    queryFn: () => api<CreditPackage[]>("GET", "/api/billing/credits/packages"),
  });

  const history = useQuery({queryKey:["credits-history",user?.id],enabled:!!user,queryFn:()=>api<{id:number;type:string;amount:number;createdAt:string}[]>("GET","/api/billing/credits/history")});
  const buyCredits = async (pkg: CreditPackage) => {
    try {
      const { url } = await api<{ url: string }>("POST", "/api/billing/credits/purchase", { packageId: pkg.id });
      await openExternal(url);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  if (!user || !me) return null;
  const plan = PLANS[me.effectivePlan ?? "free"];
  const hasSub = !!user.subscriptionStatus && user.plan !== "free";

  const portal = async () => {
    setBusy(true); setError(null);
    try { await openExternal((await api<{ url: string }>("POST", "/api/billing/portal")).url); setBusy(false); }
    catch (e) { setError(errMsg(e)); setBusy(false); }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault(); setPwMsg(null);
    try {
      await api("POST", "/api/auth/password", { current: pw.current, password: pw.next });
      setPw({ current: "", next: "" }); setPwMsg({ ok: true, text: "Contraseña actualizada. Se cerró tu sesión en otros dispositivos." });
    } catch (err) { setPwMsg({ ok: false, text: errMsg(err) }); }
  };
  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault(); setDelError(null);
    if (!confirm("Se borrarán tu cuenta, tus cómics y tus archivos. No se puede deshacer. ¿Continuar?")) return;
    try {
      await api("DELETE", "/api/auth/account", { password: delPw });
      qc.clear(); nav("/");
    } catch (err) { setDelError(errMsg(err)); }
  };
  const liveSub = me.effectivePlan !== "free";

  return (
    <Page>
      <h1 className="font-display text-5xl tracking-wide">Mi cuenta</h1>
      {welcome && (
        <p className="mt-4 rounded-lg border-2 border-ink bg-mint/40 px-3 py-2 text-sm font-semibold" role="status">
          Has vuelto de Stripe. Estamos verificando el pago y la activación de tu plan{me.effectivePlan === "free" ? "; si no cambia, pulsa Actualizar." : "."}
          <button className="ml-2 underline" onClick={() => refetch()}>Actualizar</button>
        </p>
      )}
      {user.hasBilling && me.effectivePlan === "free" && <p role="status" className="mt-4 rounded-lg border-2 border-ink bg-sun/40 p-3 text-sm font-semibold">Tu plan de pago no está vigente o tiene un cobro pendiente. Puedes seguir entrando a tu biblioteca en modo Gratis y recuperar el acceso Premium o Pro desde «Administrar suscripción».</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <Link href="/dashboard" className="btn-sun">Ir a mi estudio privado</Link>
        <Link href="/precios" className="btn-ghost">Comparar planes</Link>
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="frame p-6" aria-labelledby="perfil">
          <h2 id="perfil" className="text-xl font-extrabold">Perfil</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div><dt className="font-bold">Nombre</dt><dd>{user.name}</dd></div>
            <div><dt className="font-bold">Correo</dt><dd>{user.email}</dd></div>
          </dl>
        </section>

        <section className="frame bg-sun/40 p-6" aria-labelledby="suscripcion">
          <h2 id="suscripcion" className="text-xl font-extrabold">Suscripción</h2>
          <p className="mt-2 font-display text-4xl tracking-wide">{plan.name}</p>
          {hasSub && (
            <ul className="mt-2 space-y-1 text-sm">
              <li>Estado: <strong>{STATUS[user.subscriptionStatus!] ?? user.subscriptionStatus}</strong></li>
              {user.currentPeriodEnd && (
                <li>{user.cancelAtPeriodEnd ? "Termina el" : "Se renueva el"} <strong>{new Date(user.currentPeriodEnd).toLocaleDateString("es", { dateStyle: "long" })}</strong></li>
              )}
              {user.cancelAtPeriodEnd && <li>Tu suscripción no se renovará. Conservas el plan hasta esa fecha.</li>}
              {user.subscriptionStatus === "past_due" && <li className="font-bold">No pudimos cobrar tu último pago. Actualiza tu método de pago para no perder el plan.</li>}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            {user.hasBilling && cfg?.stripe && allowNativeCheckout && (
              <button className="btn-pop" onClick={portal} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Administrar suscripción</button>
            )}
            {allowNativeCheckout && me.effectivePlan !== "premium" && !hasSub && <Link href="/precios" className="btn-pop">Mejorar plan</Link>}
          </div>
          <ErrorNote message={error} />
        </section>
      </div>

      <section className="frame mt-6 p-6" aria-labelledby="uso">
        <h2 id="uso" className="text-xl font-extrabold">Uso de este mes</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Meter label="Cómics guardados" used={me.comics ?? 0} limit={me.limits?.comics ?? plan.limits.comics} />
          {(Object.keys(plan.limits.monthly) as Metric[]).map((m) => (
            <Meter key={m} label={METRIC_LABEL[m][0].toUpperCase() + METRIC_LABEL[m].slice(1)} used={me.usage?.[m] ?? 0} limit={me.limits?.monthly?.[m] ?? plan.limits.monthly[m]} />
          ))}
        </div>
        <p className="mt-4 text-xs text-ink/60">Los contadores mensuales se reinician el día 1 de cada mes (UTC).</p>
      </section>

      <section className="frame mt-6 p-6" aria-labelledby="creditos">
        <h2 id="creditos" className="text-xl font-extrabold">
          <CreditCard className="mr-2 h-5 w-5" aria-hidden />KluCredits (pago único)
        </h2>
        <p className="mt-1 text-sm text-ink/70">Compra paquetes de créditos para usar la IA sin necesidad de suscripción. Los créditos no expiran.</p>
        <div className="mt-4">
          {user.role === "admin" ? <p className="mb-4 font-bold">Acceso administrativo sin límite interno de generación.</p> : null}
          {creditError ? <p role="alert">No se pudo consultar el saldo. <button className="underline" onClick={()=>void reloadCredits()}>Reintentar</button></p> : creditBalance ? (
            <div className="flex items-center gap-3 mb-4">
              <span className="font-bold text-ink">{creditBalance.balance}</span>
              <span className="text-sm text-ink/60">créditos disponibles</span>
            </div>
          ) : (
            <div className="mt-4 grid place-items-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
          )}
          {creditPackages && (
            <div className="grid gap-3 sm:grid-cols-3">
              {creditPackages.map((pkg) => (
                <div key={pkg.id} className="frame p-4 flex flex-col items-center text-center hover:shadow-hard-sm transition">
                  <span className="text-3xl font-extrabold">{pkg.credits}</span>
                  <span className="text-xs text-ink/60 mt-1">créditos</span>
                  <span className="mt-2 text-lg font-bold">${(pkg.priceCents / 100).toFixed(2)} USD</span>
                  <button
                    key={pkg.id}
                    onClick={() => buyCredits(pkg)}
                    className="mt-3 btn-pop w-full text-sm"
                    disabled={!cfg?.stripe}
                  >
                    {!cfg?.stripe ? "Pagos no disponibles" : "Comprar"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="frame mt-6 p-6">
        <h2 className="text-xl font-extrabold">Historial de KluCredits</h2>
        <p className="mt-2 text-sm">Últimos 100 movimientos de tu cuenta.</p>
        {history.isLoading && <p>Cargando movimientos…</p>}
        {history.isError && <p role="alert">No se pudo cargar el historial. <button className="underline" onClick={()=>void history.refetch()}>Reintentar</button></p>}
        {history.data?.length===0 && <p className="mt-3">Todavía no tienes movimientos.</p>}
        <div className="overflow-x-auto"><table className="mt-4 w-full text-left text-sm"><thead><tr><th>Fecha</th><th>Movimiento</th><th>Créditos</th></tr></thead><tbody>{history.data?.map(x=><tr key={x.id} className="border-b border-ink/20"><td className="py-2">{new Date(x.createdAt).toLocaleString("es-MX")}</td><td>{({purchase:"Compra",refund:"Devolución",usage:"Consumo"} as Record<string,string>)[x.type]??x.type}</td><td>{x.amount}</td></tr>)}</tbody></table></div>
      </section>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="frame p-6" aria-labelledby="clave">
          <h2 id="clave" className="text-xl font-extrabold">Cambiar contraseña</h2>
          <form onSubmit={changePassword} className="mt-3 space-y-3">
            <div>
              <label className="label" htmlFor="cur">Contraseña actual</label>
              <input id="cur" type="password" className="field" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" required />
            </div>
            <div>
              <label className="label" htmlFor="new">Contraseña nueva</label>
              <input id="new" type="password" className="field" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" minLength={8} required />
            </div>
            {pwMsg && <p role={pwMsg.ok ? "status" : "alert"} className={`rounded-lg border-2 border-ink px-3 py-2 text-sm font-semibold ${pwMsg.ok ? "bg-mint/40" : "bg-pop/15"}`}>{pwMsg.text}</p>}
            <button className="btn-pop">Guardar contraseña</button>
          </form>
        </section>

        <PrivacySection aiGranted={!me?.consent?.needsAiConsent} onChanged={() => refetch()} />

        <section className="frame p-6" aria-labelledby="borrar">
          <h2 id="borrar" className="text-xl font-extrabold">Borrar mi cuenta</h2>
          <p className="mt-1 text-sm text-ink/70">Elimina tu cuenta, tus cómics y tus archivos de forma permanente.{liveSub && " Tu suscripción activa se cancelará de inmediato."}</p>
          {!delOpen ? (
            <button className="btn-ghost mt-3" onClick={() => setDelOpen(true)}>Quiero borrar mi cuenta</button>
          ) : (
            <form onSubmit={deleteAccount} className="mt-3 space-y-3">
              <div>
                <label className="label" htmlFor="delpw">Escribe tu contraseña para confirmar</label>
                <input id="delpw" type="password" className="field" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" required />
              </div>
              <ErrorNote message={delError} />
              <div className="flex gap-2">
                <button className="btn-pop" disabled={!delPw}>Borrar definitivamente</button>
                <button type="button" className="btn-ghost" onClick={() => { setDelOpen(false); setDelPw(""); setDelError(null); }}>Cancelar</button>
              </div>
            </form>
          )}
        </section>
      </div>
    </Page>
  );
}

/** Privacidad: permiso de IA, descarga de datos (ARCO/portabilidad) y usuarios bloqueados. */
function PrivacySection({ aiGranted, onChanged }: { aiGranted: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const blocks = useQuery({ queryKey: ["blocks"], queryFn: () => api<Array<{ id: string; name: string; blockedAt: string }>>("GET", "/api/social/blocks") });

  const toggleAi = async () => {
    setBusy("ai"); setMsg(null);
    try {
      await api("POST", "/api/auth/ai-consent", { granted: !aiGranted });
      onChanged();
      setMsg({ ok: true, text: aiGranted ? "Permiso de IA retirado. No enviaremos tus textos ni imágenes a proveedores de IA." : "Permiso de IA concedido." });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(null); }
  };
  const exportData = async () => {
    setBusy("export"); setMsg(null);
    try {
      const data = await api("GET", "/api/auth/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = `comicklu-mis-datos-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg({ ok: true, text: "Descarga lista: un archivo JSON con tu cuenta, cómics, consumo y actividad." });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(null); }
  };
  const unblock = async (id: string) => {
    setBusy(id);
    try { await api("DELETE", `/api/social/block/${id}`); await blocks.refetch(); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(null); }
  };

  return (
    <section className="frame p-6" aria-labelledby="privacidad">
      <h2 id="privacidad" className="text-xl font-extrabold">Privacidad y mis datos</h2>
      <div className="mt-3 space-y-4 text-sm">
        <div>
          <p className="font-bold">Permiso de IA: {aiGranted ? "concedido" : "no concedido"}</p>
          <p className="text-ink/70">Para generar con IA enviamos tus ideas, textos e imágenes de referencia a proveedores de IA (sin tu nombre ni tu correo). <Link href="/privacidad" className="underline">Más información</Link>.</p>
          <button className="btn-ghost mt-2" onClick={toggleAi} disabled={busy === "ai"}>{aiGranted ? "Retirar permiso" : "Dar permiso"}</button>
        </div>
        <div>
          <p className="font-bold">Mis datos</p>
          <p className="text-ink/70">Descarga una copia de los datos personales de tu cuenta.</p>
          <button className="btn-ghost mt-2" onClick={exportData} disabled={busy === "export"}>{busy === "export" && <Loader2 className="h-4 w-4 animate-spin" />}Descargar mis datos</button>
        </div>
        <div>
          <p className="font-bold">Usuarios bloqueados</p>
          {blocks.data?.length ? (
            <ul className="mt-1 space-y-1">
              {blocks.data.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 rounded border-2 border-ink/15 px-2 py-1">
                  <span className="truncate">{b.name}</span>
                  <button className="text-xs font-bold underline" onClick={() => unblock(b.id)} disabled={busy === b.id}>Desbloquear</button>
                </li>
              ))}
            </ul>
          ) : <p className="text-ink/70">No has bloqueado a nadie.</p>}
        </div>
        <p className="text-ink/70"><Link href="/privacidad" className="underline">Aviso de privacidad</Link> · <Link href="/terminos" className="underline">Términos</Link> · <Link href="/normas" className="underline">Normas</Link> · <Link href="/soporte" className="underline">Soporte</Link></p>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg border-2 border-ink px-3 py-2 font-semibold ${msg.ok ? "bg-mint/40" : "bg-pop/15"}`}>{msg.text}</p>}
      </div>
    </section>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit === 0 || isUnlimited(limit) ? 0 : Math.min(100, (used / limit) * 100);
  return (
    <div>
      <div className="flex justify-between text-sm font-bold"><span>{label}</span><span>{limit === 0 ? "No incluido" : formatUsage(used, limit, " / ")}</span></div>
      <div className="mt-1 h-3 overflow-hidden rounded-full border-2 border-ink bg-white" role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit} aria-label={label}>
        <div className={`h-full ${pct >= 100 ? "bg-pop" : "bg-zap"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
