import { forwardRef, type ComponentRef, type ReactNode } from "react";
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, type TextInputProps, type ViewStyle, type StyleProp,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, MAX_WIDTH, radius } from "./theme";

/** Contenedor de pantalla: respeta áreas seguras (notch, Dynamic Island, barra de inicio) y centra en iPad. */
export function Screen({ children, scroll = true, edges = ["bottom"], style }: {
  children: ReactNode; scroll?: boolean; edges?: ("top" | "bottom")[]; style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const pad = { paddingTop: edges.includes("top") ? insets.top + 12 : 12, paddingBottom: edges.includes("bottom") ? insets.bottom + 24 : 24 };
  const inner = <View style={[styles.inner, style]}>{children}</View>;
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      {scroll ? (
        <ScrollView style={styles.bg} contentContainerStyle={[styles.content, pad]} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          {inner}
        </ScrollView>
      ) : (
        <View style={[styles.bg, styles.content, pad, styles.flex]}>{inner}</View>
      )}
    </KeyboardAvoidingView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title} accessibilityRole="header">{children}</Text>;
}
export function Subtitle({ children }: { children: ReactNode }) {
  return <Text style={styles.subtitle}>{children}</Text>;
}
export function Label({ children }: { children: ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

export const Field = forwardRef<ComponentRef<typeof TextInput>, TextInputProps & { label?: string; hint?: string }>(function Field({ label, hint, style, ...p }, ref) {
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Label>{label}</Label> : null}
      <TextInput ref={ref} placeholderTextColor={colors.muted} style={[styles.input, p.multiline && styles.multiline, style]} {...p} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
});

type Variant = "primary" | "secondary" | "ghost" | "danger";
export function Button({ title, onPress, variant = "primary", busy, disabled, icon, style, small }: {
  title: string; onPress?: () => void; variant?: Variant; busy?: boolean; disabled?: boolean; icon?: ReactNode;
  style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!off, busy: !!busy }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.btn, small && styles.btnSmall, styles[variant], off && { opacity: 0.5 }, pressed && { opacity: 0.8 }, style]}
    >
      {busy ? <ActivityIndicator color={variant === "primary" ? colors.ink : colors.ink} /> : icon}
      <Text style={[styles.btnText, small && { fontSize: 14 }, variant === "danger" && { color: "#fff" }]} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "ok"; children: ReactNode }) {
  const bg = kind === "error" ? colors.redBg : kind === "ok" ? "#e7f7ee" : colors.blueBg;
  const fg = kind === "error" ? colors.red : kind === "ok" ? colors.green : colors.ink;
  return (
    <View style={[styles.notice, { backgroundColor: bg }]} accessibilityLiveRegion="polite">
      <Text style={{ color: fg, fontSize: 15, lineHeight: 21 }}>{children}</Text>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }, style]}>{children}</View>;
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={[styles.chip, active && { backgroundColor: colors.ink, borderColor: colors.ink }]}>
      <Text style={{ color: active ? "#fff" : colors.ink, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ text }: { text?: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: colors.bg }}>
      <ActivityIndicator size="large" color={colors.ink} />
      {text ? <Text style={{ marginTop: 12, color: colors.muted }}>{text}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bg: { backgroundColor: colors.bg },
  content: { paddingHorizontal: 16, flexGrow: 1 },
  inner: { width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  title: { fontSize: 28, fontWeight: "800", color: colors.ink, marginBottom: 6 },
  subtitle: { fontSize: 16, color: colors.muted, marginBottom: 18, lineHeight: 22 },
  label: { fontSize: 14, fontWeight: "700", color: colors.inkSoft, marginBottom: 6 },
  hint: { fontSize: 13, color: colors.muted, marginTop: 4 },
  input: { backgroundColor: "#fff", borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.s, paddingHorizontal: 12, paddingVertical: 12, fontSize: 17, color: colors.ink },
  multiline: { minHeight: 90, textAlignVertical: "top" },
  btn: { minHeight: 48, borderRadius: radius.m, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 2, borderColor: colors.ink },
  btnSmall: { minHeight: 40, paddingHorizontal: 12, borderRadius: radius.s },
  primary: { backgroundColor: colors.yellow },
  secondary: { backgroundColor: "#fff" },
  ghost: { backgroundColor: "transparent", borderColor: "transparent" },
  danger: { backgroundColor: colors.red, borderColor: colors.red },
  btnText: { fontSize: 16, fontWeight: "700", color: colors.ink },
  card: { backgroundColor: colors.card, borderRadius: radius.m, padding: 14, borderWidth: 1, borderColor: colors.line, marginBottom: 12 },
  notice: { borderRadius: radius.s, padding: 12, marginBottom: 12 },
  chip: { borderWidth: 1.5, borderColor: colors.line, backgroundColor: "#fff", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
});
