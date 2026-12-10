import { useEffect } from "react";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/lib/auth";
import { NetworkBanner } from "@/components/NetworkBanner";
import { colors } from "@/components/theme";

export { ErrorBoundary } from "expo-router";

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 250, fade: true });

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

function Gate() {
  const { status, me } = useAuth();
  useEffect(() => { if (status !== "loading") SplashScreen.hideAsync().catch(() => {}); }, [status]);
  if (status === "loading") return null; // la splash sigue visible mientras se lee la sesión del llavero

  const signedIn = status === "signedIn";
  // El backend puede pedir aceptar términos/consentimiento de IA antes de usar la app (cuentas antiguas).
  const needsConsent = signedIn && !!me?.consent?.needsTerms;

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{
        headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false,
        headerBackButtonDisplayMode: "minimal", headerTitleStyle: { fontWeight: "700" }, contentStyle: { backgroundColor: colors.bg },
      }}>
        <Stack.Protected guard={signedIn && !needsConsent}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="comic/[id]" options={{ title: "Editor" }} />
          <Stack.Screen name="play/[id]" options={{ presentation: "fullScreenModal", headerShown: false, animation: "fade" }} />
        </Stack.Protected>
        <Stack.Protected guard={needsConsent}>
          <Stack.Screen name="consent" options={{ title: "Antes de continuar", headerBackVisible: false }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="register" options={{ title: "Crear cuenta" }} />
          <Stack.Screen name="forgot" options={{ title: "Recuperar contraseña" }} />
        </Stack.Protected>
      </Stack>
      <NetworkBanner />
    </>
  );
}
