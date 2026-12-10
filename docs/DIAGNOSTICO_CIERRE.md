# ComicKlu — Diagnóstico de estado real y matriz de hallazgos

Fecha de corte: 10-dic-2026 · Base: `main` @ `2f6339f` · Rama de trabajo: `fix/p0-referencia-cuotas-pdf`

Estados: **Abierto** · **Corregido** (código cambiado, sin validar en producción) · **Verificado** (con evidencia reproducible) · **Bloqueado** (falta acceso o decisión).

## 1. Estado del repositorio en `main` (antes de esta rama)

| Comprobación | Resultado |
|---|---|
| `npm ci` | OK (Node 22) |
| `npm run check` (tsc) | OK, 0 errores |
| `npm run build` y `npm run build:vercel` | OK |
| `npm audit --omit=dev` | 0 vulnerabilidades |
| `db:migrate` + `db:verify` (Postgres 16 local) | OK, 21 tablas con RLS |
| `test:serverless`, `test:storage`, `npm test` (e2e) | OK |

Conclusión: no había fallos de compilación. Los bloqueantes son de comportamiento, no de build.

## 2. Matriz de hallazgos

| ID | Prioridad | Hallazgo | Estado | Evidencia / siguiente paso |
|---|---|---|---|---|
| P0-1 | P0 | `[ai/image] Cloudflare reference HTTP 400` con FLUX.2 klein 4B | **Corregido** | Causa documentada por Cloudflare: *"All input images must be smaller than 512x512"*. Se enviaba la referencia original. Ahora se reescala a ≤504 px (PNG, sin EXIF), se ajusta width/height a 256–1920 y múltiplos de 16, y el log registra código y mensaje del proveedor sanitizados. Prueba: `npm run test:reference`. **Falta**: una generación real en producción con la referencia de Tropi (1 viñeta). |
| P0-2 | P0 | Prompt > 2048 caracteres en FLUX.1 schnell (`/api/ai/page` admite ideas de 2400) | **Corregido** | El esquema de Cloudflare fija `maxLength: 2048`. Se recorta sin partir palabras. El prompt con referencia pone la escena primero y un bloqueo de identidad breve. |
| P0-3 | P0 | Reembolsos: una ruta de error podía llamar dos veces | **Verificado** | `once()` garantiza un único reembolso (e2e: "un reembolso se aplica exactamente una vez"). Créditos ya eran idempotentes por `reference`. |
| P0-4 | P0 | Errores 4xx (p. ej. cupo de referencias agotado) se mostraban como 502 genérico | **Corregido** | Se reembolsa y se devuelve el mensaje 4xx original. |
| P0-5 | P0 | Contador `9007199254740991` visible para admin | **Corregido** | `formatLimit()` → "Ilimitado" en Cuenta, Panel y Estudio. |
| P0-6 | P0 | Fidelidad del personaje (Tropi pierde hojas / copia la referencia) | **Abierto** | Mejora parcial: ficha (`characterDescription`) va como "Character sheet" separada de la escena. Medición real pendiente (requiere producción). |
| P1-1 | P1 | Cuotas PDF 2/8/15 sin implementar | **Verificado** | Tabla `pdf_exports` (migración 0011, reversible), endpoint `POST /api/billing/pdf/reserve`, usado por Estudio y Generador. e2e: límite Gratis = 2, concurrencia (3 peticiones simultáneas → 1 aceptada), reintento con misma clave no descuenta, rechazo no registra. |
| P1-2 | P1 | Rotulación: validar `book-plan` páginas × viñetas | **Verificado** (local) | `server/book-plan.ts` normaliza conteos (rellena/recorta textos y escenas; solo rechaza si faltan páginas). Pruebas `test:book` y e2e con respuestas mal contadas a propósito. Falta probar con IA real. |
| P1-3 | P1 | Persistencia de capítulos en JSON dentro de `story` (límite ~20 000) | **Corregido** | Formato versionado v2 (página → viñetas) con migración automática desde v1 al abrir; límite ampliado a 200 000. Tablas dedicadas quedan como mejora futura. |
| P2-1 | P2 | Video deshabilitado en Vercel | **Corregido** (local, navegador real) | Fase 6: el video se compone en el navegador (`client/src/lib/video.ts`): una toma por viñeta con zoom suave, fundidos, rotulación y narración mezclada con Web Audio; MediaRecorder graba MP4 (o WebM). Horizontal 16:9 o vertical 9:16. El servidor solo autoriza el cupo: `POST /api/video/reserve` (Pro 5, Premium 40, Gratis 0), atómico e idempotente. Voz compatible con Vercel: Cloudflare MeloTTS (`@cf/myshell-ai/melotts`, misma cuenta). Las narraciones se guardan en cada viñeta y se reutilizan si el texto no cambia. Ver sección 2c. **Falta**: probar con voz real en producción. |
| F4 | — | Regeneración individual de viñeta | **Verificado** (local, IA simulada) | `POST /api/ai/panel`: 1 imagen por viñeta, reembolso único si falla. Cliente v2: regenerar una o varias seleccionadas, restaurar anterior, editar escena y texto. Prueba en navegador: solo cambia la viñeta elegida y se conserva el texto. Falta prueba con IA real. |
| P0-7 | P0 | PDF del Estudio falla en producción: *"Failed to execute 'toBlob'… Tainted canvases may not be exported"* | **Corregido** | Causa: en Vercel `/media/…` redirige (302) a una URL firmada de Supabase (otro origen) y `pdf.ts` cargaba las imágenes sin `crossOrigin`, así que el canvas quedaba «contaminado». Ahora `pdf.ts` usa el mismo cargador que el libro (`book.ts → loadImage`): pide la imagen con CORS y, si el almacenamiento no devuelve cabeceras CORS, reintenta con `/media/…?stream=1`, que el servidor sirve desde el mismo origen. Prueba en Chromium con servidor que imita producción (redirección a otro origen sin CORS): en `main` reproduce el error exacto; con la corrección genera ambos PDF (Estudio y libro). **Falta**: confirmar en producción. |
| P0-8 | P0 | Contador «Descargas PDF este mes: 0 de Ilimitado» | **Corregido** | Cuentas sin tope (administración) muestran solo «Ilimitado» (`formatUsage`). Una cuenta de administración no tiene el cupo Premium de 15; para probar 2/8/15 hay que usar cuentas sin rol de administración. |
| P0-9 | P0 | Pantalla «Algo salió mal: No se pudo ejecutar 'insertBefore' en 'Nodo'» en producción (también impedía crear historietas) | **Corregido** | Causa: la traducción automática del navegador (Edge/Chrome) o una extensión reemplaza los textos que React controla; al cambiar un botón (p. ej. aparece el icono de carga) React falla (facebook/react#11538). Solución: `translate="no"`, `meta google notranslate` y `#root.notranslate`; además `client/src/lib/domGuard.ts` vuelve tolerantes `insertBefore/removeChild` para que ninguna extensión tumbe la app. Prueba en Chromium imitando la traducción en /login: en `main` reproduce el error exacto; con la corrección la app sigue funcionando. |
| P0-10 | P0 | «No se pudo generar la página» al crear un cómic con referencia (Tropi): mensaje genérico, sin causa, y el fallo de la portada detenía todo el libro | **Corregido** (mensajes) / **Abierto** (causa en producción) | `explainImageError()` traduce el error del proveedor (ya sanitizado) a un mensaje útil: cuota diaria gratuita de Cloudflare agotada (se renueva a las 00:00 UTC), filtro de contenido, tiempo de espera, referencia ilegible o «código y detalle» del proveedor. Se aplica en `/api/ai/page`, `/panel` e `/image`. En el Generador, si falla la portada o la contraportada, el libro sigue con las viñetas; en «Página completa» se omiten solo las páginas que fallan. «ilimitadas» → «Ilimitado». Pruebas: `test:reference` (+6 casos). La causa real se verá con el nuevo mensaje en producción. |
| F5 | — | Referencias múltiples (hasta 4 en klein) | **Abierto** | El modelo admite `input_image_0..3`; ampliar tras validar P0-1 en producción. |
| SEC | — | Auditoría pendiente (rate limiting distribuido, privacidad de medios, IAP, etc.) | **Abierto** | No se asume cerrada. |
| ENV | — | Acceso a producción, logs de Vercel y API de Cloudflare | **Bloqueado** | La red de esta sesión no permite `comicklu.vercel.app`, `api.cloudflare.com` ni `developers.cloudflare.com`. |

## 2b. Fase 4 — libro completo

- Lector tipo libro (portada sola y pliegos de 2 páginas), portadillas por capítulo y página «Fin» compuestas por software (sin cuota).
- Portada con título compuesto por software (sin letras deformadas de la IA); portada/contraportada también en modo capítulos.
- Guion más detallado: ficha visual de personajes y escenas con acción, expresión, plano, ambiente y luz.
- Aviso previo de cuota: con plan Gratis (5 imágenes/mes) un libro de 2 páginas × 4 viñetas + portada necesita 9; la app avisa y propone el modo «Página completa».

## 2c. Fase 6 — video animado con narración

- **Dónde:** Generador (botón «Crear video» junto a «Descargar libro PDF») y Estudio (pestaña Exportar). Opciones: formato horizontal o vertical y narración con voz.
- **Cómo:** se graba en el dispositivo en tiempo real (un video de 1 minuto tarda 1 minuto). La pestaña debe quedar visible. Sin servidor de render ni costos nuevos.
- **Cupo:** la reserva se hace una sola vez por intento (clave idempotente). Si la grabación falla y se reintenta, no se descuenta otra vez. La tabla `pdf_exports` registra también los intentos de video (`source = "video:…"`), así que no hay migración nueva.
- **Voz:** cada narración nueva usa 1 voz del cupo mensual (Pro 40, Premium 300). Si no alcanza, se avisa antes y esas tomas van sin voz. Costo de MeloTTS en Workers AI: US$0.0002 por minuto de audio, dentro de la misma cuenta de Cloudflare.
- **Compatibilidad:** se detecta antes de empezar (MediaRecorder + captureStream). Safari/iOS: el audio se crea en el mismo toque que inicia el video. Chrome/Edge recientes graban MP4.
- **Pruebas:**
  - Chromium con la app real en vista móvil (390×844): Estudio → Exportar → Crear video vertical. Video 720×1280 de 7 s, descarga «Las-aventuras-de-Tropi.mp4» y contador «1 de 5».
  - Motor con libro de prueba (portada + viñetas + página final, una con voz): MP4 1280×720 y 720×1280 de 13 s, con audio (máx. −18 dB), globos y portada correctos. Imágenes y audio servidos desde otro origen sin CORS (respaldo `?stream=1`).
  - e2e: Gratis rechazado, reintento idempotente, cómic ajeno → 404, 6 reservas simultáneas nunca superan 5, cupo agotado → 402, PDF y video con contadores separados.
  - `test:voice` (nuevo): respuesta JSON base64 y binaria de MeloTTS, idioma, error sanitizado y respuesta vacía.
- **Otros:** `config.referenceImages` ahora refleja el proveedor real (Cloudflare FLUX.2 klein). Antes solo miraba la clave de OpenAI y el Estudio decía «pendiente de activar». En los planes, «Videos animados: próximamente» pasa a «5 / 40 videos animados con narración al mes», con los mismos límites que ya estaban en `shared/plans.ts`.

## 2d. Plan Gratis completo (requisito de la propietaria, 10-dic)

| # | Requisito | Estado | Evidencia |
|---|---|---|---|
| 1 | Registro e inicio de sesión sin tarjeta | **Verificado** | Navegador (móvil 390×844): registro → biblioteca, sin pasos de pago. e2e. |
| 2 | Plan Gratis asignado automáticamente | **Verificado** | `/me` de una cuenta nueva: `effectivePlan = free`, límites 5 imágenes, 5 guiones, 2 PDF. |
| 3 | Recuperar contraseña | **Verificado** (local) | e2e: enlace por correo, un solo uso, cierra sesiones. Requiere `SMTP_URL` en Vercel. |
| 4 | Verificación de correo | **Nuevo** | Migración 0012 (`email_verifications`). Correo al registrarse, enlace de 48 h y un solo uso, reenvío máx. 1/min, aviso amarillo con «Reenviar enlace», página `/verificar`. Las cuentas existentes quedan verificadas. |
| 5 | Historias con IA dentro del cupo | **Verificado** | e2e + navegador: bloqueada solo hasta confirmar el correo (mensaje claro, no pide suscripción). |
| 6 | Imágenes y viñetas dentro del cupo | **Verificado** | e2e (descuento y reembolso), aviso previo de cupo en el Generador. |
| 7 | Editor de historietas | **Verificado** | Funciona desde el primer minuto, incluso sin confirmar el correo. |
| 8 | Capítulos dentro de los límites | **Verificado** | Límites Gratis: 3 cómics, 12 viñetas; el Generador avisa si no alcanza el cupo. |
| 9 | Edición de diálogos y narraciones | **Verificado** | Fases 3–4 (prueba de libro y navegador). |
| 10 | Guardar y recuperar proyectos | **Verificado** | e2e y Fase 4. |
| 11 | 2 PDF gratis al mes | **Verificado** | Navegador: Estudio → 1 de 2, 2 de 2; la 3.ª descarga se bloquea con mensaje claro. |
| 12 | Renovación mensual automática | **Verificado** | Contadores por mes calendario (UTC); los mensajes de cupo agotado dicen la fecha («Se renuevan el 1 de enero»). |
| 13 | Contadores correctos | **Verificado** | «X de Y», o «Ilimitado» cuando no hay tope (Cuenta, Panel, Estudio, Generador). |
| 14 | Mensajes claros al agotar límites | **Corregido** | Antes: «Cuota mensual agotada y saldo de KluCredits insuficiente». Ahora dice qué se agotó, de qué plan, cuándo se renueva y qué opciones hay. |
| 15 | Mejorar a Pro o Premium | **Verificado** | Enlaces «Ver planes» y checkout Stripe existentes (sin cargos de prueba en producción). |
| 16 | Protección contra abuso y cuentas masivas | **Nuevo** | Correo confirmado para usar IA, PDF y video. Máx. 3 cuentas nuevas por IP y día, guardado en PostgreSQL con IP en hash y sin datos personales; `SIGNUP_LIMIT_PER_IP_PER_DAY` configurable. Correos desechables rechazados. Rate limit existente en login y registro. |
| 17 | Eliminar cuenta y datos | **Verificado** | e2e: borra usuario, sesiones y archivos (las tablas nuevas se borran en cascada). |
| — | Ninguna función Gratis pide suscripción por error | **Corregido** | El Generador ofrecía subir una referencia (Premium) a cuentas Gratis y luego fallaba con 402; ahora explica que es Premium y que el plan genera igual sin ella. |

**Para activar en producción:**
- Aplicar la migración 0012 (`npm run db:migrate` con la base de producción, o pegar `migrations/0012_email_verification_signups.sql` en el editor SQL de Supabase).
- Confirmar `SMTP_URL` y `MAIL_FROM` en Vercel.
- `/api/health` indica si faltan migraciones.
- Sin la migración o sin correo configurado, la verificación queda desactivada y todo sigue funcionando.

## 3. Decisiones de producto aplicadas (confirmar con la propietaria)

1. **Cada descarga PDF consume 1 del cupo**, incluso si se repite el mismo cómic. Excepción: reintentos del mismo intento fallido (misma clave) no descuentan, y un PDF comprado por Stripe no consume cupo.
2. **Sin cobro de excedentes**: al agotar el cupo se ofrece la compra individual solo si `PDF_EXPORT_PRICE_CENTS` está configurado; nunca se cobra automáticamente.
3. Admin = ilimitado. Vista previa y JSON no consumen.

## 4. Limitación conocida

El PDF se construye en el navegador. El servidor controla la autorización y el contador, pero una persona con conocimientos técnicos podría componer un PDF por su cuenta con imágenes que ya ve en pantalla. Cerrar eso exige generar el PDF en servidor (costo de cómputo en Vercel); se deja como decisión.

## 5. Despliegue y rollback

- Migración `0011_pdf_exports.sql` es aditiva. Rollback: `migrations/rollback/0011_pdf_exports.down.sql` y revertir el commit en Vercel ("Promote" del despliegue anterior).
- Nueva dependencia `sharp` (0.35.x, 0 vulnerabilidades). Verificar en el primer despliegue que la función `api/handler.mjs` carga `sharp` en Vercel (log de arranque sin `Cannot find module`).
- Variable opcional nueva: `CLOUDFLARE_REFERENCE_MODEL` (por defecto `@cf/black-forest-labs/flux-2-klein-4b`).

## 6. Prueba de aceptación mínima tras desplegar (ahorra cuota)

1. Cuenta Premium con la imagen original de Tropi → generar **1 viñeta** con referencia.
2. Revisar logs de Vercel: no debe aparecer `Cloudflare reference HTTP 400`; si aparece, el log ya incluye `ref=WxH` y el mensaje del proveedor.
3. Exportar 1 PDF desde Estudio y 1 desde Generador en cuenta Gratis → contador 2/2; el tercero debe responder "Usaste tus 2 descargas…".

## Cumplimiento legal y App Store (migración 0013)

Ver `docs/CUMPLIMIENTO.md`. Resumen: aviso de privacidad, términos y normas publicados; consentimiento de términos, edad 13+ y permiso de IA de terceros (App Store 5.1.2(i)); denuncias, bloqueos, cola de moderación y suspensiones (1.2); exportación de datos (ARCO). Pruebas: `npm run test:compliance`.
Pendiente: `SUPPORT_EMAIL`, `LEGAL_OWNER_NAME`, `LEGAL_ADDRESS` en Vercel; aplicar 0013; revisión legal; decisión de cobro en iOS.
