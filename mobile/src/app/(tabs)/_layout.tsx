import { Tabs } from "expo-router/tabs";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ColorValue } from "react-native";
import { colors } from "@/components/theme";

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{
      tabBarActiveTintColor: colors.ink, tabBarInactiveTintColor: colors.muted,
      headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false, headerTitleStyle: { fontWeight: "800" },
      sceneStyle: { backgroundColor: colors.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: "Mis historietas", tabBarLabel: "Historietas", tabBarIcon: icon("library") }} />
      <Tabs.Screen name="create" options={{ title: "Crear con IA", tabBarLabel: "Crear", tabBarIcon: icon("sparkles") }} />
      <Tabs.Screen name="downloads" options={{ title: "Descargas", tabBarIcon: icon("download") }} />
      <Tabs.Screen name="account" options={{ title: "Mi cuenta", tabBarLabel: "Cuenta", tabBarIcon: icon("person-circle") }} />
    </Tabs>
  );
}
