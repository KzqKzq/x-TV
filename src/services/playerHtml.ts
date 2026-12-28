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
<link rel="icon" href="data:," />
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
    overflow: hidden;
  }
  /* On portrait phones, fullscreen rotates the cinema stage 90deg into true edge-to-edge landscape. */
  body.fullscreen.mobile-landscape #stage {
    position: fixed;
    top: 50%;
    left: 50%;
    width: 100vh;
    height: 100vw;
    transform: translate(-50%, -50%) rotate(90deg);
    transform-origin: center center;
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
  #idle::before { content: ""; width: 32px; height: 32px; border-radius: 50%;
    border: 2px solid rgba(255,255,255,.12); border-top-color: #f5f5f7;
    animation: loading-spin .85s linear infinite; }
  #idle.is-error::before { display: none; }
  #idle.is-error { color: #d1d1d6; padding: 24px; text-align: center; }
  #unmute-pill {
    display: none;
    position: absolute;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%);
    z-index: 20;
    border: 1px solid rgba(255,255,255,.28);
    border-radius: 999px;
    padding: 8px 16px;
    color: #fff;
    font: 600 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    white-space: nowrap;
    background: rgba(16,18,22,.72);
    box-shadow: 0 6px 20px rgba(0,0,0,.38);
    cursor: pointer;
  }
  #unmute-pill.visible { display: inline-flex; align-items: center; gap: 6px; }
  body.fullscreen #unmute-pill { bottom: 82px; transition: bottom .22s ease; }
  body.fullscreen.hide-hud #unmute-pill { bottom: 22px; }
  @keyframes loading-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { #idle::before { animation: none; } }
  #hud { display: none; position: absolute; bottom: 24px; left: 24px; right: 24px;
    box-sizing: border-box; max-width: calc(100% - 32px);
    align-items: center; gap: 14px; padding: 12px 18px; border-radius: 999px;
    background: linear-gradient(135deg,rgba(255,255,255,.1),transparent 60%),rgba(16,18,22,.62);
    backdrop-filter: blur(8px) saturate(150%); box-shadow: inset 0 1px 0 rgba(255,255,255,.14),0 12px 36px rgba(0,0,0,.32);
    border: 1px solid rgba(255,255,255,.22); border-top-color: rgba(255,255,255,.38);
    transform: translateY(0) scale(1);
    transition: opacity .22s ease, transform .28s cubic-bezier(.22, 1, .36, 1); }
  @supports (backdrop-filter: url(#hud-lens)) {
    @media (prefers-reduced-motion: no-preference) {
      #hud { backdrop-filter: url(#hud-lens) saturate(135%) blur(1px); }
    }
  }
  body.fullscreen #hud { display: flex; }
  body.fullscreen.hide-hud #hud { opacity: 0; transform: translateY(10px) scale(.985); pointer-events: none; }
  body.fullscreen.hide-hud { cursor: none; }
  #hud button { border: 1px solid rgba(255,255,255,.22); border-radius: 999px;
    padding: 8px 14px; color: #fff; font: 500 13px/1.2 inherit; cursor: pointer;
    white-space: nowrap; flex-shrink: 0;
    background: linear-gradient(155deg,rgba(255,255,255,.2),transparent 55%,rgba(255,255,255,.08)),rgba(0,0,0,.28);
    box-shadow: inset 0 1px rgba(255,255,255,.35),0 2px 6px rgba(0,0,0,.24); }
  #hud button:hover { background-color: rgba(255,255,255,.12); }
  #hud button:active { box-shadow: inset 0 2px 5px rgba(0,0,0,.32); transform: scale(.96); }
  #hud input[type=range] { appearance: none; height: 24px; background: transparent; cursor: pointer; }
  #hud input::-webkit-slider-runnable-track { height: 5px; border-radius: 99px;
    background: linear-gradient(to right,#fff var(--fill),rgba(255,255,255,.22) var(--fill));
    box-shadow: inset 0 1px 2px rgba(0,0,0,.2),0 1px rgba(255,255,255,.24); }
  #hud input::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px;
    margin-top: -4.5px; border-radius: 50%; border: 1px solid white;
    background: linear-gradient(145deg,#fff,rgba(255,255,255,.78));
    box-shadow: inset 0 1px white,0 2px 6px rgba(0,0,0,.4); }
  #hud input:active::-webkit-slider-thumb { transform: scale(1.2); }
  @media (prefers-reduced-motion: no-preference) {
    #hud button { transition: transform .12s ease-out, background-color .15s, box-shadow .15s; }
    #hud input::-webkit-slider-thumb { transition: transform .18s cubic-bezier(.22, 1, .36, 1); }
  }
  @media (prefers-reduced-motion: reduce) {
    #hud { transition: opacity .15s ease; }
    body.fullscreen.hide-hud #hud { transform: none; }
    #hud button:active, #hud input:active::-webkit-slider-thumb { transform: none; }
  }
  #hud button:focus-visible, #hud input:focus-visible { outline: 2px solid white; outline-offset: 3px; }
  #seek { flex: 1; min-width: 48px; accent-color: white; }
  #clock { font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; flex-shrink: 0; color: rgba(255,255,255,.88); }
  #audio { width: 84px; flex-shrink: 0; accent-color: white; }
  body.mobile-landscape #hud {
    left: 44px;
    right: 36px;
    bottom: 18px;
    max-width: none;
    padding: 10px 14px;
    gap: 10px;
  }
  body.mobile-landscape #audio { display: none; }
  @media (max-width: 760px), (pointer: coarse) {
    #hud {
      left: 16px;
      right: 16px;
      bottom: 16px;
      padding: 10px 14px;
      gap: 10px;
    }
    #hud button { padding: 7px 12px; font-size: 12px; }
    #audio { display: none; }
  }
</style>
</head>
<body>
<!-- Neutral green leaves the middle still while the bevel displaces video vertically. -->
<svg width="0" height="0" aria-hidden="true" style="position:absolute"><filter id="hud-lens" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
  <feImage preserveAspectRatio="none" href="data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'100'%20height%3D'100'%3E%3ClinearGradient%20id%3D'g'%20x2%3D'0'%20y2%3D'1'%3E%3Cstop%20stop-color%3D'%2380ff80'%2F%3E%3Cstop%20offset%3D'.14'%20stop-color%3D'%23808080'%2F%3E%3Cstop%20offset%3D'.86'%20stop-color%3D'%23808080'%2F%3E%3Cstop%20offset%3D'1'%20stop-color%3D'%23800080'%2F%3E%3C%2FlinearGradient%3E%3Crect%20width%3D'100'%20height%3D'100'%20fill%3D'url(%23g)'%2F%3E%3C%2Fsvg%3E" result="bevel"/>
  <feDisplacementMap in="SourceGraphic" in2="bevel" scale="22" xChannelSelector="R" yChannelSelector="G"/>
</filter></svg>
<div id="stage">
  <video id="v" playsinline webkit-playsinline="true" x-webkit-airplay="allow" preload="auto" crossorigin="anonymous"></video>
  <div id="idle" role="status" aria-live="polite"><span id="idle-label">正在连接片源…</span></div>
  <button id="unmute-pill" type="button" aria-label="点击开启声音">🔇 点按开启声音</button>
  <div id="hud" aria-label="全屏播放控制">
    <button id="toggle" aria-label="播放或暂停">播放</button>
    <input id="seek" type="range" min="0" max="100" value="0" step="0.1" aria-label="播放进度" />
    <span id="clock">00:00 / 00:00</span>
    <input id="audio" type="range" min="0" max="1" step="0.05" value="0.9" aria-label="音量" />
    <button id="exit">退出全屏</button>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js"></script>
<script>
(function() {
  var video = document.getElementById("v");
  var idle = document.getElementById("idle");
  var idleLabel = document.getElementById("idle-label");
  var unmutePill = document.getElementById("unmute-pill");
  var autoMutedFallback = false;
  var userGesturedInWebView = false;
  function markWebViewGesture() { userGesturedInWebView = true; }
  document.addEventListener("pointerdown", markWebViewGesture, true);
  document.addEventListener("touchstart", markWebViewGesture, true);
  document.addEventListener("click", markWebViewGesture, true);
  function updateUnmutePill() {
    if (!unmutePill) return;
    if (autoMutedFallback && video.muted && !video.paused) {
      unmutePill.classList.add("visible");
    } else {
      unmutePill.classList.remove("visible");
    }
  }
  function unmuteFromGesture() {
    autoMutedFallback = false;
    desiredMuted = false;
    if (desiredVolume <= 0.01) desiredVolume = 0.9;
    video.volume = desiredVolume;
    video.muted = false;
    if (video.paused) {
      video.play().catch(function() {});
    }
    updateUnmutePill();
    syncHud();
    emit({ type: "audio", muted: false, volume: video.volume });
  }
  function tryAutoplay() {
    applyMediaPrefs();
    var p = video.play();
    if (p && typeof p.catch === "function") {
      p.catch(function() {
        // Mobile WebViews block unmuted autoplay without a user gesture; start muted so video renders immediately.
        if (!video.muted) {
          autoMutedFallback = true;
          video.muted = true;
          video.play().then(function() {
            updateUnmutePill();
            emit({ type: "audio", muted: true, volume: video.volume });
          }).catch(function() {});
        }
      });
    }
  }
  if (unmutePill) {
    unmutePill.addEventListener("click", function(e) {
      e.stopPropagation();
      unmuteFromGesture();
    });
  }
  video.addEventListener("click", function() {
    if (autoMutedFallback && video.muted) {
      unmuteFromGesture();
      return;
    }
    if (document.body.classList.contains("fullscreen")) {
      if (document.body.classList.contains("hide-hud")) {
        showHud();
      } else {
        clearTimeout(hideTimer);
        document.body.classList.add("hide-hud");
      }
      return;
    }
    if (video.paused) {
      applyMediaPrefs();
      video.play().catch(function() {});
    }
  });
  function showLoading(message) {
    idle.classList.remove("hidden");
    idle.classList.remove("is-error");
    idleLabel.textContent = message;
  }
  function showError(message) {
    idle.classList.remove("hidden");
    idle.classList.add("is-error");
    idleLabel.textContent = message;
  }
  function hideLoading() { idle.classList.add("hidden"); }
  video.addEventListener("loadstart", function() { showLoading("正在连接片源…"); });
  video.addEventListener("waiting", function() { if (!video.paused) showLoading("正在缓冲画面…"); });
  video.addEventListener("stalled", function() { if (!video.paused) showLoading("网络较慢，正在缓冲…"); });
  video.addEventListener("seeking", function() { showLoading("正在定位画面…"); });
  video.addEventListener("playing", hideLoading);
  video.addEventListener("canplay", hideLoading);
  video.addEventListener("seeked", function() { if (video.readyState >= 3) hideLoading(); });
  var hls = null;
  var audioCtx = null;
  var gainNode = null;
  var boostPct = 100;
  var desiredRate = 1.0;
  var desiredVolume = 0.9;
  var desiredMuted = false;
  var lastEmit = 0;
  var hideTimer;
  var live = false;
  var hud = document.getElementById("hud");
  var seek = document.getElementById("seek");
  var toggle = document.getElementById("toggle");
  var clock = document.getElementById("clock");
  var audioSlider = document.getElementById("audio");
  var exitBtn = document.getElementById("exit");
  function time(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var mm = m.toString().padStart(2, "0");
    var ss = sec.toString().padStart(2, "0");
    return h > 0 ? h.toString().padStart(2, "0") + ":" + mm + ":" + ss : mm + ":" + ss;
  }
  function applyMediaPrefs() {
    video.playbackRate = desiredRate || 1.0;
    video.volume = Math.max(0, Math.min(1, desiredVolume));
    video.muted = Boolean(desiredMuted);
  }
  function isHudHovered() {
    try { return Boolean(hud.matches && hud.matches(":hover")); } catch (e) { return false; }
  }
  function hasHudKeyboardFocus() {
    try { return Boolean(hud.querySelector && hud.querySelector(":focus-visible")); } catch (e) { return false; }
  }
  function syncHud() {
    toggle.textContent = video.paused ? "播放" : "暂停";
    seek.hidden = live || !Number.isFinite(video.duration);
    seek.max = Number.isFinite(video.duration) ? video.duration : 100;
    seek.value = video.currentTime || 0;
    clock.textContent = live ? "直播" : time(video.currentTime) + " / " + time(video.duration);
    audioSlider.value = video.muted ? 0 : video.volume;
    seek.style.setProperty("--fill", (seek.max > 0 ? 100 * seek.value / seek.max : 0) + "%");
    audioSlider.style.setProperty("--fill", 100 * audioSlider.value + "%");
  }
  function showHud() {
    document.body.classList.remove("hide-hud");
    clearTimeout(hideTimer);
    if (!document.body.classList.contains("fullscreen")) return;
    if (!video.paused && !isHudHovered() && !hasHudKeyboardFocus()) {
      hideTimer = setTimeout(function() {
        if (!video.paused && !isHudHovered() && !hasHudKeyboardFocus()) {
          document.body.classList.add("hide-hud");
        }
      }, 3000);
    }
  }
  function blurControl(el) {
    try { if (el && typeof el.blur === "function") el.blur(); } catch (e) {}
  }
  document.addEventListener("mousemove", showHud);
  document.addEventListener("pointermove", showHud);
  document.addEventListener("focusin", showHud);
  document.addEventListener("focusout", showHud);
  hud.addEventListener("mouseenter", function() {
    document.body.classList.remove("hide-hud");
    clearTimeout(hideTimer);
  });
  hud.addEventListener("mouseleave", showHud);
  function handleKeydown(e) {
    var target = e.target;
    var tag = target && target.tagName ? String(target.tagName).toUpperCase() : "";
    if (e.key === "F11" && !e.repeat) {
      e.preventDefault();
      emit({ type: "fullscreen" });
    } else if (e.key === "Escape") {
      e.preventDefault();
      emit({ type: "exitFullscreen" });
    } else if (e.code === "Space" && tag !== "BUTTON" && tag !== "INPUT" && tag !== "TEXTAREA") {
      e.preventDefault();
      window.__libretv.toggle();
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && tag !== "INPUT" && !live) {
      e.preventDefault();
      var delta = e.key === "ArrowRight" ? 10 : -10;
      var maxDur = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.max(0, Math.min(maxDur, (video.currentTime || 0) + delta));
      syncHud();
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && tag !== "INPUT") {
      e.preventDefault();
      var nextVol = Math.max(0, Math.min(1, Number((video.volume + (e.key === "ArrowUp" ? 0.1 : -0.1)).toFixed(2))));
      desiredVolume = nextVol;
      desiredMuted = nextVol === 0;
      video.muted = desiredMuted;
      video.volume = nextVol;
      syncHud();
    } else if ((e.key === "m" || e.key === "M") && tag !== "INPUT") {
      e.preventDefault();
      desiredMuted = !video.muted;
      video.muted = desiredMuted;
      syncHud();
    }
    showHud();
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("keydown", handleKeydown, true);
  } else {
    document.addEventListener("keydown", handleKeydown, true);
  }
  video.addEventListener("dblclick", function() { emit({ type: "fullscreen" }); });
  toggle.onclick = function() { window.__libretv.toggle(); blurControl(toggle); showHud(); };
  seek.oninput = function() { video.currentTime = Number(seek.value); showHud(); };
  seek.onchange = function() { blurControl(seek); showHud(); };
  function scrubRotatedSeek(e) {
    if (!document.body.classList.contains("mobile-landscape") || !Number.isFinite(video.duration)) return;
    var touch = e.touches && e.touches[0] ? e.touches[0] : e;
    if (typeof touch.clientY !== "number") return;
    var rect = seek.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    e.preventDefault();
    var ratio = Math.max(0, Math.min(1, (touch.clientY - rect.top) / rect.height));
    video.currentTime = ratio * video.duration;
    syncHud();
    showHud();
  }
  seek.addEventListener("touchstart", scrubRotatedSeek, { passive: false });
  seek.addEventListener("touchmove", scrubRotatedSeek, { passive: false });
  audioSlider.oninput = function(e) {
    var val = Math.max(0, Math.min(1, Number(e.target.value)));
    desiredVolume = val;
    desiredMuted = val === 0;
    video.muted = desiredMuted;
    video.volume = val;
    showHud();
  };
  audioSlider.onchange = function() { blurControl(audioSlider); showHud(); };
  exitBtn.onclick = function() { blurControl(exitBtn); emit({ type: "exitFullscreen" }); };
  video.addEventListener("timeupdate", syncHud);
  video.addEventListener("volumechange", syncHud);
  video.addEventListener("volumechange", function() {
    desiredMuted = Boolean(video.muted);
    desiredVolume = video.volume;
    emit({ type: "audio", muted: video.muted, volume: video.volume });
  });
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
    showLoading("正在缓冲画面…");
    applyMediaPrefs();
    syncHud();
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
    updateUnmutePill();
    emit({ type: "state", paused: false });
  });

  video.addEventListener("pause", function() {
    updateUnmutePill();
    if (!idle.classList.contains("is-error")) hideLoading();
    emit({ type: "state", paused: true });
  });

  video.addEventListener("ended", function() {
    emit({ type: "ended" });
  });

  var loadSeq = 0;

  video.addEventListener("error", function() {
    if (!video.src && !hls) return;
    showError("视频加载失败，正在尝试切换线路…");
    emit({ type: "error", message: "视频流加载失败或格式不受支持" });
  });

  function syncLandscapeClass() {
    var isFs = document.body.classList.contains("fullscreen");
    var isPortrait =
      typeof window.innerWidth === "number" &&
      typeof window.innerHeight === "number" &&
      window.innerHeight > window.innerWidth &&
      window.innerWidth < 768;
    document.body.classList.toggle("mobile-landscape", Boolean(isFs && isPortrait));
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("resize", syncLandscapeClass);
  }

  window.__libretv = {
    setFullscreen: function(enabled) {
      document.body.classList.toggle("fullscreen", Boolean(enabled));
      syncLandscapeClass();
      if (!enabled) {
        clearTimeout(hideTimer);
        document.body.classList.remove("hide-hud");
      }
      syncHud();
      showHud();
    },
    load: function(url, startSec, isLive) {
      if (!url) return;
      var seq = ++loadSeq;
      live = Boolean(isLive);
      showLoading(isLive ? "正在连接直播信号…" : "正在连接片源…");
      if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }

      var wantsHls = url.indexOf(".m3u8") !== -1 || url.indexOf("/stream?") !== -1;
      if (wantsHls && window.Hls && window.Hls.isSupported()) {
        var instance = new window.Hls({
          enableWorker: true,
          lowLatencyMode: Boolean(isLive),
          backBufferLength: 60,
          manifestLoadingMaxRetry: 1,
          manifestLoadingRetryDelay: 350,
          manifestLoadingTimeOut: 8000
        });
        hls = instance;
        instance.on(window.Hls.Events.ERROR, function(_, data) {
          if (seq !== loadSeq) return;
          if (data && data.fatal) {
            showError("当前线路不可用，请稍候或切换线路");
            emit({ type: "error", message: "HLS 解析异常: " + (data.details || "network") });
          }
        });
        instance.on(window.Hls.Events.LEVEL_SWITCHED, function(_, data) {
          if (seq !== loadSeq) return;
          var lvl = instance.levels && instance.levels[data.level];
          if (lvl) {
            emit({ type: "resolution", width: lvl.width, height: lvl.height });
          }
        });
        instance.loadSource(url);
        instance.attachMedia(video);
        instance.on(window.Hls.Events.MANIFEST_PARSED, function() {
          if (seq !== loadSeq) return;
          applyMediaPrefs();
          if (startSec && startSec > 2 && !isLive) {
            video.currentTime = startSec;
          }
          tryAutoplay();
        });
      } else {
        video.src = url;
        if (typeof video.load === "function") video.load();
        video.onloadedmetadata = function() {
          if (seq !== loadSeq) return;
          applyMediaPrefs();
          if (startSec && startSec > 2 && !isLive) {
            video.currentTime = startSec;
          }
          tryAutoplay();
        };
      }
    },
    play: function() {
      autoMutedFallback = false;
      updateUnmutePill();
      tryAutoplay();
    },
    pause: function() { video.pause(); },
    toggle: function() {
      if (video.paused) {
        autoMutedFallback = false;
        updateUnmutePill();
        tryAutoplay();
      } else if (autoMutedFallback && video.muted) {
        unmuteFromGesture();
      } else {
        video.pause();
      }
    },
    seek: function(sec) { if (Number.isFinite(sec)) { video.currentTime = Math.max(0, sec); syncHud(); } },
    setRate: function(rate) { desiredRate = rate || 1.0; video.playbackRate = desiredRate; },
    setVolume: function(vol) {
      desiredVolume = Math.max(0, Math.min(1, vol));
      video.volume = desiredVolume;
      syncHud();
    },
    setBoost: function(pct) {
      boostPct = pct || 100;
      if (boostPct > 100 || audioCtx) ensureAudioBoost();
    },
    setMuted: function(muted) {
      var wantMuted = Boolean(muted);
      var wasPlaying = !video.paused;
      desiredMuted = wantMuted;
      if (!wantMuted) {
        autoMutedFallback = false;
        if (desiredVolume <= 0.01) desiredVolume = 0.9;
        video.volume = desiredVolume;
      }
      video.muted = wantMuted;
      updateUnmutePill();
      syncHud();
      if (!wantMuted && wasPlaying) {
        var revertMuted = function() {
          autoMutedFallback = true;
          desiredMuted = true;
          video.muted = true;
          updateUnmutePill();
          syncHud();
          video.play().catch(function() {});
          emit({ type: "audio", muted: true, volume: video.volume, needsTapToUnmute: true });
        };
        var p = video.play();
        if (p && typeof p.catch === "function") {
          p.catch(revertMuted);
        }
        if (!userGesturedInWebView) {
          setTimeout(function() {
            if (!desiredMuted && video.paused) {
              revertMuted();
            }
          }, 150);
        }
      }
    },
    pip: function() {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(function() {});
      } else if (video.requestPictureInPicture) {
        video.requestPictureInPicture().catch(function() {});
      } else if (video.webkitSetPresentationMode) {
        try {
          var nextMode = video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
          video.webkitSetPresentationMode(nextMode);
        } catch (e) {}
      }
    }
  };
})();
</script>
</body>
</html>`;
}
