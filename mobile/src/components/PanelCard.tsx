import { useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Field, Row } from "./ui";
import { colors, radius } from "./theme";
import { mediaUrl } from "@/lib/config";

export interface TextSlot { label: string; value: string; onChange: (v: string) => void; placeholder?: string; kind: "caption" | "speech" }

/**
 * Tarjeta de una viñeta. La ilustración y los textos van SEPARADOS: la imagen nunca lleva letras
 * (el servidor lo pide así al modelo) y el diálogo/narración se editan aquí como texto real.
 */
export function PanelCard(p: {
  index: number;
  image: string | null | undefined;
  busy?: "image" | "voice" | null;
  texts: TextSlot[];
  extra?: ReactNode;
  scene: string;
  onScene: (v: string) => void;
  onGenerate: () => void;
  onPick: () => void;
  onRestore?: () => void;
  onVoice?: () => void;
  onPlayVoice?: () => void;
  hasVoice?: boolean;
  onUp?: () => void;
  onDown?: () => void;
  onDelete?: () => void;
}) {
  const [showScene, setShowScene] = useState(!p.image);
  const uri = mediaUrl(p.image ?? null);
  return (
    <Card>
      <Row style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <Text style={{ fontWeight: "800", fontSize: 16, color: colors.ink }}>Viñeta {p.index + 1}</Text>
        <Row>
          {p.onUp ? <IconBtn name="arrow-up" label="Subir" onPress={p.onUp} /> : null}
          {p.onDown ? <IconBtn name="arrow-down" label="Bajar" onPress={p.onDown} /> : null}
          {p.onDelete ? <IconBtn name="trash-outline" label="Eliminar viñeta" onPress={p.onDelete} color={colors.red} /> : null}
        </Row>
      </Row>

      <View style={{ borderRadius: radius.s, overflow: "hidden", borderWidth: 2, borderColor: colors.ink, backgroundColor: "#f3f4fa", aspectRatio: 4 / 3, alignItems: "center", justifyContent: "center" }}>
        {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="contain" transition={200} accessibilityLabel={`Ilustración de la viñeta ${p.index + 1}`} />
          : <Text style={{ color: colors.muted }}>Sin ilustración</Text>}
        {p.busy === "image" ? (
          <View style={{ position: "absolute", inset: 0, backgroundColor: "rgba(255,255,255,0.75)", alignItems: "center", justifyContent: "center" }}>
            <ActivityIndicator size="large" color={colors.ink} />
            <Text style={{ marginTop: 8, color: colors.ink, fontWeight: "600" }}>Ilustrando…</Text>
          </View>
        ) : null}
      </View>

      <Row style={{ marginTop: 10 }}>
        <Button small title={p.image ? "Regenerar" : "Ilustrar"} onPress={p.onGenerate} busy={p.busy === "image"} disabled={!!p.busy}
          icon={<Ionicons name="color-wand" size={16} color={colors.ink} />} />
        <Button small variant="secondary" title="Galería" onPress={p.onPick} disabled={!!p.busy} icon={<Ionicons name="images-outline" size={16} color={colors.ink} />} />
        {p.onRestore ? <Button small variant="secondary" title="Anterior" onPress={p.onRestore} disabled={!!p.busy} icon={<Ionicons name="arrow-undo" size={16} color={colors.ink} />} /> : null}
      </Row>

      <View style={{ marginTop: 14 }}>
        {p.texts.map((t) => (
          <View key={t.label}>
            <Field label={t.label} value={t.value} onChangeText={t.onChange} multiline placeholder={t.placeholder} maxLength={1000}
              style={t.kind === "caption" ? { backgroundColor: "#fff8d6", fontStyle: "italic", minHeight: 60 } : { borderRadius: 18, minHeight: 60 }} />
          </View>
        ))}
        {p.extra}
      </View>

      <Row>
        {p.onVoice ? <Button small variant="secondary" title="Narrar" onPress={p.onVoice} busy={p.busy === "voice"} disabled={!!p.busy} icon={<Ionicons name="mic-outline" size={16} color={colors.ink} />} /> : null}
        {p.hasVoice && p.onPlayVoice ? <Button small variant="secondary" title="Escuchar" onPress={p.onPlayVoice} icon={<Ionicons name="play" size={16} color={colors.ink} />} /> : null}
        <Button small variant="ghost" title={showScene ? "Ocultar escena" : "Escena para la IA"} onPress={() => setShowScene((v) => !v)} />
      </Row>
      {showScene ? (
        <Field label="Escena (lo que dibuja la IA, sin texto)" value={p.scene} onChangeText={p.onScene} multiline maxLength={1200}
          hint="Edita la escena y pulsa Regenerar: solo cambia esta viñeta." />
      ) : null}
    </Card>
  );
}

function IconBtn({ name, label, onPress, color = colors.ink }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ padding: 6 }}>
      <Ionicons name={name} size={20} color={color} />
    </Pressable>
  );
}
