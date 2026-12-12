(() => {
  'use strict';

  const STORAGE_KEY_URL = 'liquid_glass_yt_alarm_url_v1';
  const STORAGE_KEY_BG = 'liquid_glass_yt_alarm_bg_v1';
  const DEFAULT_SECONDS = 600; // 10:00
  const MIN_SECONDS = 1;
  const MAX_SECONDS = 99 * 3600 + 59 * 60 + 59;
  const TEST_DURATION_MS = 5000;
  const YT_START_WATCHDOG_MS = 3500;
  const CYCLE_MS = 60000; // 1-minute full clockwise border orbit

  // DOM Elements
  const urlBar = document.getElementById('url-bar');
  const urlInput = document.getElementById('youtube-url-input');
  const urlStatus = document.getElementById('url-status');
  const urlClearBtn = document.getElementById('url-clear-btn');
  const backdropThumb = document.getElementById('backdrop-thumb');
  const bgModeBtns = Array.from(document.querySelectorAll('.bg-mode-btn'));

  const timerPanel = document.getElementById('timer-panel');
  const borderHandSvg = document.getElementById('border-hand-svg');
  const borderTrackPath = document.getElementById('border-track-path');
  const borderTailPath = document.getElementById('border-tail-path');
  const borderDot = document.getElementById('border-dot');
  const borderDotHalo = document.getElementById('border-dot-halo');
  const tailGradient = document.getElementById('tail-gradient');
  const tailStopStart = document.getElementById('tail-stop-start');
  const tailStopMid = document.getElementById('tail-stop-mid');
  const tailStopEnd = document.getElementById('tail-stop-end');

  const timeInput = document.getElementById('time-input');
  const miniStepBtns = Array.from(document.querySelectorAll('.mini-step-btn'));
  const presetChips = Array.from(document.querySelectorAll('.preset-chip'));

  const ringingIndicator = document.getElementById('ringing-indicator');
  const ringingThumbImg = document.getElementById('ringing-thumb-img');
  const ringingThumbFallback = document.getElementById('ringing-thumb-fallback');
  const ringingLabel = document.getElementById('ringing-label');
  const panelNotice = document.getElementById('panel-notice');

  const normalControls = document.getElementById('normal-controls');
  const alarmControls = document.getElementById('alarm-controls');
  const resetBtn = document.getElementById('reset-btn');
  const startPauseBtn = document.getElementById('start-pause-btn');
  const startPauseLabel = document.getElementById('start-pause-label');
  const iconPlay = document.getElementById('icon-play');
  const iconPause = document.getElementById('icon-pause');
  const test5sBtn = document.getElementById('test-5s-btn');
  const stopAlarmBtn = document.getElementById('stop-alarm-btn');

  // Timer State
  let configuredSeconds = DEFAULT_SECONDS;
  let totalDurationMs = configuredSeconds * 1000;
  let remainingMs = totalDurationMs;
  let endTime = null;
  let status = 'idle'; // 'idle' | 'running' | 'paused' | 'ringing'
  let isTestMode = false;
  let rafId = null;
  let bgIntervalId = null;

  // Border Second-Hand Geometry State
  let borderPathLength = 0;
  let borderTailLength = 0;

  // Background Mode State
  let currentBgMode = 'ocean';

  // YouTube & Backdrop State
  let currentVideoId = null;
  let backdropRequestId = 0;
  let ytApiLoaded = false;
  let ytPlayer = null;
  let ytReady = false;
  let ytLoadedVideoId = null;
  let ytPriming = false;
  let ytPendingPrime = false;
  let ytEmbedError = null;
  let ytWatchdogId = null;

  // Web Audio Fallback Alarm State
  let audioCtx = null;
  let fallbackAlarmIntervalId = null;
  let activeOscillators = [];

  /* ========================================================================
     1-Minute Border Second-Hand Geometry & Animation
     ======================================================================== */

  function buildRoundedRectPath(w, h, r, pad) {
    const left = pad;
    const top = pad;
    const right = Math.max(left + 2, w - pad);
    const bottom = Math.max(top + 2, h - pad);
    const radius = Math.min(r, (right - left) / 2, (bottom - top) / 2);
    const midX = w / 2;

    return [
      `M ${midX} ${top}`,
      `H ${right - radius}`,
      `A ${radius} ${radius} 0 0 1 ${right} ${top + radius}`,
      `V ${bottom - radius}`,
      `A ${radius} ${radius} 0 0 1 ${right - radius} ${bottom}`,
      `H ${left + radius}`,
      `A ${radius} ${radius} 0 0 1 ${left} ${bottom - radius}`,
      `V ${top + radius}`,
      `A ${radius} ${radius} 0 0 1 ${left + radius} ${top}`,
      `H ${midX}`,
      'Z',
    ].join(' ');
  }

  function updateBorderGeometry() {
    const rect = timerPanel.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const w = rect.width + 2;
    const h = rect.height + 2;
    const computedRadius = parseFloat(getComputedStyle(timerPanel).borderTopLeftRadius) || 36;
    const pad = 1.5;

    borderHandSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const d = buildRoundedRectPath(w, h, computedRadius, pad);
    borderTrackPath.setAttribute('d', d);
    borderTailPath.setAttribute('d', d);

    borderPathLength = borderTrackPath.getTotalLength();
    borderTailLength = Math.min(borderPathLength * 0.22, 230);

    renderBorderHand(remainingMs);
  }

  function setTailPalette(isFinalTen) {
    timerPanel.classList.toggle('is-final-ten', isFinalTen);
    if (isFinalTen) {
      tailStopStart.setAttribute('stop-color', '#ff7e67');
      tailStopMid.setAttribute('stop-color', '#ff9b71');
      tailStopEnd.setAttribute('stop-color', '#ffd4a3');
    } else {
      tailStopStart.setAttribute('stop-color', '#ffffff');
      tailStopMid.setAttribute('stop-color', '#d8f4ff');
      tailStopEnd.setAttribute('stop-color', '#ffffff');
    }
  }

  function renderBorderHand(ms) {
    if (borderPathLength <= 0) return;

    const active = status === 'running' || status === 'paused' || status === 'ringing';
    timerPanel.classList.toggle('is-hand-visible', active);

    const isFinalTen = (status === 'running' && ms <= 10000) || status === 'ringing';
    setTailPalette(isFinalTen);

    const elapsedMs = Math.max(0, totalDurationMs - ms);
    const progress = status === 'ringing' ? 0 : (elapsedMs % CYCLE_MS) / CYCLE_MS;
    const headDist = progress * borderPathLength;
    const tailDist = (headDist - borderTailLength + borderPathLength) % borderPathLength;

    borderTailPath.style.strokeDasharray = `${borderTailLength} ${borderPathLength - borderTailLength}`;
    borderTailPath.style.strokeDashoffset = `${borderTailLength - headDist}`;

    const headPt = borderTrackPath.getPointAtLength(headDist);
    const tailPt = borderTrackPath.getPointAtLength(tailDist);

    tailGradient.setAttribute('x1', tailPt.x.toFixed(2));
    tailGradient.setAttribute('y1', tailPt.y.toFixed(2));
    tailGradient.setAttribute('x2', headPt.x.toFixed(2));
    tailGradient.setAttribute('y2', headPt.y.toFixed(2));

    borderDot.setAttribute('cx', headPt.x.toFixed(2));
    borderDot.setAttribute('cy', headPt.y.toFixed(2));
    borderDotHalo.setAttribute('cx', headPt.x.toFixed(2));
    borderDotHalo.setAttribute('cy', headPt.y.toFixed(2));
  }

  /* ========================================================================
     3-Mode Background Switcher (Ocean / Sunset / Album Art)
     ======================================================================== */

  function setBackgroundMode(mode, { save = true } = {}) {
    if (!['ocean', 'sunset', 'album'].includes(mode)) return;
    currentBgMode = mode;
    document.body.dataset.bgMode = mode;

    bgModeBtns.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    if (save) {
      try {
        localStorage.setItem(STORAGE_KEY_BG, mode);
      } catch (_) {
        // Ignore storage errors
      }
    }
  }

  /* ========================================================================
     YouTube URL Extraction & Dynamic Thumbnail Backdrop
     ======================================================================== */

  function extractYouTubeId(input) {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
      return trimmed;
    }

    let candidate = trimmed;
    if (!/^https?:\/\//i.test(candidate)) {
      candidate = 'https://' + candidate;
    }

    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();

      if (host === 'youtu.be') {
        const seg = parsed.pathname.split('/').filter(Boolean)[0];
        return seg && /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
      }

      if (
        host === 'youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com' ||
        host === 'youtube-nocookie.com'
      ) {
        const vParam = parsed.searchParams.get('v');
        if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) {
          return vParam;
        }

        const segments = parsed.pathname.split('/').filter(Boolean);
        if (
          segments.length >= 2 &&
          ['shorts', 'embed', 'live', 'v'].includes(segments[0]) &&
          /^[A-Za-z0-9_-]{11}$/.test(segments[1])
        ) {
          return segments[1];
        }
      }
    } catch (_) {
      const match = trimmed.match(
        /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
      );
      if (match) return match[1];
    }

    return null;
  }

  function updateRingingThumbnail(videoId) {
    if (!videoId) {
      ringingThumbImg.hidden = true;
      ringingThumbImg.removeAttribute('src');
      ringingThumbFallback.toggleAttribute('hidden', false);
      return;
    }

    const hqUrl = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
    ringingThumbImg.onload = () => {
      ringingThumbImg.hidden = false;
      ringingThumbFallback.toggleAttribute('hidden', true);
    };
    ringingThumbImg.onerror = () => {
      ringingThumbImg.hidden = true;
      ringingThumbFallback.toggleAttribute('hidden', false);
    };
    ringingThumbImg.src = hqUrl;
  }

  function updateBackdrop(videoId) {
    const reqId = ++backdropRequestId;

    updateRingingThumbnail(videoId);

    if (!videoId) {
      backdropThumb.classList.remove('has-thumb');
      setTimeout(() => {
        if (reqId === backdropRequestId && !currentVideoId) {
          backdropThumb.style.backgroundImage = '';
        }
      }, 950);
      return;
    }

    const maxResUrl = `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`;
    const hqUrl = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

    const applyImage = (url) => {
      if (reqId !== backdropRequestId) return;
      backdropThumb.style.backgroundImage = `url("${url}")`;
      requestAnimationFrame(() => {
        if (reqId === backdropRequestId) {
          backdropThumb.classList.add('has-thumb');
        }
      });
    };

    const loadFallback = () => {
      if (reqId !== backdropRequestId) return;
      const fallbackImg = new Image();
      fallbackImg.onload = () => applyImage(hqUrl);
      fallbackImg.onerror = () => {
        if (reqId === backdropRequestId) {
          backdropThumb.classList.remove('has-thumb');
        }
      };
      fallbackImg.src = hqUrl;
    };

    const primaryImg = new Image();
    primaryImg.onload = () => {
      if (primaryImg.naturalWidth > 120) {
        applyImage(maxResUrl);
      } else {
        loadFallback();
      }
    };
    primaryImg.onerror = loadFallback;
    primaryImg.src = maxResUrl;
  }

  function handleUrlChange({ save = true, autoSwitchAlbum = false } = {}) {
    const trimmed = urlInput.value.trim();
    urlClearBtn.hidden = trimmed.length === 0;

    if (save) {
      try {
        if (trimmed) {
          localStorage.setItem(STORAGE_KEY_URL, trimmed);
        } else {
          localStorage.removeItem(STORAGE_KEY_URL);
        }
      } catch (_) {
        // Ignore storage errors
      }
    }

    if (!trimmed) {
      currentVideoId = null;
      ytEmbedError = null;
      urlBar.classList.remove('has-video');
      urlStatus.textContent = '';
      urlStatus.classList.remove('is-error');
      updateBackdrop(null);
      if (currentBgMode === 'album') {
        setBackgroundMode('ocean', { save: false });
      }
      return;
    }

    const videoId = extractYouTubeId(trimmed);
    if (videoId) {
      const changed = videoId !== currentVideoId;
      currentVideoId = videoId;
      if (changed) {
        ytEmbedError = null;
        ytLoadedVideoId = null;
      }
      urlBar.classList.add('has-video');
      urlStatus.textContent = '연결됨';
      urlStatus.classList.remove('is-error');
      updateBackdrop(videoId);

      if (autoSwitchAlbum && changed) {
        setBackgroundMode('album', { save: true });
      }

      if (ytReady && ytPlayer && changed && status !== 'ringing') {
        try {
          ytPlayer.cueVideoById(videoId);
          ytLoadedVideoId = videoId;
        } catch (_) {
          // Ignore cue error
        }
      } else if (ytApiLoaded && !ytPlayer) {
        createYouTubePlayer();
      }
    } else {
      currentVideoId = null;
      ytEmbedError = null;
      urlBar.classList.remove('has-video');
      urlStatus.textContent = '링크 확인';
      urlStatus.classList.add('is-error');
      updateBackdrop(null);
    }
  }

  /* ========================================================================
     YouTube IFrame Player API & Autoplay Unlock
     ======================================================================== */

  function loadYouTubeApi() {
    if (window.YT && window.YT.Player) {
      onYouTubeApiReady();
      return;
    }

    window.onYouTubeIframeAPIReady = onYouTubeApiReady;

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        ytApiLoaded = false;
      };
      document.head.appendChild(tag);
    }
  }

  function onYouTubeApiReady() {
    ytApiLoaded = true;
    if (currentVideoId) {
      createYouTubePlayer();
    }
  }

  function createYouTubePlayer() {
    if (ytPlayer || !currentVideoId || !window.YT || !window.YT.Player) return;

    const playerVars = {
      autoplay: 0,
      controls: 0,
      disablekb: 1,
      fs: 0,
      iv_load_policy: 3,
      modestbranding: 1,
      playsinline: 1,
      rel: 0,
    };

    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      playerVars.origin = window.location.origin;
    }

    try {
      ytPlayer = new window.YT.Player('yt-player', {
        height: '200',
        width: '200',
        videoId: currentVideoId,
        playerVars,
        events: {
          onReady: handlePlayerReady,
          onStateChange: handlePlayerStateChange,
          onError: handlePlayerError,
        },
      });
    } catch (_) {
      ytPlayer = null;
    }
  }

  function handlePlayerReady() {
    ytReady = true;
    if (currentVideoId) {
      ytLoadedVideoId = currentVideoId;
    }
    if (ytPendingPrime && currentVideoId && status === 'running') {
      ytPendingPrime = false;
      primeYouTubePlayer();
    }
  }

  function handlePlayerStateChange(event) {
    if (!window.YT || !window.YT.PlayerState) return;
    const state = event.data;

    if (ytPriming && state === window.YT.PlayerState.PLAYING) {
      ytPriming = false;
      try {
        ytPlayer.pauseVideo();
        ytPlayer.seekTo(0, true);
      } catch (_) {
        // Ignore
      }
      return;
    }

    if (status === 'ringing') {
      if (state === window.YT.PlayerState.PLAYING) {
        clearYouTubeWatchdog();
        ringingLabel.textContent = '유튜브 알람 재생 중';
      } else if (state === window.YT.PlayerState.ENDED) {
        try {
          ytPlayer.seekTo(0, true);
          ytPlayer.playVideo();
        } catch (_) {
          // Ignore
        }
      }
    }
  }

  function handlePlayerError(event) {
    const code = event ? event.data : -1;
    ytPriming = false;
    ytEmbedError = code;

    if (status === 'ringing') {
      clearYouTubeWatchdog();
      activateFallbackAlarm(getEmbedErrorMessage(code));
    }
  }

  function getEmbedErrorMessage(code) {
    if (code === 101 || code === 150) {
      return '저작권 설정으로 외부 재생이 제한된 영상입니다. 기본 알람음을 재생합니다.';
    }
    if (code === 100) {
      return '삭제되었거나 비공개 유튜브 영상입니다. 기본 알람음을 재생합니다.';
    }
    return '유튜브 영상을 재생할 수 없습니다. 기본 알람음을 재생합니다.';
  }

  function primeYouTubePlayer() {
    if (!currentVideoId) return;

    if (!ytReady || !ytPlayer) {
      ytPendingPrime = true;
      if (ytApiLoaded && !ytPlayer) {
        createYouTubePlayer();
      }
      return;
    }

    ytEmbedError = null;
    ytPriming = true;

    try {
      ytPlayer.mute();
      if (ytLoadedVideoId !== currentVideoId) {
        ytPlayer.loadVideoById({ videoId: currentVideoId, startSeconds: 0 });
        ytLoadedVideoId = currentVideoId;
      } else {
        ytPlayer.seekTo(0, true);
        ytPlayer.playVideo();
      }
    } catch (_) {
      ytPriming = false;
    }
  }

  function clearYouTubeWatchdog() {
    if (ytWatchdogId !== null) {
      clearTimeout(ytWatchdogId);
      ytWatchdogId = null;
    }
  }

  /* ========================================================================
     Web Audio API Gentle Fallback Alarm
     ======================================================================== */

  function unlockWebAudio() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) {
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
    } catch (_) {
      // Ignore Web Audio errors
    }
  }

  function playGentleChimePhrase() {
    if (!audioCtx) unlockWebAudio();
    if (!audioCtx) return;

    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }

    const now = audioCtx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.24;
      const duration = 1.35;

      const oscPrimary = audioCtx.createOscillator();
      const oscHarmonic = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();

      oscPrimary.type = 'sine';
      oscPrimary.frequency.setValueAtTime(freq, start);

      oscHarmonic.type = 'triangle';
      oscHarmonic.frequency.setValueAtTime(freq * 2, start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, start);

      const harmonicGain = audioCtx.createGain();
      harmonicGain.gain.setValueAtTime(0.08, start);

      gainNode.gain.setValueAtTime(0.0001, start);
      gainNode.gain.linearRampToValueAtTime(0.18, start + 0.045);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      oscPrimary.connect(filter);
      oscHarmonic.connect(harmonicGain);
      harmonicGain.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      oscPrimary.start(start);
      oscHarmonic.start(start);
      oscPrimary.stop(start + duration + 0.05);
      oscHarmonic.stop(start + duration + 0.05);

      activeOscillators.push(oscPrimary, oscHarmonic);
      oscPrimary.onended = () => {
        activeOscillators = activeOscillators.filter(
          (o) => o !== oscPrimary && o !== oscHarmonic
        );
      };
    });
  }

  function startFallbackAlarm() {
    stopFallbackAlarm();
    playGentleChimePhrase();
    fallbackAlarmIntervalId = setInterval(playGentleChimePhrase, 2400);
  }

  function stopFallbackAlarm() {
    if (fallbackAlarmIntervalId !== null) {
      clearInterval(fallbackAlarmIntervalId);
      fallbackAlarmIntervalId = null;
    }
    activeOscillators.forEach((osc) => {
      try {
        osc.stop();
      } catch (_) {
        // Already stopped
      }
    });
    activeOscillators = [];
  }

  function activateFallbackAlarm(noticeMessage) {
    ringingLabel.textContent = '기본 알람음 재생 중';
    if (noticeMessage) {
      showNotice(noticeMessage);
    }
    startFallbackAlarm();
  }

  /* ========================================================================
     Time Formatting (MM:SS under 1h, HH:MM:SS for 1h+) & Parsing
     ======================================================================== */

  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
  }

  function formatDuration(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;

    if (hours >= 1) {
      return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
    }
    return `${pad2(minutes)}:${pad2(seconds)}`;
  }

  function parseTimeInput(raw) {
    const cleaned = raw.trim().replace(/[^0-9:]/g, '');
    if (!cleaned) return null;

    const parts = cleaned.split(':').filter((p) => p.length > 0);
    if (parts.length === 0) return null;

    let totalSeconds = 0;
    if (parts.length === 1) {
      const mins = parseInt(parts[0], 10);
      if (Number.isNaN(mins)) return null;
      totalSeconds = mins * 60;
    } else if (parts.length === 2) {
      const mins = parseInt(parts[0], 10);
      const secs = parseInt(parts[1], 10);
      if (Number.isNaN(mins) || Number.isNaN(secs)) return null;
      totalSeconds = mins * 60 + secs;
    } else {
      const hrs = parseInt(parts[0], 10);
      const mins = parseInt(parts[1], 10);
      const secs = parseInt(parts[2], 10);
      if (Number.isNaN(hrs) || Number.isNaN(mins) || Number.isNaN(secs)) return null;
      totalSeconds = hrs * 3600 + mins * 60 + secs;
    }

    if (totalSeconds < MIN_SECONDS) return null;
    return Math.min(MAX_SECONDS, totalSeconds);
  }

  /* ========================================================================
     Timer Core (Date.now() End-Time + 60fps Border Second-Hand Loop)
     ======================================================================== */

  function showNotice(text) {
    panelNotice.textContent = text;
    panelNotice.hidden = false;
    requestAnimationFrame(updateBorderGeometry);
  }

  function hideNotice() {
    panelNotice.textContent = '';
    panelNotice.hidden = true;
    requestAnimationFrame(updateBorderGeometry);
  }

  function syncPresetHighlight() {
    const activeTarget = isTestMode ? -1 : configuredSeconds;
    presetChips.forEach((chip) => {
      const chipSeconds = parseInt(chip.dataset.seconds, 10);
      const isActive = chipSeconds === activeTarget;
      chip.classList.toggle('is-active', isActive);
      chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  function renderDisplay(ms) {
    const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
    const formatted = formatDuration(totalSeconds);
    const isLong = totalSeconds >= 3600;

    if (document.activeElement !== timeInput) {
      timeInput.value = formatted;
    }
    timeInput.classList.toggle('is-long-format', isLong);

    document.title = status === 'ringing' ? '00:00 — 알람' : `${formatted} — 타이머`;
    renderBorderHand(ms);
  }

  function syncUiState() {
    const isRunning = status === 'running';
    const isRinging = status === 'ringing';
    const editable = status === 'idle' || status === 'paused';

    timerPanel.classList.toggle('is-running', isRunning);
    timerPanel.classList.toggle('is-ringing', isRinging);

    timeInput.disabled = !editable;
    miniStepBtns.forEach((btn) => {
      btn.disabled = !editable;
    });
    presetChips.forEach((chip) => {
      chip.disabled = !editable;
    });

    ringingIndicator.hidden = !isRinging;
    normalControls.hidden = isRinging;
    alarmControls.hidden = !isRinging;

    iconPlay.toggleAttribute('hidden', isRunning);
    iconPause.toggleAttribute('hidden', !isRunning);
    startPauseLabel.textContent = isRunning ? '일시정지' : '시작';
    startPauseBtn.setAttribute('aria-label', isRunning ? '일시정지' : '시작');

    syncPresetHighlight();
    requestAnimationFrame(updateBorderGeometry);
  }

  function stopLoops() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (bgIntervalId !== null) {
      clearInterval(bgIntervalId);
      bgIntervalId = null;
    }
  }

  function checkAndRenderTick() {
    if (status !== 'running' || endTime === null) return false;

    const left = Math.max(0, endTime - Date.now());
    remainingMs = left;
    renderDisplay(left);

    if (left <= 0) {
      triggerAlarm();
      return false;
    }
    return true;
  }

  function animationLoop() {
    if (checkAndRenderTick()) {
      rafId = requestAnimationFrame(animationLoop);
    }
  }

  function startLoops() {
    stopLoops();
    rafId = requestAnimationFrame(animationLoop);
    // Background safety net in case browser throttles rAF while tab is hidden
    bgIntervalId = setInterval(() => {
      if (status === 'running') {
        checkAndRenderTick();
      }
    }, 250);
  }

  function setConfiguredSeconds(nextSeconds) {
    const clamped = Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, Math.round(nextSeconds)));
    configuredSeconds = clamped;
    isTestMode = false;
    totalDurationMs = configuredSeconds * 1000;
    remainingMs = totalDurationMs;
    status = 'idle';
    endTime = null;
    hideNotice();
    syncUiState();
    renderDisplay(remainingMs);
  }

  function adjustSecondsBy(deltaSeconds) {
    if (status === 'running' || status === 'ringing') return;
    const baseSeconds =
      status === 'paused' ? Math.ceil(remainingMs / 1000) : configuredSeconds;
    setConfiguredSeconds(baseSeconds + deltaSeconds);
  }

  function commitTimeInput() {
    if (timeInput.disabled) return;
    const parsedSeconds = parseTimeInput(timeInput.value);
    if (parsedSeconds !== null) {
      const currentDisplayedSeconds = Math.ceil(remainingMs / 1000);
      if (parsedSeconds !== currentDisplayedSeconds || isTestMode) {
        setConfiguredSeconds(parsedSeconds);
        return;
      }
    }
    renderDisplay(remainingMs);
  }

  function startTimer() {
    if (status === 'running' || status === 'ringing') return;

    if (document.activeElement === timeInput) {
      commitTimeInput();
      timeInput.blur();
    }

    hideNotice();
    unlockWebAudio();
    primeYouTubePlayer();

    if (remainingMs <= 0) {
      totalDurationMs = configuredSeconds * 1000;
      remainingMs = totalDurationMs;
    }

    endTime = Date.now() + remainingMs;
    status = 'running';
    syncUiState();
    renderDisplay(remainingMs);
    startLoops();
  }

  function pauseTimer() {
    if (status !== 'running') return;

    remainingMs = Math.max(0, endTime - Date.now());
    endTime = null;
    status = 'paused';
    stopLoops();
    syncUiState();
    renderDisplay(remainingMs);
  }

  function resetTimer() {
    stopLoops();
    clearYouTubeWatchdog();
    stopFallbackAlarm();

    if (ytPlayer && ytReady) {
      ytPriming = false;
      try {
        ytPlayer.pauseVideo();
      } catch (_) {
        // Ignore
      }
    }

    isTestMode = false;
    endTime = null;
    status = 'idle';
    totalDurationMs = configuredSeconds * 1000;
    remainingMs = totalDurationMs;
    hideNotice();
    syncUiState();
    renderDisplay(remainingMs);
  }

  function startFiveSecondTest() {
    stopLoops();
    clearYouTubeWatchdog();
    stopFallbackAlarm();
    hideNotice();

    unlockWebAudio();
    primeYouTubePlayer();

    isTestMode = true;
    totalDurationMs = TEST_DURATION_MS;
    remainingMs = TEST_DURATION_MS;
    endTime = Date.now() + remainingMs;
    status = 'running';
    syncUiState();
    renderDisplay(remainingMs);
    startLoops();
  }

  function triggerAlarm() {
    stopLoops();
    endTime = null;
    remainingMs = 0;
    status = 'ringing';
    ringingLabel.textContent = currentVideoId ? '유튜브 알람 연결 중' : '기본 알람음 재생 중';
    syncUiState();
    renderDisplay(0);

    if (!currentVideoId) {
      activateFallbackAlarm(null);
      return;
    }

    if (ytEmbedError !== null) {
      activateFallbackAlarm(getEmbedErrorMessage(ytEmbedError));
      return;
    }

    if (!ytReady || !ytPlayer) {
      activateFallbackAlarm('유튜브 플레이어를 불러올 수 없어 기본 알람음을 재생합니다.');
      return;
    }

    ytPriming = false;
    try {
      ytPlayer.unMute();
      ytPlayer.setVolume(100);
      if (ytLoadedVideoId !== currentVideoId) {
        ytPlayer.loadVideoById({ videoId: currentVideoId, startSeconds: 0 });
        ytLoadedVideoId = currentVideoId;
      } else {
        ytPlayer.seekTo(0, true);
        ytPlayer.playVideo();
      }
    } catch (_) {
      activateFallbackAlarm('유튜브 영상을 재생할 수 없습니다. 기본 알람음을 재생합니다.');
      return;
    }

    clearYouTubeWatchdog();
    ytWatchdogId = setTimeout(() => {
      if (status !== 'ringing') return;
      let state = -1;
      try {
        state = ytPlayer.getPlayerState();
      } catch (_) {
        state = -1;
      }
      if (!window.YT || state !== window.YT.PlayerState.PLAYING) {
        activateFallbackAlarm(
          '외부 재생이 제한되거나 자동 재생이 차단되어 기본 알람음을 재생합니다.'
        );
      }
    }, YT_START_WATCHDOG_MS);
  }

  function stopAlarm() {
    clearYouTubeWatchdog();
    stopFallbackAlarm();
    ytPriming = false;

    if (ytPlayer && ytReady) {
      try {
        ytPlayer.pauseVideo();
        ytPlayer.seekTo(0, true);
      } catch (_) {
        // Ignore
      }
    }

    isTestMode = false;
    status = 'idle';
    totalDurationMs = configuredSeconds * 1000;
    remainingMs = totalDurationMs;
    hideNotice();
    syncUiState();
    renderDisplay(remainingMs);
  }

  /* ========================================================================
     Hold-to-Repeat Fine Steppers & Interactive Liquid Glass Sheen
     ======================================================================== */

  function bindHoldRepeatButton(btn) {
    const delta = parseInt(btn.dataset.delta, 10);
    let holdTimeout = null;
    let repeatTimeout = null;
    let ticks = 0;

    const clearTimers = () => {
      if (holdTimeout !== null) {
        clearTimeout(holdTimeout);
        holdTimeout = null;
      }
      if (repeatTimeout !== null) {
        clearTimeout(repeatTimeout);
        repeatTimeout = null;
      }
      ticks = 0;
    };

    const scheduleRepeat = () => {
      ticks += 1;
      adjustSecondsBy(delta);
      const nextDelay = ticks > 12 ? 48 : ticks > 5 ? 72 : 105;
      repeatTimeout = setTimeout(scheduleRepeat, nextDelay);
    };

    btn.addEventListener('pointerdown', (e) => {
      if (btn.disabled || (e.button !== 0 && e.pointerType === 'mouse')) return;
      e.preventDefault();
      clearTimers();
      adjustSecondsBy(delta);
      holdTimeout = setTimeout(scheduleRepeat, 360);
    });

    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((evt) => {
      btn.addEventListener(evt, clearTimers);
    });

    // Keyboard accessibility (Enter / Space)
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        adjustSecondsBy(delta);
      }
    });
  }

  function initGlassSpecular() {
    document.querySelectorAll('.glass-surface').forEach((surface) => {
      surface.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const rect = surface.getBoundingClientRect();
        surface.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
        surface.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
        surface.classList.add('is-hovered');
      });

      surface.addEventListener('pointerleave', () => {
        surface.classList.remove('is-hovered');
      });
    });
  }

  /* ========================================================================
     Event Bindings & Initialization
     ======================================================================== */

  function bindEvents() {
    urlInput.addEventListener('input', () =>
      handleUrlChange({ save: true, autoSwitchAlbum: true })
    );

    urlClearBtn.addEventListener('click', () => {
      urlInput.value = '';
      handleUrlChange({ save: true, autoSwitchAlbum: false });
      urlInput.focus();
    });

    bgModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        setBackgroundMode(btn.dataset.mode, { save: true });
      });
    });

    miniStepBtns.forEach(bindHoldRepeatButton);

    presetChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        if (status === 'running' || status === 'ringing') return;
        const seconds = parseInt(chip.dataset.seconds, 10);
        if (!Number.isNaN(seconds)) {
          setConfiguredSeconds(seconds);
        }
      });
    });

    timeInput.addEventListener('focus', () => timeInput.select());

    timeInput.addEventListener('input', () => {
      const cleaned = timeInput.value.replace(/[^0-9:]/g, '').slice(0, 8);
      if (timeInput.value !== cleaned) {
        timeInput.value = cleaned;
      }
      timeInput.classList.toggle('is-long-format', cleaned.length > 5);
    });

    timeInput.addEventListener('blur', commitTimeInput);

    timeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitTimeInput();
        timeInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const secs = Math.ceil(remainingMs / 1000);
        timeInput.value = formatDuration(secs);
        timeInput.classList.toggle('is-long-format', secs >= 3600);
        timeInput.blur();
      }
    });

    startPauseBtn.addEventListener('click', () => {
      if (status === 'running') pauseTimer();
      else startTimer();
    });

    resetBtn.addEventListener('click', resetTimer);
    test5sBtn.addEventListener('click', startFiveSecondTest);
    stopAlarmBtn.addEventListener('click', stopAlarm);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && status === 'running') {
        checkAndRenderTick();
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateBorderGeometry);
      ro.observe(timerPanel);
    } else {
      window.addEventListener('resize', updateBorderGeometry);
    }
  }

  function init() {
    initGlassSpecular();
    bindEvents();

    // Restore background mode (default: ocean)
    try {
      const savedBg = localStorage.getItem(STORAGE_KEY_BG);
      if (savedBg && ['ocean', 'sunset', 'album'].includes(savedBg)) {
        setBackgroundMode(savedBg, { save: false });
      } else {
        setBackgroundMode('ocean', { save: false });
      }
    } catch (_) {
      setBackgroundMode('ocean', { save: false });
    }

    // Restore saved YouTube link
    try {
      const savedUrl = localStorage.getItem(STORAGE_KEY_URL);
      if (savedUrl) {
        urlInput.value = savedUrl;
        handleUrlChange({ save: false, autoSwitchAlbum: false });
      }
    } catch (_) {
      // Ignore storage errors
    }

    syncUiState();
    updateBorderGeometry();
    renderDisplay(remainingMs);
    loadYouTubeApi();
  }

  init();
})();
