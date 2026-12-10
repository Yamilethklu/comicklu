# ComicKlu para iOS con Expo (EAS Build y EAS Submit)

App nativa en `mobile/` (Expo SDK 58, React Native 0.88, TypeScript, Expo Router).
Usa **el mismo backend de Vercel y la misma base de datos Supabase** que la web: mismas cuentas,
proyectos, planes, cupos y Stripe. No hay segundo backend ni segunda base de datos.

## 1. Auditoría de la implementación Capacitor (antes de esta rama)

| Aspecto | Capacitor (actual) | Problema para App Store |
|---|---|---|
| Interfaz | La web React (Vite) empaquetada en un WebView (`dist/mobile`) | Apple rechaza apps que son «un sitio web empaquetado» sin funciones nativas suficientes (guía 4.2). |
| Sesión | Token en `@capacitor/preferences` (UserDefaults, **sin cifrar**) | El token de sesión debe ir al llavero (Keychain). |
| PDF y video | Canvas + `MediaRecorder` dentro del WebView | Descarga a «archivo» del WebView: no se guarda en Archivos ni se comparte con la hoja nativa. |
| Galería, permisos, compartir | Solo `@capacitor/share`; sin selector de fotos ni textos de permisos | Faltan `NSPhotoLibraryUsageDescription`, manifiesto de privacidad, etc. |
| Proyecto iOS | `ios/` generado a mano (icono por defecto de Capacitor) | Sin perfiles de compilación ni envío automatizado. |
| Backend | Ya preparado: `X-Client: native` devuelve un token Bearer (= id de sesión firmado), CORS para `capacitor://localhost` | **Se reutiliza tal cual.** |

Conclusión: el backend estaba listo para una app nativa; la capa cliente se rehízo en React Native.
Capacitor (`android/`, `ios/`, `capacitor.config.ts`, dependencias `@capacitor/*`) **se conserva sin cambios**
hasta que la app Expo esté publicada; retirarlo después es una operación aparte (borrado) que requiere aprobación.

## 2. Qué incluye la app

| Requisito | Implementación |
|---|---|
| Expo + React Native + TypeScript + Expo Router | `mobile/src/app/` (rutas por archivo). `tsc --noEmit` sin errores. |
| Navegación móvil | Pestañas nativas: Historietas, Crear, Descargas, Cuenta. Pila para editor y reproductor a pantalla completa. Rutas protegidas (`Stack.Protected`) según sesión. |
| iPhone y iPad | `supportsTablet`, todas las orientaciones en iPad, contenido centrado con ancho máximo, biblioteca en 1/2/3 columnas según el ancho. |
| Áreas seguras | `react-native-safe-area-context` en todas las pantallas (notch, Dynamic Island, barra de inicio). |
| Conexión segura con Vercel | Solo HTTPS (se bloquea el arranque si una compilación de tienda apunta a `http://`), ATS sin excepciones, `credentials: "omit"` (nunca cookies), tiempo límite y mensajes en español. |
| Autenticación persistente y segura | `expo-secure-store` con `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (llavero, no se copia a respaldos). 401 → vuelve a «Entrar». Cerrar sesión invalida el token en el servidor. |
| Registro, acceso, recuperación, verificación | Pantallas nativas contra `/api/auth/*`. Aviso «Confirma tu correo» con reenvío mientras `emailVerified` sea false (la IA y las descargas responden 403 hasta confirmar; nunca se pide suscripción). El registro envía `acceptTerms`, `ageConfirmed` y `aiConsent` (casilla separada y desmarcada). Pantalla de términos si `/api/auth/me` trae `consent.needsTerms`. Si la IA responde 428 `consent_required`, se pide permiso y se llama a `/api/auth/ai-consent`. 403 `account_suspended` cierra la sesión con el mensaje. Enlace a `/soporte`. |
| Crear con IA | Historieta (guion → viñetas) o libro por capítulos (mismo troceado de 24 viñetas que la web). |
| Editor por capítulos | Mismo JSON v2 que la web (`comics.story`): se puede editar el mismo proyecto en la web y en el iPhone. Capítulos, páginas, viñetas; **nuevo capítulo con IA** que recibe el resumen de los anteriores y hereda la hoja de personajes (continuidad visual). |
| Viñetas individuales | Ilustrar/Regenerar una viñeta (`/api/ai/panel` o `/api/ai/image`), «Anterior» restaura la versión previa (hasta 3), escena editable, ilustrar solo las que faltan, detener. |
| Diálogos separados de la ilustración | Diálogo y narración son campos de texto propios; la imagen se pide sin letras. En el PDF y en el video van como texto real, legible. |
| Personaje de referencia (Premium) | Imagen desde la galería + nombre + descripción visual, usados en cada viñeta y capítulo. |
| Guardado permanente | Autoguardado 1,5 s después de cada cambio, indicador «Guardando… / Guardado / Error» (tocar para reintentar), guardado al salir y antes de exportar. |
| Galería | `expo-image-picker` (selector del sistema PHPicker), reducción a 1600 px JPEG antes de subir (límite de 4 MB de Vercel). |
| PDF | `expo-print` genera un PDF A4 con portada, una viñeta por página y textos reales. Cupo Gratis 2 / Pro 8 / Premium 15 con **el mismo endpoint** que la web y clave idempotente. Se guarda en Documentos/ComicKlu (visible en la app **Archivos**) y se abre con Vista rápida. |
| Compartir | Hoja nativa de iOS (`expo-sharing`) para PDF y MP4. |
| Video | Reproductor nativo: Ken Burns, subtítulos y narración (`expo-audio`), pausa/anterior/siguiente, horizontal o vertical. Si existe un MP4 del servidor, se reproduce con `expo-video` y se guarda en Fotos (`expo-media-library`) o se comparte. |
| Permisos | Solo fotos (leer y añadir). Cámara y micrófono **desactivados** explícitamente. Si se niega, se ofrece «Abrir Ajustes». |
| Errores de conexión | Banner rojo sin internet (`expo-network`), sesión conservada sin conexión, reintento deslizando. |
| Cuenta | Plan, renovación, consumo del mes (muestra «Ilimitado» en cuentas sin tope), enlaces legales, **eliminar cuenta y datos** (obligatorio en App Store). |
| Privacidad | `PrivacyInfo.xcprivacy` generado: sin rastreo; correo, nombre, fotos y contenido vinculados solo para funcionalidad. `ITSAppUsesNonExemptEncryption = false`. |
| Icono y splash | Icono nuevo 1024×1024 opaco (globo amarillo con «K», fondo tinta). Fuente en `mobile/assets/source/icon.svg`. Splash con el mismo símbolo sobre `#16132b`. |
| Versiones | `version` en `app.config.ts` (1.0.0). Número de compilación remoto en EAS con incremento automático en producción. |

### Compras dentro de la app
La app **no muestra botones de compra** (`EXPO_PUBLIC_EXTERNAL_CHECKOUT` desactivado). Las suscripciones digitales en
iOS requieren compra integrada de Apple o, solo donde está permitido, un enlace externo. Es una **decisión comercial pendiente**.
El plan que la persona compre en la web se refleja en la app automáticamente.

## 3. Perfiles (`mobile/eas.json`)

| Perfil | Uso | Bundle ID |
|---|---|---|
| `development` | Cliente de desarrollo (expo-dev-client) en iPhone | `com.klunder.comicklu.dev` (se instala junto a la app real) |
| `development-simulator` | Igual, para el simulador de Xcode | `com.klunder.comicklu.dev` |
| `preview` | Prueba interna (Ad Hoc) de lo que se enviará | `com.klunder.comicklu` |
| `production` | App Store / TestFlight, número de compilación automático | `com.klunder.comicklu` |

Todos apuntan a `https://comicklu.vercel.app`.

## 4. Pasos para la propietaria (requieren su cuenta; pueden tener costo)

1. **Comprobar el Bundle ID** (no se pudo verificar desde aquí: la red no permite acceder a Apple):
   developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → buscar `com.klunder.comicklu`.
   - Si existe en tu equipo: listo.
   - Si no existe: EAS lo registra en el primer `eas build` (con tu permiso).
   - Si pertenece a otra cuenta: hay que elegir otro (cambiar `BUNDLE_ID` en `mobile/app.config.ts`).
2. Cuenta Apple Developer (99 USD/año) y cuenta Expo (el plan gratuito de EAS alcanza para empezar; tiene cola y un número limitado de compilaciones al mes).
3. En `mobile/`: `npm install`, `npx eas-cli@latest login`, `npx eas-cli@latest init` (escribe el `projectId`).
4. `npm run build:dev` → instalar el cliente de desarrollo en tu iPhone y probar con `npx expo start`.
5. Crear la app en App Store Connect (nombre ComicKlu, idioma español) y copiar su **Apple ID numérico** y tu **Team ID** en `eas.json → submit.production.ios`.
6. `npm run build:prod` y `npm run submit:ios` → TestFlight.
7. En App Store Connect: capturas (iPhone 6,9" y iPad 13"), URL de privacidad (`/privacidad`), cuestionario de privacidad (coincide con el manifiesto), clasificación por edad, y una **cuenta de prueba** para el revisor.

## 5. Pruebas realizadas en esta rama

- `cd mobile && npx tsc --noEmit`: sin errores.
- `npx expo export --platform ios`: bundle Hermes de producción generado (1277 módulos, 2,9 MB).
- `npx expo prebuild --platform ios` (copia temporal): Info.plist con nombre ComicKlu, `com.klunder.comicklu`, 1.0.0, textos de permisos de fotos, cámara y micrófono ausentes, `UIFileSharingEnabled`, ATS sin cargas arbitrarias, iPad en todas las orientaciones, `PrivacyInfo.xcprivacy` presente.
- `expo-doctor`: 18 de 20 comprobaciones correctas; las 2 restantes necesitan servidores de Expo que la red de esta sesión bloquea.
- **Contrato app ↔ backend** (`npm run test:mobile`, PostgreSQL local, IA simulada): 21 comprobaciones que reproducen exactamente las peticiones de la app — registro y acceso con token sin cookies, token manipulado rechazado, plan Gratis automático, subida multipart de la galería, guion, viñeta individual, voz no incluida en Gratis (402 claro), autoguardado de diálogos e imágenes, libro v2 con capítulo 2 y hoja de personajes conservada, PDF 2/mes idempotente y tercera descarga bloqueada, video no incluido en Gratis, aislamiento entre cuentas, cierre de sesión que invalida el token y borrado de cuenta con sus historietas.
- `npm run check` (web y servidor): sin errores. La web no cambia.

**No probado aquí** (requiere un Mac o EAS y la cuenta de Apple): ejecución en iPhone/iPad reales o simulador, render visual, Vista rápida, hoja de compartir, guardado en Fotos, y llamadas a la IA real de producción.

## 6. Pendiente

- Exportar MP4 directamente en el iPhone (hoy: reproducción nativa con narración; el MP4 se crea en la web). Opciones sin costo: módulo nativo con AVFoundation (`AVAssetWriter`) o el motor web actual dentro de un WebView oculto.
- Decisión de compras en iOS (compra integrada de Apple frente a enlace externo).
- Denunciar y bloquear: solo hace falta si la app muestra contenido de otras personas (la app aún no incluye «Explorar»).
- Notificaciones push (no incluidas).
- Retirar Capacitor cuando la app Expo esté en la tienda (borrado; requiere aprobación).
