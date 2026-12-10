import { Text, View } from "react-native";
import { colors } from "./theme";
import { isUnlimited } from "../lib/types";

/** Barra de consumo. Si el límite es «sin tope» (admin) muestra «Ilimitado» en vez de números enormes. */
export function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | undefined }) {
  const unlimited = isUnlimited(limit);
  const included = !unlimited && (limit ?? 0) > 0;
  const pct = included ? Math.min(1, used / (limit as number)) : 0;
  const full = included && used >= (limit as number);
  const value = unlimited ? "Ilimitado" : !included ? "No incluido" : `${Math.min(used, limit as number)} de ${limit}`;
  return (
    <View style={{ marginBottom: 12 }} accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
        <Text style={{ color: colors.ink, fontWeight: "600" }}>{label}</Text>
        <Text style={{ color: full ? colors.red : colors.muted, fontWeight: "600" }}>{value}</Text>
      </View>
      {included ? (
        <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: "hidden" }}>
          <View style={{ width: `${pct * 100}%`, height: 8, backgroundColor: full ? colors.red : colors.ink }} />
        </View>
      ) : null}
    </View>
  );
}
