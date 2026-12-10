import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import { API_URL } from "./config";
import { ApiError, authHeaders, handleJson } from "./api";
import { loadToken } from "./session";

/** El servidor (Vercel) acepta subidas de hasta 4 MB: se reduce a 1600 px y JPEG antes de enviar. */
const MAX_SIDE = 1600;

export type PickResult = { url: string } | { canceled: true } | { denied: true };

/**
 * Elige una foto de la galería y la sube a la cuenta (/api/uploads). Devuelve la URL /media/... propia.
 * iOS 14+ usa el selector del sistema (PHPicker), que no requiere permiso de fotos completo; si el sistema
 * lo pide y la persona lo niega, se devuelve { denied: true } para mostrar cómo activarlo en Ajustes.
 */
export async function pickAndUploadImage(): Promise<PickResult> {
  const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (!perm.granted && perm.canAskAgain === false && perm.accessPrivileges !== "limited") return { denied: true };
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 1, exif: false });
  if (res.canceled || !res.assets?.length) return { canceled: true };
  const a = res.assets[0];
  const scale = Math.min(1, MAX_SIDE / Math.max(a.width || MAX_SIDE, a.height || MAX_SIDE));
  const ctx = ImageManipulator.manipulate(a.uri);
  if (scale < 1) ctx.resize({ width: Math.round(a.width * scale) });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  return { url: await uploadFile(out.uri, "image/jpeg") };
}

export async function uploadFile(uri: string, mimeType: string): Promise<string> {
  await loadToken();
  const file = new File(uri);
  let result;
  try {
    result = await file.upload(API_URL + "/api/uploads", {
      httpMethod: "POST",
      uploadType: 1, // UploadType.MULTIPART
      fieldName: "file",
      mimeType,
      headers: authHeaders(),
    });
  } catch {
    throw new ApiError(0, "No se pudo subir la imagen. Revisa tu conexión.", undefined, true);
  }
  let data: any = null;
  try { data = JSON.parse(result.body); } catch { /* respuesta no JSON */ }
  const r = await handleJson<{ url: string }>(result.status, data, "/api/uploads");
  return r.url;
}
