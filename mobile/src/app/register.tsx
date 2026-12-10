import { useState } from "react";
import { Text } from "react-native";
import { Button, Field, Notice, Screen, Subtitle } from "@/components/ui";
import { Check } from "@/components/Check";
import { useAuth } from "@/lib/auth";
import { errMsg } from "@/lib/api";
import { LEGAL, openSite } from "@/lib/links";

export default function Register() {
  const { register } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim() || !email.trim()) return setError("Escribe tu nombre y tu correo.");
    if (password.length < 8) return setError("La contraseña debe tener al menos 8 caracteres.");
    if (!terms || !age) return setError("Para crear la cuenta acepta los términos y confirma tu edad.");
    setBusy(true); setError(null);
    try { await register(name, email, password, { acceptTerms: terms, ageConfirmed: age, aiConsent: ai }); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  const link = (t: string, path: string) => <Text onPress={() => openSite(path)} style={{ textDecorationLine: "underline", fontWeight: "700" }}>{t}</Text>;

  return (
    <Screen>
      <Subtitle>El plan Gratis empieza al registrarte. No pedimos tarjeta.</Subtitle>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Field label="Nombre" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
      <Field label="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Field label="Contraseña" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="Mínimo 8 caracteres." />
      <Check value={terms} onChange={setTerms}>Acepto los {link("Términos", LEGAL.terms)}, la {link("Política de privacidad", LEGAL.privacy)} y las {link("Normas de la comunidad", LEGAL.rules)}.</Check>
      <Check value={age} onChange={setAge}>Tengo 13 años o más.</Check>
      <Check value={ai} onChange={setAi}>Permito que mis ideas, textos e imágenes de referencia se envíen a servicios de inteligencia artificial de terceros para generar mis historietas. (Opcional: sin este permiso no se puede usar la IA; puedes darlo después.)</Check>
      <Button title="Crear cuenta" onPress={submit} busy={busy} />
    </Screen>
  );
}
