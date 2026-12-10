import Constants from "expo-constants";

type Extra = { apiUrl?: string; variant?: string; externalCheckout?: boolean };
const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

/** Backend único (Vercel) compartido con la web: mismas cuentas, proyectos, planes y cuotas. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "https://comicklu.vercel.app").replace(/\/$/, "");
export const VARIANT = extra.variant ?? "development";

if (VARIANT !== "development" && !API_URL.startsWith("https://")) {
  // Nunca enviar el token de sesión sin cifrar en una compilación de tienda.
  throw new Error("EXPO_PUBLIC_API_URL debe usar https:// en preview y producción.");
}

/** Compras desde la app: desactivadas hasta decidir la estrategia de App Store (compra integrada o enlace externo). */
export const EXTERNAL_CHECKOUT = extra.externalCheckout === true;

/** Rutas /media/... del servidor → URL absoluta. Las URL absolutas se dejan igual. */
export function mediaUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  if (u.startsWith("/media/")) return API_URL + u;
  return u;
}
