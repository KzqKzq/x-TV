use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::m3u8::{decode_component, encode_component, filter_ad_segments, rewrite_m3u8_urls};

const MAX_CONCURRENT_IMAGE_FETCHES: usize = 4;
const MAX_IMAGE_CACHE_ENTRIES: usize = 128;
const MAX_IMAGE_CACHE_BYTES: usize = 24 * 1024 * 1024;
const MAX_SINGLE_CACHED_IMAGE_BYTES: usize = 3 * 1024 * 1024;
const DOUBAN_IMAGE_MIRRORS: [&str; 4] = [
    "img3.doubanio.com",
    "img1.doubanio.com",
    "img2.doubanio.com",
    "img9.doubanio.com",
];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    pub upstream_proxy: Option<String>,
    pub default_user_agent: Option<String>,
}

static SERVER_STATE: OnceLock<Arc<ProxyServerState>> = OnceLock::new();

#[derive(Clone)]
struct CachedImage {
    content_type: String,
    body: Arc<Vec<u8>>,
}

struct ImageCache {
    entries: HashMap<String, CachedImage>,
    order: VecDeque<String>,
    total_bytes: usize,
    max_entries: usize,
    max_bytes: usize,
}

impl ImageCache {
    fn new(max_entries: usize, max_bytes: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            total_bytes: 0,
            max_entries,
            max_bytes,
        }
    }

    fn get(&self, key: &str) -> Option<CachedImage> {
        self.entries.get(key).cloned()
    }

    fn insert(&mut self, key: String, content_type: String, body: Vec<u8>) {
        let size = body.len();
        if size == 0 || size > self.max_bytes {
            return;
        }
        if let Some(prev) = self.entries.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(prev.body.len());
            self.order.retain(|k| k != &key);
        }
        while self.entries.len() >= self.max_entries || self.total_bytes + size > self.max_bytes {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.body.len());
            }
        }
        self.total_bytes += size;
        self.order.push_back(key.clone());
        self.entries.insert(
            key,
            CachedImage {
                content_type,
                body: Arc::new(body),
            },
        );
    }
}

struct ConcurrencyLimiter {
    active: Mutex<usize>,
    cvar: Condvar,
    max: usize,
}

struct ConcurrencyPermit<'a> {
    limiter: &'a ConcurrencyLimiter,
}

impl ConcurrencyLimiter {
    fn new(max: usize) -> Self {
        Self {
            active: Mutex::new(0),
            cvar: Condvar::new(),
            max: max.max(1),
        }
    }

    fn acquire(&self) -> ConcurrencyPermit<'_> {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        while *guard >= self.max {
            guard = self.cvar.wait(guard).unwrap_or_else(|e| e.into_inner());
        }
        *guard += 1;
        ConcurrencyPermit { limiter: self }
    }
}

impl Drop for ConcurrencyPermit<'_> {
    fn drop(&mut self) {
        let mut guard = self
            .limiter
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *guard = guard.saturating_sub(1);
        self.limiter.cvar.notify_one();
    }
}

struct ProxyServerState {
    port: u16,
    config: Mutex<ProxyConfig>,
    api_agent: Mutex<ureq::Agent>,
    stream_agent: Mutex<ureq::Agent>,
    image_limiter: ConcurrencyLimiter,
    image_cache: Mutex<ImageCache>,
}

fn build_ureq_agent(cfg: &ProxyConfig, timeout_secs: u64) -> Result<ureq::Agent, String> {
    let mut builder = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(timeout_secs))
        .redirects(8);
    if let Some(proxy_str) = cfg
        .upstream_proxy
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let proxy = ureq::Proxy::new(proxy_str).map_err(|e| format!("无效代理地址: {e}"))?;
        builder = builder.proxy(proxy);
    }
    Ok(builder.build())
}

impl ProxyServerState {
    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn get_api_agent(&self) -> Result<ureq::Agent, String> {
        self.api_agent
            .lock()
            .map(|a| a.clone())
            .map_err(|e| e.to_string())
    }

    fn get_stream_agent(&self) -> Result<ureq::Agent, String> {
        self.stream_agent
            .lock()
            .map(|a| a.clone())
            .map_err(|e| e.to_string())
    }
}

pub fn ensure_proxy_started() -> Result<u16, String> {
    if let Some(state) = SERVER_STATE.get() {
        return Ok(state.port);
    }

    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("无法绑定本地代理端口: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取本地代理端口失败: {e}"))?
        .port();

    let default_cfg = ProxyConfig {
        upstream_proxy: None,
        default_user_agent: Some(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string(),
        ),
    };
    let api_agent = build_ureq_agent(&default_cfg, 15)?;
    let stream_agent = build_ureq_agent(&default_cfg, 25)?;

    let state = Arc::new(ProxyServerState {
        port,
        config: Mutex::new(default_cfg),
        api_agent: Mutex::new(api_agent),
        stream_agent: Mutex::new(stream_agent),
        image_limiter: ConcurrencyLimiter::new(MAX_CONCURRENT_IMAGE_FETCHES),
        image_cache: Mutex::new(ImageCache::new(
            MAX_IMAGE_CACHE_ENTRIES,
            MAX_IMAGE_CACHE_BYTES,
        )),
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
    let new_api_agent = build_ureq_agent(&cfg, 15)?;
    let new_stream_agent = build_ureq_agent(&cfg, 25)?;
    if let Some(state) = SERVER_STATE.get() {
        *state.config.lock().map_err(|e| e.to_string())? = cfg;
        *state.api_agent.lock().map_err(|e| e.to_string())? = new_api_agent;
        *state.stream_agent.lock().map_err(|e| e.to_string())? = new_stream_agent;
    }
    Ok(())
}

pub fn http_get_text(url: &str, headers: &HashMap<String, String>) -> Result<String, String> {
    let _ = ensure_proxy_started()?;
    let state = SERVER_STATE.get().ok_or("代理服务未就绪")?;
    let agent = state.get_api_agent()?;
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

pub fn download_config() -> Result<ProxyConfig, String> {
    ensure_proxy_started()?;
    SERVER_STATE
        .get()
        .ok_or("代理服务未就绪")?
        .config
        .lock()
        .map(|config| config.clone())
        .map_err(|e| e.to_string())
}

/// Streams a remote URL directly to a local file in 64 KB chunks (no 8 MiB JS `fs.writeFile` limit).
pub fn download_url_to_file(url: &str, dest_path: &str) -> Result<u64, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("不支持的下载地址协议".to_string());
    }
    let _ = ensure_proxy_started()?;
    let state = SERVER_STATE.get().ok_or("代理服务未就绪")?;
    let agent = state.get_stream_agent()?;
    let default_ua = state
        .config
        .lock()
        .ok()
        .and_then(|c| c.default_user_agent.clone())
        .unwrap_or_else(|| "Mozilla/5.0".to_string());

    let mut last_err = String::new();
    let mut resp_opt = None;
    for attempt in 0..3u64 {
        let req = agent.get(url).set("User-Agent", &default_ua);
        match req.call() {
            Ok(r) => {
                resp_opt = Some(r);
                break;
            }
            Err(ureq::Error::Status(code, _)) => {
                last_err = format!("HTTP {code}");
                if (code == 429 || code >= 500) && attempt < 2 {
                    thread::sleep(Duration::from_millis(250 * (attempt + 1)));
                    continue;
                }
                break;
            }
            Err(e) => {
                last_err = e.to_string();
                if attempt < 2 {
                    thread::sleep(Duration::from_millis(250 * (attempt + 1)));
                }
            }
        }
    }
    let resp = resp_opt.ok_or_else(|| format!("下载失败: {last_err}"))?;

    let path = PathBuf::from(dest_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建下载目录失败: {e}"))?;
    }
    let mut file = File::create(&path).map_err(|e| format!("创建本地文件失败: {e}"))?;
    let mut reader = resp.into_reader();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if let Err(e) = file.write_all(&buf[..n]) {
                    let _ = std::fs::remove_file(&path);
                    return Err(format!("写入本地文件失败: {e}"));
                }
                total += n as u64;
            }
            Err(e) => {
                let _ = std::fs::remove_file(&path);
                return Err(format!("读取下载流失败: {e}"));
            }
        }
    }
    Ok(total)
}

fn is_likely_image_url(raw_url: &str) -> bool {
    let without_query = raw_url.split('?').next().unwrap_or(raw_url);
    let lower = without_query.to_ascii_lowercase();
    lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".png")
        || lower.ends_with(".webp")
        || lower.ends_with(".avif")
        || lower.ends_with(".gif")
        || lower.ends_with(".bmp")
        || lower.contains("doubanio.com/view/photo/")
        || lower.contains("lain.bgm.tv/pic/")
}

fn build_candidate_urls(raw_url: &str) -> Vec<String> {
    let mut candidates = vec![raw_url.to_string()];
    let Ok(parsed) = Url::parse(raw_url) else {
        return candidates;
    };
    let Some(host) = parsed.host_str() else {
        return candidates;
    };
    if !DOUBAN_IMAGE_MIRRORS
        .iter()
        .any(|m| m.eq_ignore_ascii_case(host))
    {
        return candidates;
    }

    let push_unique = |list: &mut Vec<String>, candidate: String| {
        if !list.iter().any(|u| u == &candidate) {
            list.push(candidate);
        }
    };

    // Fail over across Douban image CDN mirrors first at the requested resolution.
    for mirror in DOUBAN_IMAGE_MIRRORS {
        if mirror.eq_ignore_ascii_case(host) {
            continue;
        }
        let mut alt = parsed.clone();
        if alt.set_host(Some(mirror)).is_ok() {
            push_unique(&mut candidates, alt.to_string());
        }
    }

    // If an HD `/view/photo/l/public/` image fails (e.g., 404/403/418), fall back to standard poster size.
    if parsed.path().contains("/view/photo/l/public/") {
        let fallback_path = parsed.path().replace(
            "/view/photo/l/public/",
            "/view/photo/s_ratio_poster/public/",
        );
        let mut std_same = parsed.clone();
        std_same.set_path(&fallback_path);
        push_unique(&mut candidates, std_same.to_string());

        for mirror in DOUBAN_IMAGE_MIRRORS {
            let mut std_alt = std_same.clone();
            if std_alt.set_host(Some(mirror)).is_ok() {
                push_unique(&mut candidates, std_alt.to_string());
            }
        }
    }

    candidates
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
    let is_head = method.eq_ignore_ascii_case("HEAD");
    if !method.eq_ignore_ascii_case("GET") && !is_head {
        return write_error(&mut stream, 405, "Method Not Allowed");
    }

    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let params = parse_query(query);

    match path {
        "/health" => write_json_ok(
            &mut stream,
            &format!("{{\"ok\":true,\"port\":{}}}", state.port),
        ),
        "/local" => {
            let Some(file_path) = params.get("path") else {
                return write_error(&mut stream, 400, "Missing path");
            };
            serve_local_file(
                &mut stream,
                state,
                PathBuf::from(file_path),
                &req_headers,
                is_head,
            )
        }
        "/stream" => {
            let Some(raw_url) = params.get("url") else {
                return write_error(&mut stream, 400, "Missing url");
            };
            serve_remote_stream(&mut stream, state, raw_url, &params, &req_headers, is_head)
        }
        _ => write_error(&mut stream, 404, "Not Found"),
    }
}

fn write_cached_image(
    stream: &mut TcpStream,
    cached: &CachedImage,
    is_head: bool,
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: {}\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Headers: *\r\n\
         Cache-Control: public, max-age=3600\r\n\
         Connection: close\r\n\r\n",
        cached.content_type,
        cached.body.len()
    );
    stream.write_all(head.as_bytes())?;
    if !is_head {
        stream.write_all(&cached.body)?;
    }
    Ok(())
}

fn serve_remote_stream(
    stream: &mut TcpStream,
    state: &ProxyServerState,
    raw_url: &str,
    params: &HashMap<String, String>,
    req_headers: &HashMap<String, String>,
    is_head: bool,
) -> std::io::Result<()> {
    if !(raw_url.starts_with("http://") || raw_url.starts_with("https://")) {
        return write_error(stream, 400, "Unsupported scheme");
    }

    let is_image_req = is_likely_image_url(raw_url) && !req_headers.contains_key("range");
    let cache_key = if is_image_req {
        let custom_ref = params.get("ref").map(String::as_str).unwrap_or("");
        Some(format!("{raw_url}|{custom_ref}"))
    } else {
        None
    };

    if let Some(key) = &cache_key {
        if let Ok(cache) = state.image_cache.lock() {
            if let Some(hit) = cache.get(key) {
                return write_cached_image(stream, &hit, is_head);
            }
        }
    }

    // Throttle concurrent poster/image fetches so burst grid loads don't trigger upstream CDN resets.
    let _image_permit = if is_image_req {
        Some(state.image_limiter.acquire())
    } else {
        None
    };

    // Re-check cache after acquiring permit to coalesce duplicate concurrent poster fetches.
    if let Some(key) = &cache_key {
        if let Ok(cache) = state.image_cache.lock() {
            if let Some(hit) = cache.get(key) {
                return write_cached_image(stream, &hit, is_head);
            }
        }
    }

    let agent = match state.get_stream_agent() {
        Ok(a) => a,
        Err(e) => return write_error(stream, 502, &e),
    };

    let default_ua = state
        .config
        .lock()
        .ok()
        .and_then(|c| c.default_user_agent.clone());

    let candidates = build_candidate_urls(raw_url);
    let max_attempts_per_candidate: u64 = if candidates.len() > 1 { 2 } else { 3 };

    let mut last_err = String::new();
    let mut resp_opt = None;
    'outer: for candidate in &candidates {
        for attempt in 0..max_attempts_per_candidate {
            let mut req = agent.get(candidate);
            if let Some(referer) = params.get("ref").filter(|s| !s.is_empty()) {
                req = req.set("Referer", referer);
            } else if candidate.contains("doubanio.com") {
                req = req.set("Referer", "https://movie.douban.com/");
            }
            if let Some(ua) = params.get("ua").filter(|s| !s.is_empty()) {
                req = req.set("User-Agent", ua);
            } else if let Some(ua) = &default_ua {
                req = req.set("User-Agent", ua);
            }
            if is_image_req {
                req = req
                    .set(
                        "Accept",
                        "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
                    )
                    .set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
            }
            if let Some(range) = req_headers.get("range") {
                req = req.set("Range", range);
            }

            match req.call() {
                Ok(r) => {
                    resp_opt = Some(r);
                    break 'outer;
                }
                Err(ureq::Error::Status(code, _)) => {
                    last_err = format!("HTTP {code} ({candidate})");
                    let transient = code == 429 || code >= 500;
                    if transient && attempt + 1 < max_attempts_per_candidate {
                        thread::sleep(Duration::from_millis(180 * (attempt + 1)));
                        continue;
                    }
                    // Move on to the next Douban mirror/size candidate if available.
                    break;
                }
                Err(e) => {
                    last_err = e.to_string();
                    if attempt + 1 < max_attempts_per_candidate {
                        thread::sleep(Duration::from_millis(200 * (attempt + 1)));
                    }
                }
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
        if let Err(e) = resp
            .into_reader()
            .take(8 * 1024 * 1024)
            .read_to_string(&mut body)
        {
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
        if !is_head {
            stream.write_all(bytes)?;
        }
        return Ok(());
    }

    let content_range = resp.header("content-range").map(|s| s.to_string());
    let content_length = resp.header("content-length").map(|s| s.to_string());
    let parsed_len = content_length
        .as_deref()
        .and_then(|s| s.parse::<usize>().ok());

    // Cache normal 200 image payloads up to MAX_SINGLE_CACHED_IMAGE_BYTES for instant reuse.
    if status == 200
        && content_type.to_ascii_lowercase().starts_with("image/")
        && cache_key.is_some()
        && parsed_len
            .map(|n| n <= MAX_SINGLE_CACHED_IMAGE_BYTES)
            .unwrap_or(true)
    {
        let mut reader = resp.into_reader();
        let mut buffered = Vec::with_capacity(parsed_len.unwrap_or(64 * 1024).min(512 * 1024));
        let mut chunk = [0u8; 32 * 1024];
        let mut exceeded = false;
        loop {
            let n = match reader.read(&mut chunk) {
                Ok(n) => n,
                Err(e) => return write_error(stream, 502, &format!("Image read failed: {e}")),
            };
            if n == 0 {
                break;
            }
            buffered.extend_from_slice(&chunk[..n]);
            if buffered.len() > MAX_SINGLE_CACHED_IMAGE_BYTES {
                exceeded = true;
                break;
            }
        }

        if !exceeded {
            let cached = CachedImage {
                content_type: content_type.clone(),
                body: Arc::new(buffered),
            };
            if let Some(key) = cache_key {
                if let Ok(mut cache) = state.image_cache.lock() {
                    cache.insert(key, content_type, (*cached.body).clone());
                }
            }
            return write_cached_image(stream, &cached, is_head);
        }

        // Large image > 3 MB: stream prefix + remaining bytes directly.
        let mut head = format!(
            "HTTP/1.1 200 OK\r\n\
             Content-Type: {}\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Access-Control-Allow-Headers: *\r\n\
             Cache-Control: public, max-age=3600\r\n\
             Connection: close\r\n",
            content_type
        );
        if let Some(cl) = content_length {
            head.push_str(&format!("Content-Length: {}\r\n", cl));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes())?;
        if !is_head {
            stream.write_all(&buffered)?;
            loop {
                let n = reader.read(&mut chunk)?;
                if n == 0 {
                    break;
                }
                stream.write_all(&chunk[..n])?;
            }
        }
        return Ok(());
    }

    let mut head = format!(
        "HTTP/1.1 {} {}\r\n\
         Content-Type: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Headers: *\r\n\
         Accept-Ranges: bytes\r\n\
         Connection: close\r\n",
        status,
        if status == 206 {
            "Partial Content"
        } else {
            "OK"
        },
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

    if is_head {
        return Ok(());
    }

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
    state: &ProxyServerState,
    path: PathBuf,
    req_headers: &HashMap<String, String>,
    is_head: bool,
) -> std::io::Result<()> {
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return write_error(stream, 404, "File Not Found"),
    };
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    // Rewrite relative media entries in local VOD .m3u8 playlists to /local?path=... so hls.js can play cached .ts via byte-ranges.
    if ext == "m3u8" {
        let mut content = String::new();
        file.read_to_string(&mut content)?;
        let parent = path.parent().unwrap_or_else(|| std::path::Path::new("."));
        let rewritten = rewrite_local_m3u8(&content, parent, &state.origin());
        let bytes = rewritten.as_bytes();
        let head = format!(
            "HTTP/1.1 200 OK\r\n\
             Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n\
             Content-Length: {}\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Cache-Control: no-cache\r\n\
             Connection: close\r\n\r\n",
            bytes.len()
        );
        stream.write_all(head.as_bytes())?;
        if !is_head {
            stream.write_all(bytes)?;
        }
        return Ok(());
    }

    let len = file.metadata()?.len();
    let mime = match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "ts" => "video/mp2t",
        "m3u8" => "application/vnd.apple.mpegurl",
        _ => "application/octet-stream",
    };

    if let Some(range_hdr) = req_headers
        .get("range")
        .and_then(|r| parse_byte_range(r, len))
    {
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
        if is_head {
            return Ok(());
        }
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
    if is_head {
        return Ok(());
    }
    copy_exact(&mut file, stream, len)
}

fn rewrite_local_m3u8(content: &str, base_dir: &std::path::Path, origin: &str) -> String {
    let local_uri = |uri: &str| {
        if uri.starts_with("http://") || uri.starts_with("https://") {
            return uri.to_string();
        }
        let encoded = encode_component(&base_dir.join(uri).to_string_lossy());
        format!("{origin}/local?path={encoded}")
    };
    let mut out = String::with_capacity(content.len() + 256);
    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.starts_with('#') {
            // Keys and fMP4 initialization segments are URI attributes, not media lines.
            let mut rest = raw_line;
            while let Some(start) = rest.find("URI=\"") {
                let value_start = start + 5;
                let Some(end) = rest[value_start..].find('"') else {
                    break;
                };
                out.push_str(&rest[..value_start]);
                out.push_str(&local_uri(&rest[value_start..value_start + end]));
                out.push('"');
                rest = &rest[value_start + end + 1..];
            }
            out.push_str(rest);
            out.push('\n');
        } else if trimmed.is_empty()
            || trimmed.starts_with("http://")
            || trimmed.starts_with("https://")
        {
            out.push_str(raw_line);
            out.push('\n');
        } else {
            out.push_str(&local_uri(trimmed));
            out.push('\n');
        }
    }
    out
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
    #[test]
    fn local_hls_rewrites_key_and_init_attributes_without_changing_ranges() {
        let manifest = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x42\n#EXT-X-MAP:URI=\"init.mp4\",BYTERANGE=\"128@0\"\n#EXTINF:6,\n#EXT-X-BYTERANGE:64@128\nmedia.mp4\n";
        let rewritten = super::rewrite_local_m3u8(
            manifest,
            std::path::Path::new("cache"),
            "http://127.0.0.1:1",
        );
        assert_eq!(
            rewritten.matches("http://127.0.0.1:1/local?path=").count(),
            3
        );
        assert!(rewritten.contains("IV=0x42"));
        assert!(rewritten.contains("BYTERANGE=\"128@0\""));
        assert!(rewritten.contains("#EXT-X-BYTERANGE:64@128"));
    }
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

    #[test]
    fn builds_douban_mirror_and_size_failover_candidates() {
        let url = "https://img3.doubanio.com/view/photo/l/public/p2912345678.jpg";
        let candidates = build_candidate_urls(url);
        assert_eq!(candidates[0], url);
        assert!(candidates.contains(
            &"https://img1.doubanio.com/view/photo/l/public/p2912345678.jpg".to_string()
        ));
        assert!(candidates.contains(
            &"https://img2.doubanio.com/view/photo/l/public/p2912345678.jpg".to_string()
        ));
        assert!(candidates.contains(
            &"https://img9.doubanio.com/view/photo/l/public/p2912345678.jpg".to_string()
        ));
        assert!(
            candidates.contains(
                &"https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2912345678.jpg"
                    .to_string()
            )
        );
        assert!(
            candidates.contains(
                &"https://img1.doubanio.com/view/photo/s_ratio_poster/public/p2912345678.jpg"
                    .to_string()
            )
        );
        assert_eq!(candidates.len(), 8);

        let non_douban = "https://cdn.example.com/poster.jpg";
        assert_eq!(
            build_candidate_urls(non_douban),
            vec![non_douban.to_string()]
        );
    }

    #[test]
    fn image_cache_evicts_oldest_entries_when_limits_exceeded() {
        let mut cache = ImageCache::new(2, 10);
        cache.insert("a".to_string(), "image/jpeg".to_string(), vec![1, 2, 3, 4]);
        cache.insert("b".to_string(), "image/png".to_string(), vec![5, 6, 7, 8]);
        assert!(cache.get("a").is_some());
        assert!(cache.get("b").is_some());

        // Inserting "c" exceeds both entry limit (2) and byte limit (10)
        cache.insert(
            "c".to_string(),
            "image/webp".to_string(),
            vec![9, 10, 11, 12],
        );
        assert!(cache.get("a").is_none());
        assert!(cache.get("b").is_some());
        assert!(cache.get("c").is_some());
        assert_eq!(cache.total_bytes, 8);
    }

    #[test]
    fn proxy_caches_upstream_images_across_repeated_requests() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let upstream = TcpListener::bind("127.0.0.1:0").expect("bind mock upstream");
        let upstream_port = upstream.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_bg = hits.clone();
        let payload = b"\xff\xd8\xff\xe0MOCKJPEGDATA".to_vec();
        let payload_bg = payload.clone();

        thread::spawn(move || {
            for incoming in upstream.incoming().take(2) {
                let Ok(mut conn) = incoming else { break };
                hits_bg.fetch_add(1, Ordering::SeqCst);
                let mut reader = BufReader::new(conn.try_clone().unwrap());
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    if line == "\r\n" || line == "\n" {
                        break;
                    }
                    line.clear();
                }
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload_bg.len()
                );
                let _ = conn.write_all(head.as_bytes());
                let _ = conn.write_all(&payload_bg);
            }
        });

        let proxy_port = ensure_proxy_started().expect("start local proxy");
        let target = format!("http://127.0.0.1:{upstream_port}/poster.jpg");
        let proxy_url = format!(
            "http://127.0.0.1:{proxy_port}/stream?url={}",
            encode_component(&target)
        );

        let agent = ureq::AgentBuilder::new().build();
        for _ in 0..2 {
            let resp = agent.get(&proxy_url).call().expect("proxy request ok");
            assert_eq!(resp.status(), 200);
            assert_eq!(resp.header("content-type"), Some("image/jpeg"));
            let mut body = Vec::new();
            resp.into_reader().read_to_end(&mut body).unwrap();
            assert_eq!(body, payload);
        }
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn rewrites_local_vod_m3u8_to_proxy_local_paths() {
        let content = "#EXTM3U\n#EXT-X-VERSION:4\n#EXTINF:6.000,\n#EXT-X-BYTERANGE:1024@0\nepisode.ts\n#EXT-X-ENDLIST\n";
        let rewritten = rewrite_local_m3u8(
            content,
            std::path::Path::new("C:\\data\\downloads"),
            "http://127.0.0.1:43210",
        );
        assert!(rewritten.contains("#EXT-X-BYTERANGE:1024@0"));
        assert!(rewritten.contains("http://127.0.0.1:43210/local?path="));
        assert!(rewritten.contains("episode.ts"));
    }
}
