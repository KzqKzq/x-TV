use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdFilterResult {
    pub content: String,
    pub removed_segments: usize,
    pub removed_seconds: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IptvParsedChannel {
    pub name: String,
    pub url: String,
    pub tvg_id: String,
    pub tvg_name: String,
    pub logo: String,
    pub group: String,
}

/// Resolves a possibly-relative playlist URI against its base URL.
pub fn resolve_uri(base: &str, target: &str) -> String {
    let trimmed = target.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    if let Ok(base_url) = Url::parse(base) {
        if let Ok(joined) = base_url.join(trimmed) {
            return joined.to_string();
        }
    }
    trimmed.to_string()
}

/// Percent-encodes arbitrary text for query string parameters.
pub fn encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for byte in input.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", byte));
            }
        }
    }
    out
}

/// Decodes a percent-encoded query component (`+` kept literal so URLs stay safe).
pub fn decode_component(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Detects and strips `#EXT-X-DISCONTINUITY` ad slices while preserving `#EXT-X-KEY` continuity.
pub fn filter_ad_segments(playlist: &str, base_url: &str) -> AdFilterResult {
    let lines: Vec<&str> = playlist.lines().collect();
    if !lines.iter().any(|l| l.trim() == "#EXT-X-DISCONTINUITY") {
        return AdFilterResult {
            content: playlist.to_string(),
            removed_segments: 0,
            removed_seconds: 0.0,
        };
    }

    let base_host = Url::parse(base_url)
        .ok()
        .and_then(|u| u.host_str().map(|s| s.to_string()));

    // Split media playlist lines into discontinuity blocks:
    // keep header lines before the first EXTINF / EXT-X-DISCONTINUITY intact.
    #[derive(Default)]
    struct Block {
        lines: Vec<String>,
        segment_count: usize,
        duration_secs: f64,
        has_foreign_host: bool,
        has_ad_keyword: bool,
        has_key_or_map: bool,
        started_with_discontinuity: bool,
    }

    let mut header_lines: Vec<String> = Vec::new();
    let mut footer_lines: Vec<String> = Vec::new();
    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;
    let mut pending_extinf_dur = 0.0f64;

    for raw in lines {
        let line = raw.trim_end_matches('\r');
        let trimmed = line.trim();

        if trimmed == "#EXT-X-ENDLIST" {
            footer_lines.push(line.to_string());
            continue;
        }

        if trimmed == "#EXT-X-DISCONTINUITY" {
            if let Some(prev) = current.take() {
                blocks.push(prev);
            }
            let mut b = Block::default();
            b.started_with_discontinuity = true;
            b.lines.push(line.to_string());
            current = Some(b);
            continue;
        }

        if current.is_none() {
            if trimmed.starts_with("#EXTINF:") || trimmed.starts_with("#EXT-X-KEY:") {
                let mut b = Block::default();
                b.lines.push(line.to_string());
                if let Some(dur) = parse_extinf_duration(trimmed) {
                    pending_extinf_dur = dur;
                    b.duration_secs += dur;
                }
                if trimmed.starts_with("#EXT-X-KEY:") || trimmed.starts_with("#EXT-X-MAP:") {
                    b.has_key_or_map = true;
                }
                current = Some(b);
            } else {
                header_lines.push(line.to_string());
            }
            continue;
        }

        let b = current.as_mut().unwrap();
        b.lines.push(line.to_string());
        if trimmed.starts_with("#EXTINF:") {
            if let Some(dur) = parse_extinf_duration(trimmed) {
                pending_extinf_dur = dur;
                b.duration_secs += dur;
            }
        } else if trimmed.starts_with("#EXT-X-KEY:") || trimmed.starts_with("#EXT-X-MAP:") {
            b.has_key_or_map = true;
        } else if !trimmed.is_empty() && !trimmed.starts_with('#') {
            b.segment_count += 1;
            let resolved = resolve_uri(base_url, trimmed);
            if let (Some(bh), Ok(seg_url)) = (&base_host, Url::parse(&resolved)) {
                if let Some(sh) = seg_url.host_str() {
                    if !same_root_domain(bh, sh) {
                        b.has_foreign_host = true;
                    }
                }
            }
            let lower = resolved.to_ascii_lowercase();
            if lower.contains("/ad")
                || lower.contains("advert")
                || lower.contains("guanggao")
                || lower.contains("promo")
            {
                b.has_ad_keyword = true;
            }
            let _ = pending_extinf_dur;
        }
    }
    if let Some(last) = current.take() {
        blocks.push(last);
    }

    if blocks.len() <= 1 {
        return AdFilterResult {
            content: playlist.to_string(),
            removed_segments: 0,
            removed_seconds: 0.0,
        };
    }

    let total_segments: usize = blocks.iter().map(|b| b.segment_count).sum();
    let max_segments = blocks.iter().map(|b| b.segment_count).max().unwrap_or(0);
    let is_chunked_stream = blocks.len() > 10 && max_segments < 20;
    let mut kept: Vec<String> = header_lines;
    let mut removed_segments = 0usize;
    let mut removed_seconds = 0.0f64;
    let mut kept_segments = 0usize;

    for (idx, block) in blocks.iter().enumerate() {
        let explicit_ad = block.has_foreign_host || block.has_ad_keyword;
        // Heuristic: short discontinuity burst (much smaller than main feature block and <= 15 segments).
        // Never strip same-host blocks inside chunked-discontinuity streams (e.g. 50+ encoder chunks).
        let heuristic_ad = !is_chunked_stream
            && blocks.len() <= 10
            && max_segments >= 12
            && block.segment_count * 4 <= max_segments
            && ((!block.has_key_or_map && block.segment_count <= 8) || idx + 1 < blocks.len());

        let is_short_splice = block.started_with_discontinuity
            && block.segment_count > 0
            && block.segment_count < max_segments
            && block.segment_count <= 15
            && block.duration_secs <= 48.0
            && (explicit_ad || heuristic_ad);

        if is_short_splice {
            removed_segments += block.segment_count;
            removed_seconds += block.duration_secs;
            // Preserve any #EXT-X-KEY line if present inside the skipped block
            for l in &block.lines {
                if l.trim_start().starts_with("#EXT-X-KEY:") {
                    kept.push(l.clone());
                }
            }
        } else {
            kept_segments += block.segment_count;
            // Omit standalone #EXT-X-DISCONTINUITY right before resumed feature block if we removed ads
            for l in &block.lines {
                if l.trim() == "#EXT-X-DISCONTINUITY" && removed_segments > 0 {
                    continue;
                }
                kept.push(l.clone());
            }
        }
    }

    // Circuit breaker: never discard over one-third of a playlist or leave zero playable segments.
    if removed_segments == 0 || kept_segments == 0 || removed_segments * 3 > total_segments {
        return AdFilterResult {
            content: playlist.to_string(),
            removed_segments: 0,
            removed_seconds: 0.0,
        };
    }

    kept.extend(footer_lines);
    AdFilterResult {
        content: kept.join("\n"),
        removed_segments,
        removed_seconds,
    }
}

/// Rewrites M3U8 segment/key/variant URIs to route through the local CORS proxy.
pub fn rewrite_m3u8_urls(
    playlist: &str,
    base_url: &str,
    proxy_origin: &str,
    extra_qs: &str,
) -> String {
    let mut out = Vec::new();
    for raw in playlist.lines() {
        let line = raw.trim_end_matches('\r');
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push(String::new());
            continue;
        }
        if trimmed.starts_with('#') {
            if let Some(rewritten) = rewrite_tag_uri(line, base_url, proxy_origin, extra_qs) {
                out.push(rewritten);
            } else {
                out.push(line.to_string());
            }
        } else {
            let abs = resolve_uri(base_url, trimmed);
            out.push(make_proxy_url(proxy_origin, &abs, extra_qs));
        }
    }
    out.join("\n")
}

fn rewrite_tag_uri(
    line: &str,
    base_url: &str,
    proxy_origin: &str,
    extra_qs: &str,
) -> Option<String> {
    if !(line.starts_with("#EXT-X-KEY:")
        || line.starts_with("#EXT-X-MAP:")
        || line.starts_with("#EXT-X-MEDIA:")
        || line.starts_with("#EXT-X-I-FRAME-STREAM-INF:"))
    {
        return None;
    }
    let marker = "URI=\"";
    let start = line.find(marker)? + marker.len();
    let rest = &line[start..];
    let end_rel = rest.find('"')?;
    let raw_uri = &rest[..end_rel];
    let abs = resolve_uri(base_url, raw_uri);
    let proxied = make_proxy_url(proxy_origin, &abs, extra_qs);
    Some(format!("{}{}{}", &line[..start], proxied, &rest[end_rel..]))
}

fn make_proxy_url(proxy_origin: &str, target: &str, extra_qs: &str) -> String {
    if extra_qs.is_empty() {
        format!("{}/stream?url={}", proxy_origin, encode_component(target))
    } else {
        format!(
            "{}/stream?url={}&{}",
            proxy_origin,
            encode_component(target),
            extra_qs
        )
    }
}

fn parse_extinf_duration(line: &str) -> Option<f64> {
    let rest = line.strip_prefix("#EXTINF:")?;
    let num = rest.split(',').next()?.trim();
    num.parse::<f64>().ok()
}

fn same_root_domain(a: &str, b: &str) -> bool {
    if a.eq_ignore_ascii_case(b) {
        return true;
    }
    let pa: Vec<&str> = a.split('.').collect();
    let pb: Vec<&str> = b.split('.').collect();
    if pa.len() >= 2 && pb.len() >= 2 {
        return pa[pa.len() - 2].eq_ignore_ascii_case(pb[pb.len() - 2])
            && pa[pa.len() - 1].eq_ignore_ascii_case(pb[pb.len() - 1]);
    }
    false
}

/// Parses an IPTV `#EXTM3U` playlist into structured channel records.
pub fn parse_iptv_m3u(content: &str) -> Vec<IptvParsedChannel> {
    let mut channels = Vec::new();
    let mut pending_extinf: Option<String> = None;

    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXTINF:") {
            pending_extinf = Some(line.to_string());
        } else if !line.starts_with('#') {
            if let Some(meta) = pending_extinf.take() {
                let name = meta
                    .rsplit(',')
                    .next()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "未命名频道".to_string());
                let tvg_id = extract_attr(&meta, "tvg-id");
                let tvg_name = extract_attr(&meta, "tvg-name");
                let logo = extract_attr(&meta, "tvg-logo");
                let group = extract_attr(&meta, "group-title");
                channels.push(IptvParsedChannel {
                    name,
                    url: line.to_string(),
                    tvg_id,
                    tvg_name,
                    logo,
                    group: if group.is_empty() {
                        "默认分组".to_string()
                    } else {
                        group
                    },
                });
            }
        }
    }
    channels
}

fn extract_attr(meta: &str, key: &str) -> String {
    let pattern = format!("{}=\"", key);
    if let Some(pos) = meta.find(&pattern) {
        let rest = &meta[pos + pattern.len()..];
        if let Some(end) = rest.find('"') {
            return rest[..end].trim().to_string();
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_short_discontinuity_ad_block_and_rewrites_urls() {
        let sample = "\
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:5.0,
seg1.ts
#EXTINF:5.0,
seg2.ts
#EXT-X-DISCONTINUITY
#EXTINF:3.0,
https://ads.example.net/promo_1.ts
#EXTINF:3.0,
https://ads.example.net/promo_2.ts
#EXT-X-DISCONTINUITY
#EXTINF:5.0,
seg3.ts
#EXTINF:5.0,
seg4.ts
#EXTINF:5.0,
seg5.ts
#EXT-X-ENDLIST";

        let res = filter_ad_segments(sample, "https://cdn.movie.com/v1/index.m3u8");
        assert_eq!(res.removed_segments, 2);
        assert!((res.removed_seconds - 6.0).abs() < 0.01);
        assert!(!res.content.contains("ads.example.net"));
        assert!(res.content.contains("seg1.ts"));
        assert!(res.content.contains("seg5.ts"));

        let rewritten = rewrite_m3u8_urls(
            &res.content,
            "https://cdn.movie.com/v1/index.m3u8",
            "http://127.0.0.1:41234",
            "strip_ads=1",
        );
        assert!(rewritten.contains("http://127.0.0.1:41234/stream?url=https%3A%2F%2Fcdn.movie.com%2Fv1%2Fseg1.ts&strip_ads=1"));
    }

    #[test]
    fn preserves_chunked_discontinuity_stream_without_ad_signals() {
        let mut lines = vec![
            "#EXTM3U".to_string(),
            "#EXT-X-PLAYLIST-TYPE:VOD".to_string(),
            "#EXT-X-VERSION:3".to_string(),
            "#EXT-X-TARGETDURATION:8".to_string(),
        ];
        for chunk in 0..20 {
            lines.push("#EXT-X-DISCONTINUITY".to_string());
            let segs = if chunk == 10 { 7 } else { 5 };
            for i in 0..segs {
                lines.push("#EXTINF:4.0,".to_string());
                lines.push(format!("chunk_{chunk}_{i}.ts"));
            }
        }
        lines.push("#EXT-X-ENDLIST".to_string());
        let playlist = lines.join("\n");

        let res = filter_ad_segments(&playlist, "https://svip.ryiplay20.com/v/2000k/hls/index.m3u8");
        assert_eq!(res.removed_segments, 0);
        assert!(res.content.contains("chunk_0_0.ts"));
        assert!(res.content.contains("chunk_19_4.ts"));
    }

    #[test]
    fn parses_iptv_m3u_entries() {
        let m3u = "\
#EXTM3U
#EXTINF:-1 tvg-id=\"CCTV1\" tvg-name=\"CCTV-1\" tvg-logo=\"https://img.test/1.png\" group-title=\"央视\",CCTV-1 综合
https://live.test/cctv1/index.m3u8
#EXTINF:-1 group-title=\"卫视\",湖南卫视
https://live.test/hunan/index.m3u8";

        let list = parse_iptv_m3u(m3u);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "CCTV-1 综合");
        assert_eq!(list[0].group, "央视");
        assert_eq!(list[0].tvg_id, "CCTV1");
        assert_eq!(list[1].group, "卫视");
    }
}
