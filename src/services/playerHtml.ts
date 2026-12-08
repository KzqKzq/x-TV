/**
 * Generates a chromeless WebView2 HTML5 cinema viewport page powered by hls.js + native video + Web Audio GainNode (100%–300%).
 * All transport controls live natively in NSH TSX outside the WebView2 viewport and communicate via `window.__libretv`.
 */
export function buildCinemaPlayerHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #030304;
    color: #f5f5f7;
    font-family: -apple-system, "Segoe UI", sans-serif;
  }
  #stage {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #030304;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #030304;
    outline: none;
  }
  #idle {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: #8e8e93;
    font-size: 13px;
    pointer-events: none;
  }
  #idle.hidden { display: none; }
</style>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js"></script>
</head>
<body>
<div id="stage">
  <video id="v" playsinline preload="auto" crossorigin="anonymous"></video>
  <div id="idle"><span>准备就绪</span></div>
</div>
<script>
(function() {
  var video = document.getElementById("v");
  var idle = document.getElementById("idle");
  var hls = null;
  var audioCtx = null;
  var gainNode = null;
  var boostPct = 100;
  var lastEmit = 0;

  function emit(payload) {
    try {
      var msg = JSON.stringify(payload);
      if (window.nsh && window.nsh.postMessage) {
        window.nsh.postMessage(msg);
      } else if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage(msg);
      } else if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, "*");
      }
    } catch (e) {}
  }

  function ensureAudioBoost() {
    try {
      if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Ctx();
        var src = audioCtx.createMediaElementSource(video);
        gainNode = audioCtx.createGain();
        src.connect(gainNode);
        gainNode.connect(audioCtx.destination);
      }
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume();
      }
      if (gainNode) {
        gainNode.gain.value = Math.max(0.2, Math.min(3.0, boostPct / 100));
      }
    } catch (e) {}
  }

  video.addEventListener("loadedmetadata", function() {
    idle.classList.add("hidden");
    emit({
      type: "loaded",
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      width: video.videoWidth || 0,
      height: video.videoHeight || 0
    });
  });

  video.addEventListener("timeupdate", function() {
    var now = Date.now();
    if (now - lastEmit < 400) return;
    lastEmit = now;
    emit({
      type: "timeupdate",
      currentTime: video.currentTime || 0,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      paused: video.paused
    });
  });

  video.addEventListener("play", function() {
    idle.classList.add("hidden");
    emit({ type: "state", paused: false });
  });

  video.addEventListener("pause", function() {
    emit({ type: "state", paused: true });
  });

  video.addEventListener("ended", function() {
    emit({ type: "ended" });
  });

  video.addEventListener("error", function() {
    emit({ type: "error", message: "视频流加载失败或格式不受支持" });
  });

  window.__libretv = {
    load: function(url, startSec, isLive) {
      if (!url) return;
      idle.classList.add("hidden");
      if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }

      var wantsHls = url.indexOf(".m3u8") !== -1 || url.indexOf("/stream?") !== -1;
      if (wantsHls && window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: Boolean(isLive),
          backBufferLength: 60
        });
        hls.on(window.Hls.Events.ERROR, function(_, data) {
          if (data && data.fatal) {
            emit({ type: "error", message: "HLS 解析异常: " + (data.details || "network") });
          }
        });
        hls.on(window.Hls.Events.LEVEL_SWITCHED, function(_, data) {
          var lvl = hls.levels && hls.levels[data.level];
          if (lvl) {
            emit({ type: "resolution", width: lvl.width, height: lvl.height });
          }
        });
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, function() {
          if (startSec && startSec > 2 && !isLive) {
            video.currentTime = startSec;
          }
          video.play().catch(function() {});
        });
      } else {
        video.src = url;
        video.onloadedmetadata = function() {
          if (startSec && startSec > 2 && !isLive) {
            video.currentTime = startSec;
          }
          video.play().catch(function() {});
        };
      }
    },
    play: function() { video.play().catch(function() {}); },
    pause: function() { video.pause(); },
    toggle: function() { if (video.paused) video.play().catch(function() {}); else video.pause(); },
    seek: function(sec) { if (Number.isFinite(sec)) video.currentTime = Math.max(0, sec); },
    setRate: function(rate) { video.playbackRate = rate || 1.0; },
    setVolume: function(vol) { video.volume = Math.max(0, Math.min(1, vol)); },
    setBoost: function(pct) {
      boostPct = pct || 100;
      if (boostPct > 100 || audioCtx) ensureAudioBoost();
    },
    setMuted: function(muted) { video.muted = Boolean(muted); },
    pip: function() {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(function() {});
      } else if (video.requestPictureInPicture) {
        video.requestPictureInPicture().catch(function() {});
      }
    }
  };
})();
</script>
</body>
</html>`;
}
