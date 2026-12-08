import type { HistoryRecord, ServerSyncConfig, VodSource } from "../types";
import { nativeHttpGet } from "./nativeBridge";

/** Verifies connectivity to an optional self-hosted LibreTV server instance. */
export async function testLibreTvServer(config: ServerSyncConfig): Promise<{ ok: boolean; message: string }> {
  const base = config.serverUrl.trim().replace(/\/+$/, "");
  if (!(base.startsWith("http://") || base.startsWith("https://"))) {
    return { ok: false, message: "请输入有效的服务端 HTTP/HTTPS 地址" };
  }
  try {
    const headers: Record<string, string> = {};
    if (config.authPassword.trim()) {
      headers["x-libretv-auth"] = config.authPassword.trim();
    }
    await nativeHttpGet(`${base}/api/health`, headers, 6000);
    return { ok: true, message: "服务端连接正常" };
  } catch {
    // Fallback to checking root HTML (standard LibreTV server always serves index.html)
    try {
      const html = await nativeHttpGet(base, {}, 6000);
      if (html.toLowerCase().includes("libretv") || html.includes("<html")) {
        return { ok: true, message: "已连接到 LibreTV 服务端（仅首页可达）" };
      }
      return { ok: false, message: "目标地址响应异常" };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "无法连接到服务端",
      };
    }
  }
}

/** Pushes local watch history & enabled sources to a self-hosted LibreTV sync endpoint when enabled. */
export async function syncWithLibreTvServer(
  config: ServerSyncConfig,
  payload: { history: HistoryRecord[]; sources: VodSource[] },
): Promise<{ syncedAt: number }> {
  const base = config.serverUrl.trim().replace(/\/+$/, "");
  if (!config.enabled || !base) {
    throw new Error("未启用自建服务端同步");
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.authPassword.trim()) {
    headers["x-libretv-auth"] = config.authPassword.trim();
  }
  const res = await fetch(`${base}/api/sync`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      client: "libretv-windows-nsh",
      updatedAt: Date.now(),
      history: payload.history.slice(0, 60),
      sources: payload.sources.map((s) => ({ id: s.id, name: s.name, baseUrl: s.baseUrl, enabled: s.enabled })),
    }),
  });
  if (!res.ok) {
    throw new Error(`服务端同步返回 HTTP ${res.status}`);
  }
  return { syncedAt: Date.now() };
}
