import { useState, type FormEvent } from "react";
import { Flag, Loader2 } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { useToast } from "@/components/Toast";

const REASONS: Array<[string, string]> = [
  ["sexual", "Contenido sexual o desnudos"],
  ["menores", "Pone en riesgo a menores"],
  ["odio", "Odio o discriminación"],
  ["acoso", "Acoso o intimidación"],
  ["violencia", "Violencia o autolesiones"],
  ["datos_personales", "Datos personales o foto sin permiso"],
  ["derechos", "Infringe derechos de autor"],
  ["spam", "Spam o estafa"],
  ["otro", "Otro motivo"],
];

/** Botón «Denunciar» (App Store 1.2) para cómics y creadores. */
export function ReportButton({ targetType, targetId, label = "Denunciar", className = "" }: { targetType: "comic" | "comment" | "user"; targetId: string | number; label?: string; className?: string }) {
  const { user } = useMe();
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);

  if (!user) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    try {
      const r = await api<{ message: string }>("POST", "/api/social/report", { targetType, targetId: String(targetId), reason, details });
      show({ type: "success", title: "Denuncia enviada", message: r.message });
      setOpen(false); setReason(""); setDetails("");
    } catch (err) {
      show({ type: "error", title: "No se pudo enviar", message: errMsg(err) });
    } finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" onClick={(e) => { e.preventDefault(); setOpen(true); }} className={`inline-flex items-center gap-1 rounded p-1.5 text-xs font-bold text-ink/60 hover:text-pop ${className}`} aria-label={label} title={label}>
        <Flag className="h-4 w-4" aria-hidden />{label !== "Denunciar" || className.includes("with-text") ? <span>{label}</span> : null}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/60 p-4" role="dialog" aria-modal="true" aria-labelledby="report-title" onClick={() => setOpen(false)}>
          <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="frame w-full max-w-md bg-white p-6 shadow-hard-lg">
            <h2 id="report-title" className="font-display text-3xl tracking-wide">Denunciar</h2>
            <p className="mt-1 text-sm text-ink/70">Lo revisaremos en un máximo de 24 horas. Quien publicó el contenido no sabrá quién lo denunció.</p>
            <fieldset className="mt-4 space-y-1.5">
              <legend className="label">Motivo</legend>
              {REASONS.map(([k, t]) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="reason" value={k} checked={reason === k} onChange={() => setReason(k)} required /> {t}
                </label>
              ))}
            </fieldset>
            <label className="label mt-3" htmlFor="report-details">Detalles (opcional)</label>
            <textarea id="report-details" className="field" rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Cancelar</button>
              <button className="btn-pop" disabled={busy || !reason}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Enviar denuncia</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
