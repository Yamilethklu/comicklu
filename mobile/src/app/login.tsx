import { useRef, useState } from "react";
import { Image, Text, View, type TextInput } from "react-native";
import type { ComponentRef } from "react";
import { Link } from "expo-router";
import { Button, Field, Notice, Screen } from "@/components/ui";
import { colors } from "@/components/theme";
import { useAuth } from "@/lib/auth";
import { errMsg } from "@/lib/api";
import { LEGAL, openSite } from "@/lib/links";

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pass = useRef<ComponentRef<typeof TextInput>>(null);

  async function submit() {
    if (!email.trim() || !password) return setError("Escribe tu correo y tu contraseña.");
    setBusy(true); setError(null);
    try { await login(email, password); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={{ alignItems: "center", marginTop: 24, marginBottom: 28 }}>
        <Image source={require("../../assets/icon.png")} style={{ width: 96, height: 96, borderRadius: 22 }} accessibilityIgnoresInvertColors />
        <Text style={{ fontSize: 32, fontWeight: "900", color: colors.ink, marginTop: 14 }}>ComicKlu</Text>
        <Text style={{ color: colors.muted, fontSize: 16, marginTop: 4, textAlign: "center" }}>Crea historietas con IA. Tus proyectos son los mismos en la web y en la app.</Text>
      </View>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Field label="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address"
        textContentType="username" returnKeyType="next" onSubmitEditing={() => pass.current?.focus()} />
      <Field ref={pass} label="Contraseña" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password"
        textContentType="password" returnKeyType="go" onSubmitEditing={submit} />
      <Button title="Entrar" onPress={submit} busy={busy} />
      <View style={{ marginTop: 18, gap: 14, alignItems: "center" }}>
        <Link href="/forgot" style={{ color: colors.ink, fontWeight: "600", fontSize: 16 }}>¿Olvidaste tu contraseña?</Link>
        <Link href="/register" style={{ color: colors.ink, fontWeight: "800", fontSize: 16 }}>Crear cuenta gratis</Link>
      </View>
      <Text style={{ marginTop: 32, textAlign: "center", color: colors.muted }}>
        <Text onPress={() => openSite(LEGAL.privacy)} style={{ textDecorationLine: "underline" }}>Privacidad</Text>
        {"  ·  "}
        <Text onPress={() => openSite(LEGAL.terms)} style={{ textDecorationLine: "underline" }}>Términos</Text>
      </Text>
    </Screen>
  );
}
