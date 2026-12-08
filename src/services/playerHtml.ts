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
    font-family: "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif;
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
  #hud { display: none; position: absolute; bottom: 24px; left: 24px; right: 24px;
    align-items: center; gap: 16px; padding: 16px 20px; border-radius: 20px;
    background: rgba(24,26,30,.78); backdrop-filter: blur(24px);
    border: 1px solid rgba(255,255,255,.24); transition: opacity .2s; }
  body.fullscreen #hud { display: flex; }
  body.fullscreen.hide-hud #hud { opacity: 0; pointer-events: none; }
  body.fullscreen.hide-hud { cursor: none; }
  #hud button { border: 1px solid rgba(255,255,255,.25); border-radius: 12px;
    padding: 10px 16px; background: rgba(255,255,255,.1); color: #fff; font: inherit; cursor: pointer; }
  #hud button:focus-visible, #hud input:focus-visible { outline: 2px solid white; outline-offset: 3px; }
  #seek { flex: 1; min-width: 60px; accent-color: white; }
  #clock { font-variant-numeric: tabular-nums; white-space: nowrap; }
  #audio { width: 90px; accent-color: white; }
</style>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js"></script>
</head>
<body>
<div id="stage">
  <video id="v" playsinline preload="auto" crossorigin="anonymous"></video>
  <div id="idle"><span>准备就绪</span></div>
  <div id="hud" aria-label="全屏播放控制">
    <button id="toggle" aria-label="播放或暂停">播放</button>
    <input id="seek" type="range" min="0" max="100" value="0" step="0.1" aria-label="播放进度" />
    <span id="clock">00:00 / 00:00</span>
    <input id="audio" type="range" min="0" max="1" step="0.05" value="0.9" aria-label="音量" />
    <button id="exit">退出全屏</button>
  </div>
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
  var hideTimer;
  var live = false;
  var hud = document.getElementById("hud");
  var seek = document.getElementById("seek");
  var toggle = document.getElementById("toggle");
  var clock = document.getElementById("clock");
  function time(s) {
    s = Math.max(0, Math.floor(s || 0));
    return (Math.floor(s / 60)).toString().padStart(2, "0") + ":" + (s % 60).toString().padStart(2, "0");
  }
  function syncHud() {
    toggle.textContent = video.paused ? "播放" : "暂停";
    seek.hidden = live || !Number.isFinite(video.duration);
    seek.max = Number.isFinite(video.duration) ? video.duration : 100;
    seek.value = video.currentTime || 0;
    clock.textContent = live ? "直播" : time(video.currentTime) + " / " + time(video.duration);
    document.getElementById("audio").value = video.muted ? 0 : video.volume;
  }
  function showHud() {
    document.body.classList.remove("hide-hud");
    clearTimeout(hideTimer);
    if (!video.paused && !hud.matches(":hover") && !hud.contains(document.activeElement)) {
      hideTimer = setTimeout(function() { document.body.classList.add("hide-hud"); }, 3000);
    }
  }
  document.addEventListener("mousemove", showHud);
  document.addEventListener("focusin", showHud);
  document.addEventListener("focusout", showHud);
  document.addEventListener("keydown", function(e) {
    if (e.key === "F11" && !e.repeat) { e.preventDefault(); emit({ type: "fullscreen" }); }
    if (e.key === "Escape") { e.preventDefault(); emit({ type: "exitFullscreen" }); }
    if (e.code === "Space" && e.target === document.body) { e.preventDefault(); window.__libretv.toggle(); }
    showHud();
  });
  video.addEventListener("dblclick", function() { emit({ type: "fullscreen" }); });
  toggle.onclick = function() { window.__libretv.toggle(); };
  seek.oninput = function() { video.currentTime = Number(seek.value); };
  document.getElementById("audio").oninput = function(e) { video.muted = false; video.volume = Number(e.target.value); };
  document.getElementById("exit").onclick = function() { emit({ type: "exitFullscreen" }); };
  video.addEventListener("timeupdate", syncHud);
  video.addEventListener("volumechange", syncHud);
  video.addEventListener("volumechange", function() { emit({ type: "audio", muted: video.muted, volume: video.volume }); });
  video.addEventListener("play", function() { syncHud(); showHud(); });
  video.addEventListener("pause", function() { syncHud(); showHud(); });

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
    setFullscreen: function(enabled) {
      document.body.classList.toggle("fullscreen", enabled);
      syncHud(); showHud();
    },
    load: function(url, startSec, isLive) {
      if (!url) return;
      live = Boolean(isLive);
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
