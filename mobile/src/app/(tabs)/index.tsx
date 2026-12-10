import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Notice } from "@/components/ui";
import { VerifyEmailBanner } from "@/components/VerifyEmailBanner";
import { colors, MAX_WIDTH, radius } from "@/components/theme";
import { api, errMsg } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { useAuth } from "@/lib/auth";
import { isUnlimited, type ComicSummary } from "@/lib/types";

export default function Library() {
  const { me, offline, refresh } = useAuth();
  const [items, setItems] = useState<ComicSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { width } = useWindowDimensions();
  // iPhone: 1 columna; iPad vertical: 2; iPad horizontal: 3.
  const cols = width >= 1000 ? 3 : width >= 600 ? 2 : 1;

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setItems(await api<ComicSummary[]>("GET", "/api/comics")); refresh().catch(() => {}); }
    catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [refresh]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const limit = me?.limits?.comics;
  const count = me?.comics ?? items?.length ?? 0;
  const atLimit = !isUnlimited(limit) && limit !== undefined && count >= limit;

  return (
    <FlatList
      key={cols}
      data={items ?? []}
      numColumns={cols}
      keyExtractor={(c) => String(c.id)}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 32, width: "100%", maxWidth: MAX_WIDTH * 1.6, alignSelf: "center" }}
      columnWrapperStyle={cols > 1 ? { gap: 12 } : undefined}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListHeaderComponent={
        <View>
          <VerifyEmailBanner />
          {offline ? <Notice kind="error">No pudimos conectar con ComicKlu. Desliza hacia abajo para reintentar.</Notice> : null}
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Text style={{ color: colors.muted, marginBottom: 12 }}>
            {isUnlimited(limit) ? `${count} historietas · Ilimitado` : `${count} de ${limit ?? "–"} historietas de tu plan`}
          </Text>
          {atLimit ? <Notice>Llegaste al máximo de historietas de tu plan. Elimina alguna desde la web o mejora tu plan para crear más.</Notice> : null}
        </View>
      }
      ListEmptyComponent={items && !error ? (
        <View style={{ alignItems: "center", padding: 32 }}>
          <Ionicons name="book-outline" size={56} color={colors.muted} />
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.ink, marginVertical: 10 }}>Aún no tienes historietas</Text>
          <Button title="Crear mi primera historieta" onPress={() => router.push("/create")} />
        </View>
      ) : undefined}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push({ pathname: "/comic/[id]", params: { id: String(item.id) } })}
          accessibilityRole="button" accessibilityLabel={`Abrir ${item.title}`}
          style={({ pressed }) => ({ flex: 1, marginBottom: 12, backgroundColor: "#fff", borderRadius: radius.m, borderWidth: 1, borderColor: colors.line, overflow: "hidden", opacity: pressed ? 0.85 : 1 })}
        >
          {item.coverUrl ? (
            <Image source={{ uri: mediaUrl(item.coverUrl)! }} style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: colors.line }} contentFit="cover" transition={150} />
          ) : (
            <View style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="chatbubble-ellipses" size={48} color={colors.ink} />
            </View>
          )}
          <View style={{ padding: 12 }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: colors.ink }} numberOfLines={1}>{item.title}</Text>
            {item.synopsis ? <Text style={{ color: colors.muted, marginTop: 4 }} numberOfLines={2}>{item.synopsis}</Text> : null}
            <Text style={{ color: colors.muted, marginTop: 6, fontSize: 12 }}>Editado {new Date(item.updatedAt).toLocaleDateString("es")}</Text>
          </View>
        </Pressable>
      )}
    />
  );
}
