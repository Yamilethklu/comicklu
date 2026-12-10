import * as SecureStore from "expo-secure-store";

/**
 * Token de sesión de la app (el mismo id de sesión firmado que usa la cookie web).
 * Se guarda en el llavero de iOS (Keychain) mediante Expo SecureStore:
 *  - WHEN_UNLOCKED_THIS_DEVICE_ONLY: solo legible con el dispositivo desbloqueado y nunca se copia a
 *    copias de seguridad ni a otro dispositivo.
 * En memoria se mantiene una copia para no leer el llavero en cada petición.
 */
const KEY = "comicklu.session";
const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let token: string | null = null;
let loaded = false;

export async function loadToken(): Promise<string | null> {
  if (!loaded) {
    try { token = await SecureStore.getItemAsync(KEY, OPTS); } catch { token = null; }
    loaded = true;
  }
  return token;
}

export const getToken = () => token;

export async function saveToken(t: string | null): Promise<void> {
  token = t;
  loaded = true;
  try {
    if (t) await SecureStore.setItemAsync(KEY, t, OPTS);
    else await SecureStore.deleteItemAsync(KEY, OPTS);
  } catch {
    // Si el llavero falla, la sesión sigue en memoria hasta cerrar la app.
  }
}
