import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Configuración de ComicKlu para iOS (y Android) con Expo.
 *
 * APP_VARIANT lo fija eas.json en cada perfil:
 *  - development: cliente de desarrollo, se instala junto a la app de la tienda (bundle .dev).
 *  - preview: distribución interna (mismo bundle que producción, para probar lo que se enviará).
 *  - production: App Store.
 *
 * La versión visible (CFBundleShortVersionString) se cambia aquí en `version`.
 * El número de compilación (CFBundleVersion) lo lleva EAS en remoto y lo incrementa solo
 * (eas.json → cli.appVersionSource = "remote" y build.production.autoIncrement = true).
 */
const VARIANT = process.env.APP_VARIANT ?? "development";
const IS_DEV = VARIANT === "development";
const BUNDLE_ID = "com.klunder.comicklu";

/** Mismo backend que la web: Vercel + Supabase. No hay segundo backend. */
const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "https://comicklu.vercel.app").replace(/\/$/, "");

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: IS_DEV ? "ComicKlu Dev" : "ComicKlu",
  slug: "comicklu",
  scheme: "comicklu",
  version: "1.0.0",
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  backgroundColor: "#eef1f8",
  ios: {
    bundleIdentifier: IS_DEV ? `${BUNDLE_ID}.dev` : BUNDLE_ID,
    supportsTablet: true,
    requireFullScreen: false,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // Solo HTTPS: no se añaden excepciones de App Transport Security.
      CFBundleDevelopmentRegion: "es",
      CFBundleAllowMixedLocalizations: true,
      // Los PDF guardados en Documentos/ComicKlu aparecen en la app Archivos («En mi iPhone/iPad → ComicKlu»).
      UIFileSharingEnabled: true,
      LSSupportsOpeningDocumentsInPlace: true,
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeEmailAddress",
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
        },
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeName",
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
        },
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypePhotosorVideos",
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
        },
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeOtherUserContent",
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
        },
      ],
    },
  },
  android: {
    package: IS_DEV ? `${BUNDLE_ID}.dev` : BUNDLE_ID,
    adaptiveIcon: {
      backgroundColor: "#16132b",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    blockedPermissions: ["android.permission.RECORD_AUDIO"],
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: "./assets/favicon.png" },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-font",
    "expo-image",
    "expo-sharing",
    [
      "expo-splash-screen",
      { image: "./assets/splash-icon.png", imageWidth: 220, resizeMode: "contain", backgroundColor: "#16132b" },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "ComicKlu usa tus fotos solo cuando eliges una imagen para una viñeta o para tu personaje de referencia.",
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    [
      "expo-media-library",
      {
        photosPermission: "ComicKlu necesita acceso a tus fotos para guardar los videos de tus historietas.",
        savePhotosPermission: "ComicKlu guarda en Fotos los videos de historietas que tú decides guardar.",
        isAccessMediaLocationEnabled: false,
      },
    ],
    ["expo-audio", { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false }],
    ["expo-video", { supportsBackgroundPlayback: false, supportsPictureInPicture: false }],
  ],
  extra: {
    apiUrl: API_URL,
    variant: VARIANT,
    /**
     * Compras dentro de la app: desactivadas. Las suscripciones digitales en iOS deben seguir las reglas
     * de Apple (compra integrada o enlace externo solo donde esté permitido). Decisión comercial pendiente.
     */
    externalCheckout: process.env.EXPO_PUBLIC_EXTERNAL_CHECKOUT === "true",
    // eas init escribe aquí el projectId de EAS (no es secreto).
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
  owner: process.env.EXPO_OWNER || undefined,
});
