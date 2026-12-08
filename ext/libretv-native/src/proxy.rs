use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::m3u8::{decode_component, encode_component, filter_ad_segments, rewrite_m3u8_urls};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    pub upstream_proxy: Option<String>,
    pub default_user_agent: Option<String>,
}

static SERVER_STATE: OnceLock<Arc<ProxyServerState>> = OnceLock::new();

struct ProxyServerState {
    port: u16,
    config: Mutex<ProxyConfig>,
}

impl ProxyServerState {
    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn build_agent(&self, timeout_secs: u64) -> Result<ureq::Agent, String> {
        let cfg = self.config.lock().map_err(|e| e.to_string())?.clone();
        let mut builder = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(timeout_secs))
            .redirects(8);
        if let Some(proxy_str) = cfg.upstream_proxy.filter(|s| !s.trim().is_empty()) {
            let proxy = ureq::Proxy::new(proxy_str.trim())
                .map_err(|e| format!("无效代理地址: {e}"))?;
            builder = builder.proxy(proxy);
        }
        Ok(builder.build())
    }
}

pub fn ensure_proxy_started() -> Result<u16, String> {
    if let Some(state) = SERVER_STATE.get() {
        return Ok(state.port);
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("无法绑定本地代理端口: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取本地代理端口失败: {e}"))?
        .port();

    let state = Arc::new(ProxyServerState {
        port,
        config: Mutex::new(ProxyConfig {
            upstream_proxy: None,
            default_user_agent: Some(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string(),
            ),
        }),
    });

    if SERVER_STATE.set(state.clone()).is_err() {
        return Ok(SERVER_STATE.get().unwrap().port);
    }

    thread::Builder::new()
        .name("libretv-proxy-accept".to_string())
        .spawn(move || {
            for incoming in listener.incoming() {
                let Ok(stream) = incoming else {
                    continue;
                };
                let st = state.clone();
                let _ = thread::Builder::new()
                    .name("libretv-proxy-conn".to_string())
                    .spawn(move || {
                        let _ = handle_connection(stream, &st);
                    });
            }
        })
        .map_err(|e| format!("启动代理线程失败: {e}"))?;

    Ok(port)
}

pub fn update_proxy_config(cfg: ProxyConfig) -> Result<(), String> {
    let _ = ensure_proxy_started()?;
    if let Some(state) = SERVER_STATE.get() {
        let mut guard = state.config.lock().map_err(|e| e.to_string())?;
        *guard = cfg;
    }
    Ok(())
}

pub fn http_get_text(url: &str, headers: &HashMap<String, String>) -> Result<String, String> {
    let _ = ensure_proxy_started()?;
    let state = SERVER_STATE.get().ok_or("代理服务未就绪")?;
    let agent = state.build_agent(15)?;
    let mut req = agent.get(url);

    let default_ua = state
        .config
        .lock()
        .ok()
        .and_then(|c| c.default_user_agent.clone())
        .unwrap_or_else(|| "Mozilla/5.0".to_string());
    if !headers.keys().any(|k| k.eq_ignore_ascii_case("user-agent")) {
        req = req.set("User-Agent", &default_ua);
    }
    for (k, v) in headers {
        req = req.set(k, v);
    }

    let resp = req.call().map_err(|e| format!("请求失败: {e}"))?;
    resp.into_string().map_err(|e| format!("读取响应失败: {e}"))
}

fn handle_connection(mut stream: TcpStream, state: &ProxyServerState) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let cloned = stream.try_clone()?;
    let mut reader = BufReader::new(cloned);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }

    let parts: Vec<&str> = request_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        return write_error(&mut stream, 400, "Bad Request");
    }
    let method = parts[0];
    let target = parts[1];

    let mut req_headers: HashMap<String, String> = HashMap::new();
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line)?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            req_headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    if method.eq_ignore_ascii_case("OPTIONS") {
        return write_cors_preflight(&mut stream);
    }
    if !method.eq_ignore_ascii_case("GET") && !method.eq_ignore_ascii_case("HEAD") {
        return write_error(&mut stream, 405, "Method Not Allowed");
    }

    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let params = parse_query(query);

    match path {
        "/health" => write_json_ok(&mut stream, &format!("{{\"ok\":true,\"port\":{}}}", state.port)),
        "/local" => {
            let Some(file_path) = params.get("path") else {
                return write_error(&mut stream, 400, "Missing path");
            };
            serve_local_file(&mut stream, PathBuf::from(file_path), &req_headers)
        }
        "/stream" => {
            let Some(raw_url) = params.get("url") else {
                return write_error(&mut stream, 400, "Missing url");
            };
            serve_remote_stream(&mut stream, state, raw_url, &params, &req_headers)
        }
        _ => write_error(&mut stream, 404, "Not Found"),
    }
}

fn serve_remote_stream(
    stream: &mut TcpStream,
    state: &ProxyServerState,
    raw_url: &str,
    params: &HashMap<String, String>,
    req_headers: &HashMap<String, String>,
) -> std::io::Result<()> {
    if !(raw_url.starts_with("http://") || raw_url.starts_with("https://")) {
        return write_error(stream, 400, "Unsupported scheme");
    }

    let agent = match state.build_agent(25) {
        Ok(a) => a,
        Err(e) => return write_error(stream, 502, &e),
    };

    let build_req = || {
        let mut req = agent.get(raw_url);
        if let Some(referer) = params.get("ref").filter(|s| !s.is_empty()) {
            req = req.set("Referer", referer);
        } else if raw_url.contains("doubanio.com") {
            req = req.set("Referer", "https://movie.douban.com/");
        }
        if let Some(ua) = params.get("ua").filter(|s| !s.is_empty()) {
            req = req.set("User-Agent", ua);
        } else if let Ok(cfg) = state.config.lock() {
            if let Some(ua) = &cfg.default_user_agent {
                req = req.set("User-Agent", ua);
            }
        }
        if let Some(range) = req_headers.get("range") {
            req = req.set("Range", range);
        }
        req
    };

    // Retry transient connection drops (e.g. flaky CDN nodes) up to 3 times.
    let mut last_err = String::new();
    let mut resp_opt = None;
    for attempt in 0..3 {
        match build_req().call() {
            Ok(r) => {
                resp_opt = Some(r);
                break;
            }
            Err(e) => {
                last_err = e.to_string();
                if matches!(e, ureq::Error::Status(_, _)) {
                    break;
                }
                thread::sleep(Duration::from_millis(250 * (attempt + 1)));
            }
        }
    }
    let resp = match resp_opt {
        Some(r) => r,
        None => return write_error(stream, 502, &format!("Upstream error: {last_err}")),
    };

    let status = resp.status();
    let content_type = resp
        .header("content-type")
        .unwrap_or("application/octet-stream")
        .to_string();
    let final_url = resp.get_url().to_string();
    let is_playlist = content_type.to_ascii_lowercase().contains("mpegurl")
        || final_url.to_ascii_lowercase().contains(".m3u8")
        || raw_url.to_ascii_lowercase().contains(".m3u8");

    if is_playlist {
        let mut body = String::new();
        if let Err(e) = resp.into_reader().take(8 * 1024 * 1024).read_to_string(&mut body) {
            return write_error(stream, 502, &format!("Playlist read failed: {e}"));
        }
        let strip_ads = params.get("strip_ads").map(|v| v == "1").unwrap_or(true);
        let processed = if strip_ads {
            filter_ad_segments(&body, &final_url).content
        } else {
            body
        };

        let mut extra_parts = Vec::new();
        if let Some(r) = params.get("ref").filter(|s| !s.is_empty()) {
            extra_parts.push(format!("ref={}", encode_component(r)));
        }
        if let Some(ua) = params.get("ua").filter(|s| !s.is_empty()) {
            extra_parts.push(format!("ua={}", encode_component(ua)));
        }
        extra_parts.push(format!("strip_ads={}", if strip_ads { "1" } else { "0" }));

        let rewritten = rewrite_m3u8_urls(
            &processed,
            &final_url,
            &state.origin(),
            &extra_parts.join("&"),
        );
        let bytes = rewritten.as_bytes();
        let headers = format!(
            "HTTP/1.1 200 OK\r\n\
             Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n\
             Content-Length: {}\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Access-Control-Allow-Headers: *\r\n\
             Cache-Control: no-cache\r\n\
             Connection: close\r\n\r\n",
            bytes.len()
        );
        stream.write_all(headers.as_bytes())?;
        return stream.write_all(bytes);
    }

    let content_range = resp.header("content-range").map(|s| s.to_string());
    let content_length = resp.header("content-length").map(|s| s.to_string());

    let mut head = format!(
        "HTTP/1.1 {} {}\r\n\
         Content-Type: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Headers: *\r\n\
         Accept-Ranges: bytes\r\n\
         Connection: close\r\n",
        status,
        if status == 206 { "Partial Content" } else { "OK" },
        content_type
    );
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    if let Some(cl) = content_length {
        head.push_str(&format!("Content-Length: {}\r\n", cl));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;

    let mut reader = resp.into_reader();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        stream.write_all(&buf[..n])?;
    }
    Ok(())
}

fn serve_local_file(
    stream: &mut TcpStream,
    path: PathBuf,
    req_headers: &HashMap<String, String>,
) -> std::io::Result<()> {
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return write_error(stream, 404, "File Not Found"),
    };
    let len = file.metadata()?.len();
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "ts" => "video/mp2t",
        "m3u8" => "application/vnd.apple.mpegurl",
        _ => "application/octet-stream",
    };

    if let Some(range_hdr) = req_headers.get("range").and_then(|r| parse_byte_range(r, len)) {
        let (start, end) = range_hdr;
        let count = end - start + 1;
        file.seek(SeekFrom::Start(start))?;
        let head = format!(
            "HTTP/1.1 206 Partial Content\r\n\
             Content-Type: {}\r\n\
             Content-Length: {}\r\n\
             Content-Range: bytes {}-{}/{}\r\n\
             Accept-Ranges: bytes\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Connection: close\r\n\r\n",
            mime, count, start, end, len
        );
        stream.write_all(head.as_bytes())?;
        return copy_exact(&mut file, stream, count);
    }

    let head = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: {}\r\n\
         Content-Length: {}\r\n\
         Accept-Ranges: bytes\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Connection: close\r\n\r\n",
        mime, len
    );
    stream.write_all(head.as_bytes())?;
    copy_exact(&mut file, stream, len)
}

fn copy_exact(file: &mut File, stream: &mut TcpStream, mut remaining: u64) -> std::io::Result<()> {
    let mut buf = [0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(buf.len());
        let n = file.read(&mut buf[..to_read])?;
        if n == 0 {
            break;
        }
        stream.write_all(&buf[..n])?;
        remaining -= n as u64;
    }
    Ok(())
}

fn parse_byte_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = header.strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;
    let start = start_s.trim().parse::<u64>().ok()?;
    let end = if end_s.trim().is_empty() {
        total - 1
    } else {
        end_s.trim().parse::<u64>().ok()?.min(total - 1)
    };
    if start > end || start >= total {
        return None;
    }
    Some((start, end))
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(decode_component(k), decode_component(v));
    }
    map
}

fn write_cors_preflight(stream: &mut TcpStream) -> std::io::Result<()> {
    stream.write_all(
        b"HTTP/1.1 204 No Content\r\n\
          Access-Control-Allow-Origin: *\r\n\
          Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
          Access-Control-Allow-Headers: *\r\n\
          Connection: close\r\n\r\n",
    )
}

fn write_json_ok(stream: &mut TcpStream, json: &str) -> std::io::Result<()> {
    let bytes = json.as_bytes();
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        bytes.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(bytes)
}

fn write_error(stream: &mut TcpStream, code: u16, msg: &str) -> std::io::Result<()> {
    let bytes = msg.as_bytes();
    let head = format!(
        "HTTP/1.1 {} Error\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        code,
        bytes.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_http_byte_ranges() {
        assert_eq!(parse_byte_range("bytes=0-1023", 4096), Some((0, 1023)));
        assert_eq!(parse_byte_range("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_byte_range("bytes=900-5000", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=1000-1001", 1000), None);
    }

    #[test]
    fn parses_encoded_stream_query_params() {
        let map = parse_query("url=https%3A%2F%2Fcdn.example%2Findex.m3u8&strip_ads=1");
        assert_eq!(
            map.get("url").map(String::as_str),
            Some("https://cdn.example/index.m3u8")
        );
        assert_eq!(map.get("strip_ads").map(String::as_str), Some("1"));
    }
}
