import { useCallback, useState } from "react";
import { Alert, Text } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Application from "expo-application";
import { Button, Card, Field, Notice, Screen } from "@/components/ui";
import { UsageMeter } from "@/components/UsageMeter";
import { VerifyEmailBanner } from "@/components/VerifyEmailBanner";
import { colors } from "@/components/theme";
import { useAuth } from "@/lib/auth";
import { errMsg } from "@/lib/api";
import { EXTERNAL_CHECKOUT, API_URL } from "@/lib/config";
import { LEGAL, openSite } from "@/lib/links";
import { isUnlimited } from "@/lib/types";

export default function Account() {
  const { me, config, refresh, logout, deleteAccount } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => { refresh().catch(() => {}); }, [refresh]));

  const plan = me?.effectivePlan ? config?.plans[me.effectivePlan] : undefined;
  const m = me?.limits?.monthly;
  const u = me?.usage;
  const admin = me?.user?.role === "admin";

  async function destroy() {
    if (!password) return setError("Escribe tu contraseña para confirmar.");
    Alert.alert("¿Eliminar tu cuenta?", "Se borrarán tu cuenta, tus historietas e imágenes de forma permanente. Si tienes una suscripción, se cancelará. No se puede deshacer.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Eliminar definitivamente", style: "destructive", onPress: async () => {
        setBusy(true); setError(null);
        try { await deleteAccount(password); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
      } },
    ]);
  }

  return (
    <Screen>
      <VerifyEmailBanner />
      <Card>
        <Text style={{ fontSize: 20, fontWeight: "800", color: colors.ink }}>{me?.user?.name}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>{me?.user?.email}</Text>
        <Text style={{ marginTop: 10, fontWeight: "700", color: colors.ink }}>Plan: {admin ? "Administrador" : plan?.name ?? "Gratis"}</Text>
        {me?.user?.currentPeriodEnd && !admin ? (
          <Text style={{ color: colors.muted, marginTop: 2 }}>
            {me.user.cancelAtPeriodEnd ? "Termina el " : "Se renueva el "}{new Date(me.user.currentPeriodEnd).toLocaleDateString("es")}
          </Text>
        ) : null}
      </Card>

      <Card>
        <Text style={{ fontWeight: "800", color: colors.ink, marginBottom: 12 }}>Consumo de este mes</Text>
        <UsageMeter label="Guiones con IA" used={u?.story ?? 0} limit={m?.story} />
        <UsageMeter label="Imágenes con IA" used={u?.image ?? 0} limit={m?.image} />
        <UsageMeter label="Voces con IA" used={u?.voice ?? 0} limit={m?.voice} />
        <UsageMeter label="Descargas PDF" used={u?.pdf ?? 0} limit={m?.pdf} />
        <UsageMeter label="Videos" used={u?.video ?? 0} limit={m?.video} />
        <UsageMeter label="Historietas guardadas" used={me?.comics ?? 0} limit={me?.limits?.comics} />
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {isUnlimited(m?.image) ? "Tu cuenta no tiene tope." : "Los cupos se renuevan automáticamente el día 1 de cada mes."}
        </Text>
      </Card>

      {!admin && me?.effectivePlan !== "premium" ? (
        <Card>
          <Text style={{ fontWeight: "800", color: colors.ink, marginBottom: 6 }}>¿Necesitas más?</Text>
          <Text style={{ color: colors.muted, marginBottom: EXTERNAL_CHECKOUT ? 10 : 0 }}>
            Pro y Premium amplían imágenes, guiones, voces, PDF y video. Tu plan es el mismo en la web y en la app.
          </Text>
          {EXTERNAL_CHECKOUT ? <Button title="Ver planes" variant="secondary" onPress={() => openSite("/precios")} /> : null}
        </Card>
      ) : null}

      <Card>
        <Button title="Política de privacidad" variant="ghost" onPress={() => openSite(LEGAL.privacy)} />
        <Button title="Términos de uso" variant="ghost" onPress={() => openSite(LEGAL.terms)} />
        <Button title="Normas de la comunidad" variant="ghost" onPress={() => openSite(LEGAL.rules)} />
        <Button title="Soporte y contacto" variant="ghost" onPress={() => openSite(LEGAL.support)} />
      </Card>

      <Button title="Cerrar sesión" variant="secondary" onPress={logout} />

      <Card style={{ marginTop: 24, borderColor: colors.red }}>
        <Text style={{ fontWeight: "800", color: colors.red, marginBottom: 6 }}>Eliminar cuenta</Text>
        <Text style={{ color: colors.muted, marginBottom: 10 }}>Borra tu cuenta y todos tus datos personales, historietas e imágenes.</Text>
        {error ? <Notice kind="error">{error}</Notice> : null}
        {confirming ? (
          <>
            <Field label="Contraseña" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
            <Button title="Eliminar mi cuenta" variant="danger" busy={busy} onPress={destroy} />
          </>
        ) : <Button title="Quiero eliminar mi cuenta" variant="secondary" onPress={() => setConfirming(true)} />}
      </Card>

      <Text style={{ textAlign: "center", color: colors.muted, fontSize: 12, marginTop: 16 }}>
        ComicKlu {Application.nativeApplicationVersion ?? ""} ({Application.nativeBuildVersion ?? "dev"}) · {API_URL.replace("https://", "")}
      </Text>
    </Screen>
  );
}
