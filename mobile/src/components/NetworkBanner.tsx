import { useNetworkState } from "expo-network";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "./theme";

/** Aviso fijo cuando el iPhone/iPad pierde la conexión. Las acciones muestran además su propio error. */
export function NetworkBanner() {
  const net = useNetworkState();
  const insets = useSafeAreaInsets();
  const offline = net.isConnected === false || net.isInternetReachable === false;
  if (!offline) return null;
  return (
    <View accessibilityLiveRegion="assertive" style={{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: insets.top + 4, paddingBottom: 6, backgroundColor: colors.red, zIndex: 100 }}>
      <Text style={{ color: "#fff", textAlign: "center", fontWeight: "700" }}>Sin conexión a internet. Tus cambios se guardarán al volver la conexión.</Text>
    </View>
  );
}
