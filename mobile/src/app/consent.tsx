import { useState } from "react";
import { Text } from "react-native";
import { Button, Notice, Screen, Subtitle } from "@/components/ui";
import { Check } from "@/components/Check";
import { useAuth } from "@/lib/auth";
import { api, errMsg } from "@/lib/api";
import { LEGAL, openSite } from "@/lib/links";

/** Para cuentas creadas antes de los términos actuales: /api/auth/me devuelve consent.needsTerms = true. */
export default function Consent() {
  const { refresh, logout } = useAuth();
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = (t: string, path: string) => <Text onPress={() => openSite(path)} style={{ textDecorationLine: "underline", fontWeight: "700" }}>{t}</Text>;

  async function submit() {
    if (!terms || !age) return setError("Acepta los términos y confirma tu edad para continuar.");
    setBusy(true); setError(null);
    try { await api("POST", "/api/auth/consent", { acceptTerms: true, ageConfirmed: true, aiConsent: ai }); await refresh(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  return (
    <Screen>
      <Subtitle>Actualizamos nuestras condiciones. Revisa y acepta para seguir usando ComicKlu.</Subtitle>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Check value={terms} onChange={setTerms}>Acepto los {link("Términos", LEGAL.terms)}, la {link("Política de privacidad", LEGAL.privacy)} y las {link("Normas de la comunidad", LEGAL.rules)}.</Check>
      <Check value={age} onChange={setAge}>Tengo 13 años o más.</Check>
      <Check value={ai} onChange={setAi}>Permito que mis ideas, textos e imágenes de referencia se envíen a servicios de inteligencia artificial de terceros para generar mis historietas. (Opcional: sin este permiso no se puede usar la IA.)</Check>
      <Button title="Aceptar y continuar" onPress={submit} busy={busy} />
      <Button title="Cerrar sesión" variant="ghost" onPress={logout} style={{ marginTop: 8 }} />
    </Screen>
  );
}
