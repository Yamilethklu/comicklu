import * as WebBrowser from "expo-web-browser";
import { API_URL } from "./config";

/** Abre una página pública de ComicKlu en Safari dentro de la app (SFSafariViewController). */
export const openSite = (path: string) => WebBrowser.openBrowserAsync(API_URL + path, { dismissButtonStyle: "close", readerMode: false }).catch(() => {});

export const LEGAL = { privacy: "/privacidad", terms: "/terminos", rules: "/normas", support: "/soporte" };
