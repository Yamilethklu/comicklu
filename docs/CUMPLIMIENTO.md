# Cumplimiento legal y de App Store — ComicKlu

Fecha: 10-dic-2026 · Rama: `claude/project-thread-p80wkc` · Migración: `0013_compliance`

> **Aviso:** los textos de `/privacidad`, `/terminos` y `/normas` son un **borrador técnico**. Deben revisarlos un abogado
> (protección de datos y consumo en México) antes de considerarse definitivos. No son asesoría legal.

## 1. Qué se exige y cómo lo cumple ComicKlu

| Requisito | Fuente | Implementación | Prueba |
|---|---|---|---|
| Filtrar contenido inaceptable antes de publicarlo | App Store 1.2 | `server/compliance.ts` (`checkText`): bloquea sexual con menores, sexual explícito, deepfakes íntimos e insultos de odio en IA, comentarios, publicación en Explorar, edición de cómics públicos, nombre de registro y opiniones. Sin coste ni servicios externos. | `test:compliance` |
| Mecanismo para denunciar y respuesta a tiempo | 1.2 | Botón «Denunciar» en Explorar y perfil de creador; `POST /api/social/report`; aviso a admins; cola en Administración; 3 denuncias distintas ocultan el cómic. Compromiso publicado: 24 h. | `test:compliance` |
| Bloquear usuarios abusivos | 1.2 | «Bloquear» en el perfil; oculta su contenido y le impide comentar, seguir, dar like o hacer remix en ambos sentidos; lista y desbloqueo en Cuenta. | `test:compliance` |
| Contacto publicado | 1.2 | `/soporte` y pie de página en todas las páginas. **Requiere `SUPPORT_EMAIL`.** | manual |
| Retirar contenido y suspender cuentas | 1.2 | Administración: Descartar / Retirar contenido / Suspender cuenta. La suspensión cierra sesiones, impide iniciar sesión y despublica sus cómics. | `test:compliance` |
| Borrar la cuenta dentro de la app | 5.1.1(v) | Ya existía (Cuenta → Borrar mi cuenta, cancela Stripe). Ahora borra también consentimientos, bloqueos y denuncias recibidas (cascada). | `test` + `test:compliance` |
| Permiso explícito antes de enviar datos a IA de terceros | 5.1.2(i) (nov-2025) | Casilla separada y desmarcada en el registro; si falta, la IA responde 428 y la app muestra el aviso; se puede retirar en Cuenta. Sin permiso no se llama a ningún proveedor. | `test:compliance` |
| Aviso de privacidad accesible (web y app) | 5.1.1(i), LFPDPPP 2025 | `/privacidad` con responsable, datos, finalidades, encargados de IA, transferencias, conservación, ARCO, menores, cookies. | manual |
| Derechos ARCO y portabilidad | LFPDPPP / RGPD | Cuenta → «Descargar mis datos» (`GET /api/auth/export`, JSON sin contraseña). | `test:compliance` |
| Edad mínima | COPPA, LFPDPPP, 1.2.1(a) | Registro exige declarar 13+ (y permiso parental si es menor). | `test:compliance` |
| Re-aceptar cuando cambien los términos | buena práctica | `TERMS_VERSION` en `server/compliance.ts`; al cambiarla, el modal pide aceptar de nuevo. | `test:compliance` |
| Términos con cláusulas de Apple | EULA de Apple | `/terminos` §9 (Apple no es parte; terceros beneficiarios). | manual |
| Sin rastreo ni publicidad | 5.1.2, ATT | No hay SDK de anuncios ni analítica de terceros → no hace falta ATT. | auditoría |
| Sign in with Apple | 4.8 | **No requerido**: solo hay cuenta propia (correo y contraseña). Si se añade Google u otro login social, habrá que añadir Sign in with Apple. | auditoría |

## 2. Pendiente de la propietaria (no lo puede hacer el código)

1. **Variables en Vercel:** `SUPPORT_EMAIL`, `LEGAL_OWNER_NAME`, `LEGAL_ADDRESS` (ver `.env.example`).
2. **Aplicar la migración 0013** en Supabase (`npm run db:migrate` o pegar `migrations/0013_compliance.sql`). Sin ella todo sigue funcionando, pero denuncias, bloqueos y consentimientos quedan desactivados; `/api/health` la lista como faltante.
3. **Revisión legal** de los tres textos.
4. **Decisión de cobro en iOS** (IAP, enlace externo en EE. UU. o sin compras). Hoy la app nativa oculta los botones de pago (`allowNativeCheckout`). Ojo: la sección KluCredits de Cuenta muestra precios aunque estén desactivados; en la app iOS debe ocultarse por completo si se elige «sin compras» (guía 3.1.1/3.1.3).
5. **Pollinations anónimo:** sin clave, sus endpoints públicos pueden mostrar los prompts en su feed público. Recomendado en producción: `POLLINATIONS_ENABLED=false` o usar `POLLINATIONS_API_KEY`.

## 3. App Store Connect (para el hilo de iOS)

**Clasificación por edad (cuestionario 2025):** contenido generado por usuarios = Sí; IA generativa = Sí; alcohol/tabaco/drogas = «Poco frecuente/leve» (Tropi y el aguardiente); violencia de dibujos animados = Poco frecuente; sexual/desnudos = No (bloqueado). Resultado esperado: **13+**. No inscribir en la categoría Kids.

**Etiquetas de privacidad (App Privacy):**

| Dato | Uso | Vinculado al usuario | Rastreo |
|---|---|---|---|
| Nombre, correo | Funcionalidad de la app | Sí | No |
| Contenido del usuario (fotos, otros) | Funcionalidad de la app | Sí | No |
| Historial de compras | Funcionalidad de la app | Sí | No |
| Identificadores de usuario/dispositivo (push) | Funcionalidad de la app | Sí | No |
| Datos de diagnóstico (si se añade crash reporting) | Funcionalidad | No | No |

**Manifiesto de privacidad (`PrivacyInfo.xcprivacy`):** `NSPrivacyTracking=false`; razones de API requeridas: `UserDefaults` (CA92.1) por SecureStore/AsyncStorage, `FileTimestamp` (C617.1) si se gestionan archivos PDF/video. Expo lo genera con `ios.privacyManifests` en `app.json`.

**Notas para el revisor:** cuenta demo con correo verificado y permiso de IA concedido; explicar dónde están Denunciar, Bloquear, Borrar cuenta y Soporte; indicar que el contenido sexual está bloqueado por filtro y moderación humana.

## 4. Endpoints nuevos (compartidos por web y app)

- `POST /api/auth/register` ahora exige `acceptTerms: true`, `ageConfirmed: true`; `aiConsent` opcional.
- `GET /api/auth/me` → `consent: { needsTerms, needsAiConsent, termsVersion }`.
- `POST /api/auth/consent`, `POST /api/auth/ai-consent { granted }`, `GET /api/auth/export`.
- `POST /api/social/report`, `POST|DELETE /api/social/block/:userId`, `GET /api/social/blocks`, `DELETE /api/social/comics/:id/comments/:commentId`.
- Admin: `GET /api/admin/reports?status=`, `PATCH /api/admin/reports/:id { action: dismiss|remove|suspend }`, `DELETE /api/admin/suspensions/:userId`.
- Errores: `428 consent_required`, `422 content_blocked`, `403 account_suspended` (campo `code` en la respuesta).

## 5. Pruebas ejecutadas (local, Postgres 16)

`npm run check`, `build`, `build:vercel`, `db:migrate`, `db:verify` (28 tablas con RLS), `test` (e2e completo), `test:storage`, `test:serverless`, `test:reference`, `test:book`, `test:voice`, `test:compliance` (13 bloques): **todo OK**. Capturas móviles (iPhone 13) de registro, Cuenta y aviso de IA revisadas.

## 6. Limitaciones

- El filtro es por palabras clave (español/inglés): frena lo evidente, no sustituye la revisión humana. Mejora futura sin coste extra: Llama Guard en Cloudflare Workers AI (cuota gratuita) para prompts de imagen.
- No se analiza la imagen generada (solo el texto que la pide).
- Los comentarios tienen API pero aún no interfaz en la web; cuando se añada, usar `ReportButton targetType="comment"`.
