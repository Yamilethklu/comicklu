import { useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { useMe } from "@/lib/hooks";

export interface ConsentValues { acceptTerms: boolean; ageConfirmed: boolean; aiConsent: boolean }

/** Casillas de consentimiento (registro y re-aceptación). Ninguna viene marcada de antemano. */
export function ConsentFields({ value, onChange, showTerms = true }: { value: ConsentValues; onChange: (v: ConsentValues) => void; showTerms?: boolean }) {
  const set = (k: keyof ConsentValues) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.checked });
  return (
    <fieldset className="space-y-2 rounded-lg border-2 border-ink/15 p-3 text-sm">
      <legend className="px-1 text-xs font-extrabold uppercase tracking-wide text-ink/60">Privacidad</legend>
      {showTerms && <>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={value.acceptTerms} onChange={set("acceptTerms")} required />
          <span>Acepto los <Link href="/terminos" className="font-bold underline">Términos</Link>, el <Link href="/privacidad" className="font-bold underline">Aviso de privacidad</Link> y las <Link href="/normas" className="font-bold underline">Normas de la comunidad</Link>.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={value.ageConfirmed} onChange={set("ageConfirmed")} required />
          <span>Tengo 13 años o más y, si soy menor de edad, cuento con el permiso de mi madre, padre o tutor.</span>
        </label>
      </>}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={value.aiConsent} onChange={set("aiConsent")} />
        <span>Autorizo enviar mis ideas, textos e imágenes de referencia a los <Link href="/privacidad" className="font-bold underline">proveedores de IA</Link> (como Cloudflare) para generar mis historietas. Sin este permiso no se puede usar la IA; puedes cambiarlo en Cuenta.</span>
      </label>
    </fieldset>
  );
}

/**
 * Pide aceptar términos/privacidad (cuando faltan o cambiaron) y el permiso de IA (cuando se intenta usar la IA
 * sin haberlo dado). Se muestra en las páginas privadas.
 */
export function ConsentGate() {
  const { me } = useMe();
  const qc = useQueryClient();
  const [aiAsked, setAiAsked] = useState(false);
  const [v, setV] = useState<ConsentValues>({ acceptTerms: false, ageConfirmed: false, aiConsent: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const open = () => setAiAsked(true);
    window.addEventListener("comicklu:consent-required", open);
    return () => window.removeEventListener("comicklu:consent-required", open);
  }, []);

  const c = me?.consent;
  if (!me?.user || !c) return null;
  const needsTerms = c.needsTerms;
  const showAi = needsTerms || (aiAsked && c.needsAiConsent);
  if (!needsTerms && !showAi) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (needsTerms) await api("POST", "/api/auth/consent", v);
      else await api("POST", "/api/auth/ai-consent", { granted: v.aiConsent });
      await qc.invalidateQueries({ queryKey: ["me"] });
      setAiAsked(false);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/60 p-4" role="dialog" aria-modal="true" aria-labelledby="consent-title">
      <form onSubmit={submit} className="frame max-h-[90vh] w-full max-w-lg overflow-y-auto bg-white p-6 shadow-hard-lg">
        <ShieldCheck className="h-8 w-8" aria-hidden />
        <h2 id="consent-title" className="mt-2 font-display text-3xl tracking-wide">{needsTerms ? "Actualizamos nuestras condiciones" : "Permiso para usar la IA"}</h2>
        <p className="mt-1 text-sm text-ink/70">{needsTerms
          ? "Para seguir usando ComicKlu revisa y acepta los documentos. El permiso de IA es opcional, pero sin él no podrás generar con IA."
          : "Para generar historias, imágenes y voces enviamos tus textos e imágenes de referencia a proveedores de IA. No enviamos tu nombre ni tu correo."}</p>
        <div className="mt-4"><ConsentFields value={v} onChange={setV} showTerms={needsTerms} /></div>
        {error && <p role="alert" className="mt-3 rounded-lg border-2 border-ink bg-pop/15 px-3 py-2 text-sm font-semibold">{error}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {!needsTerms && <button type="button" className="btn-ghost" onClick={() => setAiAsked(false)}>Ahora no</button>}
          <button className="btn-pop" disabled={busy || (!needsTerms && !v.aiConsent)}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}{needsTerms ? "Aceptar y continuar" : "Permitir"}
          </button>
        </div>
      </form>
    </div>
  );
}
