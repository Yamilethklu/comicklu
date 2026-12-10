import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import { colors } from "./theme";

export function Check({ value, onChange, children }: { value: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value }}
      style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", marginBottom: 12 }}>
      <Ionicons name={value ? "checkbox" : "square-outline"} size={26} color={colors.ink} />
      <View style={{ flex: 1 }}><Text style={{ color: colors.ink, fontSize: 15, lineHeight: 21 }}>{children}</Text></View>
    </Pressable>
  );
}
