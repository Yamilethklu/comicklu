import { useState } from "react";
import { Text, View } from "react-native";
import { Button, Row } from "./ui";
import { colors, radius } from "./theme";
import { useAuth } from "@/lib/auth";
import { api, errMsg } from "@/lib/api";

/**
 * Aviso mientras el correo no esté confirmado: el servidor bloquea la IA y las descargas
 * (403 email_unverified) hasta abrir el enlace del correo. No pide suscripción ni tarjeta.
 */
export function VerifyEmailBanner() {
  const { me, refresh } = useAuth();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me?.user || me.user.emailVerified !== false) return null;
  return (
    <View style={{ backgroundColor: "#fff8d6", borderRadius: radius.s, borderWidth: 1.5, borderColor: colors.yellow, padding: 12, marginBottom: 12 }}>
      <Text style={{ color: colors.ink, fontWeight: "700", marginBottom: 4 }}>Confirma tu correo</Text>
      <Text style={{ color: colors.ink, marginBottom: 8 }}>
        Te enviamos un enlace a {me.user.email}. Ábrelo para usar la IA y las descargas. Revisa también la carpeta de spam.
      </Text>
      {msg ? <Text style={{ color: colors.muted, marginBottom: 8 }}>{msg}</Text> : null}
      <Row>
        <Button small title="Ya lo confirmé" onPress={() => refresh().then(() => setMsg("Si aún aparece este aviso, abre el enlace del correo."))} />
        <Button small variant="secondary" title="Reenviar enlace" busy={busy} onPress={async () => {
          setBusy(true);
          try { await api("POST", "/api/auth/verify/resend", {}); setMsg("Enlace enviado. Puede tardar un par de minutos."); }
          catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
        }} />
      </Row>
    </View>
  );
}
