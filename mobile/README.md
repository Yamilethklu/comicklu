# ComicKlu iOS (Expo)

App nativa de ComicKlu. Comparte backend (Vercel) y base de datos (Supabase) con la web.
Guía completa, auditoría y pasos de publicación: [`docs/MOVIL-IOS-EXPO.md`](../docs/MOVIL-IOS-EXPO.md).

```bash
cd mobile
npm install
npm run typecheck            # TypeScript
npx expo start               # con el cliente de desarrollo instalado en el iPhone
npm run build:dev            # EAS: cliente de desarrollo
npm run build:preview        # EAS: prueba interna
npm run build:prod           # EAS: App Store (número de compilación automático)
npm run submit:ios           # EAS Submit → TestFlight / App Store Connect
```

- Rutas: `src/app/` (Expo Router). Lógica: `src/lib/`. Componentes: `src/components/`.
- API: `EXPO_PUBLIC_API_URL` (por defecto `https://comicklu.vercel.app`, definido en `eas.json`).
- Contrato con el backend: desde la raíz, `npm run test:mobile`.
