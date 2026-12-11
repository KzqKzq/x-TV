pub mod download;
pub mod m3u8;
pub mod proxy;

use nsh_core::prelude::*;
use std::collections::HashMap;

/// Native media proxy, M3U8 ad filter, and IPTV playlist parser for LibreTV Desktop.
#[module]
pub struct LibreTvNative;

#[module]
impl LibreTvNative {
    /// Registers a file transfer before its asynchronous work starts, so early cancellation is safe.
    pub fn prepare_download(id: String) -> Result<(), String> {
        download::prepare(id)
    }

    /// Interrupts an active or not-yet-started file transfer.
    pub fn cancel_download(id: String) {
        download::cancel(&id);
    }

    /// Streams a cancellable HTTP(S) file to a staging path off the UI thread.
    pub async fn download_to_file_cancellable(
        url: String,
        dest_path: String,
        id: String,
    ) -> Result<String, String> {
        blocking(move || {
            let bytes = download::run(&url, &dest_path, &id)?;
            Ok(format!("{{\"bytes\":{bytes}}}"))
        })
        .await
        .map_err(|e| format!("下载任务失败: {e}"))?
    }
    /// Starts the local loopback CORS stream proxy (idempotent) and returns JSON `{ port, baseUrl }`.
    pub fn start_proxy() -> Result<String, String> {
        let port = proxy::ensure_proxy_started()?;
        Ok(format!(
            "{{\"port\":{},\"baseUrl\":\"http://127.0.0.1:{}\"}}",
            port, port
        ))
    }

    /// Updates upstream proxy & User-Agent settings as JSON (`ProxyConfig`).
    pub fn set_proxy_config(config_json: String) -> Result<String, String> {
        let cfg: proxy::ProxyConfig =
            serde_json::from_str(&config_json).map_err(|e| format!("配置格式错误: {e}"))?;
        proxy::update_proxy_config(cfg)?;
        Ok("{\"ok\":true}".to_string())
    }

    /// Performs a native HTTP GET off the UI thread (bypassing browser CORS/Referer limits).
    pub async fn http_get(url: String, headers_json: String) -> Result<String, String> {
        blocking(move || {
            let headers: HashMap<String, String> = if headers_json.trim().is_empty() {
                HashMap::new()
            } else {
                serde_json::from_str(&headers_json).unwrap_or_default()
            };
            proxy::http_get_text(&url, &headers)
        })
        .await
        .map_err(|e| format!("任务执行失败: {e}"))?
    }

    /// Streams a remote URL directly to disk off the UI thread (avoids the 8 MiB JS fs.writeFile limit).
    pub async fn download_to_file(url: String, dest_path: String) -> Result<String, String> {
        blocking(move || {
            let bytes = proxy::download_url_to_file(&url, &dest_path)?;
            Ok(format!("{{\"bytes\":{bytes}}}"))
        })
        .await
        .map_err(|e| format!("下载任务失败: {e}"))?
    }

    /// Strips `#EXT-X-DISCONTINUITY` ad slices from an M3U8 playlist and returns JSON `AdFilterResult`.
    pub fn strip_m3u8_ads(playlist: String, base_url: String) -> Result<String, String> {
        let result = m3u8::filter_ad_segments(&playlist, &base_url);
        serde_json::to_string(&result).map_err(|e| e.to_string())
    }

    /// Parses an IPTV `#EXTM3U` playlist in Rust and returns JSON `IptvParsedChannel[]`.
    pub fn parse_iptv_m3u(content: String) -> Result<String, String> {
        let list = m3u8::parse_iptv_m3u(&content);
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }
}

#[native_module("libretv-native")]
fn native(registry: &mut Registry) {
    registry.assets(assets!());
    registry.module::<LibreTvNative>();
}
