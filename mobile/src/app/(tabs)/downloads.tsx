import { useCallback, useState } from "react";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { File } from "expo-file-system";
import { Notice } from "@/components/ui";
import { colors, MAX_WIDTH, radius } from "@/components/theme";
import { savedPdfs, shareFile } from "@/lib/pdf";
import { errMsg } from "@/lib/api";

/** PDFs guardados en el dispositivo (Documentos/ComicKlu). Abrirlos o compartirlos no consume cupo. */
export default function Downloads() {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => setFiles(savedPdfs()), []);
  useFocusEffect(load);

  async function open(f: File) {
    try {
      if (await f.canPreview()) await f.preview(); // Vista rápida nativa de iOS
      else await shareFile(f.uri, "application/pdf", f.name);
    } catch (e) { setError(errMsg(e)); }
  }

  function remove(f: File) {
    Alert.alert("Eliminar PDF", `Se borrará «${f.name}» de este dispositivo. No te devuelve la descarga del mes.`, [
      { text: "Cancelar", style: "cancel" },
      { text: "Eliminar", style: "destructive", onPress: () => { try { f.delete(); } catch { /* ya no existe */ } load(); } },
    ]);
  }

  return (
    <FlatList
      data={files}
      keyExtractor={(f) => f.uri}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" }}
      ListHeaderComponent={<>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Text style={{ color: colors.muted, marginBottom: 12 }}>También los encuentras en la app Archivos → En mi iPhone/iPad → ComicKlu.</Text>
      </>}
      ListEmptyComponent={<Text style={{ color: colors.muted, textAlign: "center", marginTop: 40 }}>Aún no has descargado PDFs. Ábrelos desde el editor con «Descargar PDF».</Text>}
      renderItem={({ item }) => (
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: radius.m, borderWidth: 1, borderColor: colors.line, padding: 12, marginBottom: 10, gap: 10 }}>
          <Ionicons name="document-text" size={30} color={colors.pink} />
          <Pressable style={{ flex: 1 }} onPress={() => open(item)} accessibilityRole="button" accessibilityLabel={`Abrir ${item.name}`}>
            <Text style={{ fontWeight: "700", color: colors.ink }} numberOfLines={2}>{item.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{((item.size ?? 0) / 1024 / 1024).toFixed(1)} MB</Text>
          </Pressable>
          <Pressable onPress={() => shareFile(item.uri, "application/pdf", item.name).catch((e) => setError(errMsg(e)))} accessibilityLabel="Compartir" hitSlop={8}>
            <Ionicons name="share-outline" size={24} color={colors.ink} />
          </Pressable>
          <Pressable onPress={() => remove(item)} accessibilityLabel="Eliminar" hitSlop={8}>
            <Ionicons name="trash-outline" size={22} color={colors.red} />
          </Pressable>
        </View>
      )}
    />
  );
}
