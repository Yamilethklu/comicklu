import { useState } from "react";
import { Button, Field, Notice, Screen, Subtitle } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

export default function Forgot() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!email.trim()) return setError("Escribe tu correo.");
    setBusy(true); setError(null);
    try { await api("POST", "/api/auth/forgot", { email: email.trim().toLowerCase() }); setDone(true); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  return (
    <Screen>
      <Subtitle>Te enviaremos un enlace para elegir una contraseña nueva. Vale 1 hora.</Subtitle>
      {done ? <Notice kind="ok">Si existe una cuenta con ese correo, te llegará el enlace en unos minutos. Revisa también la carpeta de spam.</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Field label="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Button title="Enviar enlace" onPress={submit} busy={busy} disabled={done} />
    </Screen>
  );
}
