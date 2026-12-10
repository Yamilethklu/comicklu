import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert } from "react-native";
import { api, ApiError, errMsg, onConsentRequired, onUnauthorized } from "./api";
import { loadToken, saveToken } from "./session";
import type { AppConfig, Me } from "./types";

type Status = "loading" | "signedOut" | "signedIn";

interface AuthValue {
  status: Status;
  me: Me | null;
  config: AppConfig | null;
  /** true si al abrir la app no se pudo contactar al servidor (se reintenta con refresh). */
  offline: boolean;
  login(email: string, password: string): Promise<void>;
  register(name: string, email: string, password: string, consent: { acceptTerms: boolean; ageConfirmed: boolean; aiConsent: boolean }): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  deleteAccount(password: string): Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [m, c] = await Promise.all([
        api<Me>("GET", "/api/auth/me"),
        api<AppConfig>("GET", "/api/config").catch(() => null),
      ]);
      setOffline(false);
      if (c) setConfig(c);
      if (m?.user) { setMe(m); setStatus("signedIn"); }
      else { await saveToken(null); setMe(null); setStatus("signedOut"); }
    } catch (e) {
      // Sin conexión: si había sesión guardada se conserva y se muestra el aviso; nunca se borra el token por esto.
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        setOffline(true);
        setStatus((s) => (s === "loading" ? "signedIn" : s));
      } else throw e;
    }
  }, []);

  useEffect(() => {
    (async () => {
      const t = await loadToken();
      if (!t) { setStatus("signedOut"); api<AppConfig>("GET", "/api/config").then(setConfig).catch(() => {}); return; }
      await refresh().catch(() => setStatus("signedOut"));
    })();
    const offUnauth = onUnauthorized((message) => {
      setMe(null); setStatus("signedOut");
      if (message) Alert.alert("Cuenta", message);
    });
    // 428 consent_required: se pide permiso explícito para enviar datos a la IA (guía 5.1.2(i)).
    const offConsent = onConsentRequired((message) => {
      Alert.alert("Permiso para usar la IA",
        message || "Para generar historias, imágenes y voces, ComicKlu envía tus ideas, textos e imágenes de referencia a servicios de inteligencia artificial de terceros. ¿Lo permites?",
        [
          { text: "Ahora no", style: "cancel" },
          { text: "Permitir", onPress: () => { api("POST", "/api/auth/ai-consent", { granted: true }).then(() => refresh()).then(() => Alert.alert("Listo", "Vuelve a intentarlo.")).catch((e) => Alert.alert("Error", errMsg(e))); } },
        ]);
    });
    return () => { offUnauth(); offConsent(); };
  }, [refresh]);

  const value = useMemo<AuthValue>(() => ({
    status, me, config, offline, refresh,
    async login(email, password) {
      await api("POST", "/api/auth/login", { email: email.trim().toLowerCase(), password });
      await refresh();
    },
    async register(name, email, password, consent) {
      await api("POST", "/api/auth/register", { name: name.trim(), email: email.trim().toLowerCase(), password, ...consent });
      await refresh();
    },
    async logout() {
      await api("POST", "/api/auth/logout").catch(() => {});
      await saveToken(null);
      setMe(null); setStatus("signedOut");
    },
    async deleteAccount(password) {
      await api("DELETE", "/api/auth/account", { password });
      await saveToken(null);
      setMe(null); setStatus("signedOut");
    },
  }), [status, me, config, offline, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth fuera de AuthProvider");
  return v;
}
