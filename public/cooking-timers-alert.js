/**
 * Cooking Timers Alert & Settings Module
 * Pure, zero-dependency ESM module for timer sound/reminder settings persistence,
 * iOS Safari audio unlock, WebAudio alert synthesis with tiny PCM WAV fallback,
 * vibration, repeating alert loop, and optional Notification API support.
 */

export const TIMER_SETTINGS_KEY = 'myrecipes_timer_settings_v1';
export const REPEAT_REMINDER_MS = 120_000;
const ALERT_REPEAT_MS = 3000;
const VALID_SOUND_TYPES = new Set(['chime', 'bell', 'pulse']);

export const DEFAULT_TIMER_SETTINGS = Object.freeze({
  soundEnabled: true,
  soundType: 'chime',
  volume: 0.8,
  repeatReminderEnabled: true,
});

let audioCtx = null;
let silentAudioUnlocked = false;
let alertLoopId = null;
let alertLoopCheck = null;

function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const volumeNum = Number(src.volume);
  return {
    soundEnabled:
      typeof src.soundEnabled === 'boolean'
        ? src.soundEnabled
        : DEFAULT_TIMER_SETTINGS.soundEnabled,
    soundType: VALID_SOUND_TYPES.has(src.soundType)
      ? src.soundType
      : DEFAULT_TIMER_SETTINGS.soundType,
    volume: Number.isFinite(volumeNum)
      ? Math.min(1, Math.max(0, volumeNum))
      : DEFAULT_TIMER_SETTINGS.volume,
    repeatReminderEnabled:
      typeof src.repeatReminderEnabled === 'boolean'
        ? src.repeatReminderEnabled
        : DEFAULT_TIMER_SETTINGS.repeatReminderEnabled,
  };
}

/**
 * Load timer alert settings from localStorage with safe defaults.
 * @returns {{ soundEnabled: boolean, soundType: 'chime'|'bell'|'pulse', volume: number, repeatReminderEnabled: boolean }}
 */
export function loadTimerSettings() {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_TIMER_SETTINGS };
    }
    const raw = localStorage.getItem(TIMER_SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULT_TIMER_SETTINGS };
    }
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_TIMER_SETTINGS };
  }
}

/**
 * Merge and persist partial timer alert settings into localStorage.
 * @param {Partial<typeof DEFAULT_TIMER_SETTINGS>} partial
 * @returns {{ soundEnabled: boolean, soundType: 'chime'|'bell'|'pulse', volume: number, repeatReminderEnabled: boolean }}
 */
export function saveTimerSettings(partial) {
  const merged = sanitizeSettings({ ...loadTimerSettings(), ...(partial || {}) });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TIMER_SETTINGS_KEY, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
  return merged;
}

function getAudioContextClass() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

function buildWavDataUri(samples, sampleRate = 8000) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < numSamples; i += 1) {
    bytes[44 + i] = Math.max(0, Math.min(255, Math.round((samples[i] * 0.5 + 0.5) * 255)));
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function generateAlertWavUri(soundType, volume) {
  const sr = 8000;
  const len = Math.floor(sr * 0.55);
  const samples = new Float32Array(len);
  const amp = Math.min(1, Math.max(0, volume)) * 0.6;
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    let val = 0;
    if (soundType === 'bell') {
      val = Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 6.5);
    } else if (soundType === 'pulse') {
      const slot = Math.floor(t / 0.16);
      const localT = t - slot * 0.16;
      if (slot < 3 && localT < 0.09) {
        val = Math.sin(2 * Math.PI * 740 * t) * Math.sin((Math.PI * localT) / 0.09);
      }
    } else {
      // 'chime': 2-note ascending C6 (1046.5Hz) -> E6 (1318.5Hz)
      if (t < 0.16) {
        val = Math.sin(2 * Math.PI * 1046.5 * t) * Math.exp(-t * 10);
      } else {
        const dt = t - 0.16;
        val = Math.sin(2 * Math.PI * 1318.5 * dt) * Math.exp(-dt * 8);
      }
    }
    samples[i] = val * amp;
  }
  return buildWavDataUri(samples, sr);
}

function playWavFallback(soundType, volume) {
  try {
    if (typeof Audio === 'undefined' || typeof btoa === 'undefined') return;
    const uri = generateAlertWavUri(soundType, volume);
    const audio = new Audio(uri);
    audio.volume = Math.min(1, Math.max(0, volume));
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // Ignore playback errors in restricted environments
  }
}

/**
 * Unlock WebAudio and iOS Safari <audio> playback on a user gesture (e.g. timer start tap).
 * @returns {boolean}
 */
export function unlockTimerAudio() {
  let unlocked = false;
  try {
    const AudioCtx = getAudioContextClass();
    if (AudioCtx) {
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      unlocked = true;
    }
  } catch {
    // Ignore AudioContext init errors
  }

  if (!silentAudioUnlocked && typeof Audio !== 'undefined' && typeof btoa !== 'undefined') {
    try {
      const silentUri = buildWavDataUri(new Float32Array(8), 8000);
      const audio = new Audio(silentUri);
      audio.volume = 0;
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          audio.pause();
          silentAudioUnlocked = true;
        }).catch(() => {});
      } else {
        silentAudioUnlocked = true;
      }
      unlocked = true;
    } catch {
      // Ignore silent audio unlock errors
    }
  }

  return unlocked;
}

function scheduleTone(ctx, freq, startOffset, duration, peakGain) {
  const start = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, peakGain), start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

function playWebAudioAlert(ctx, soundType, volume) {
  const peak = Math.min(1, Math.max(0, volume)) * 0.45;
  if (soundType === 'bell') {
    scheduleTone(ctx, 880, 0, 0.65, peak);
    scheduleTone(ctx, 1760, 0, 0.35, peak * 0.25);
  } else if (soundType === 'pulse') {
    scheduleTone(ctx, 740, 0, 0.09, peak);
    scheduleTone(ctx, 740, 0.16, 0.09, peak);
    scheduleTone(ctx, 740, 0.32, 0.09, peak);
  } else {
    // 'chime': 2-note ascending C6 -> E6
    scheduleTone(ctx, 1046.5, 0, 0.3, peak);
    scheduleTone(ctx, 1318.51, 0.15, 0.42, peak);
  }
}

/**
 * Play the timer alert once using WebAudio (with tiny PCM WAV fallback) and vibrate.
 * @param {Partial<typeof DEFAULT_TIMER_SETTINGS>} [settingsOverride]
 */
export function playTimerAlertOnce(settingsOverride) {
  const settings = sanitizeSettings({
    ...loadTimerSettings(),
    ...(settingsOverride && typeof settingsOverride === 'object' ? settingsOverride : {}),
  });

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([250, 120, 250]);
    } catch {
      // Ignore vibration errors
    }
  }

  if (!settings.soundEnabled || settings.volume <= 0) {
    return;
  }

  try {
    const AudioCtx = getAudioContextClass();
    if (AudioCtx) {
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      if (audioCtx.state === 'running') {
        playWebAudioAlert(audioCtx, settings.soundType, settings.volume);
        return;
      }
    }
  } catch {
    // Fall through to WAV data-URI fallback
  }

  playWavFallback(settings.soundType, settings.volume);
}

/**
 * Stop the repeating alert loop immediately.
 */
export function stopRepeatingAlertLoop() {
  if (alertLoopId !== null) {
    clearInterval(alertLoopId);
    alertLoopId = null;
  }
  alertLoopCheck = null;
}

/**
 * Play alert immediately and repeat every 3000ms while onTickCheck() returns truthy.
 * Stops automatically when all finished timers are acknowledged.
 * @param {() => boolean} onTickCheck
 */
export function startRepeatingAlertLoop(onTickCheck) {
  stopRepeatingAlertLoop();
  alertLoopCheck = typeof onTickCheck === 'function' ? onTickCheck : () => true;

  if (!alertLoopCheck()) {
    stopRepeatingAlertLoop();
    return;
  }

  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    playTimerAlertOnce();
  }

  alertLoopId = setInterval(() => {
    if (!alertLoopCheck || !alertLoopCheck()) {
      stopRepeatingAlertLoop();
      return;
    }
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      playTimerAlertOnce();
    }
  }, ALERT_REPEAT_MS);
}

/**
 * Get the current Notification API permission state.
 * @returns {'granted'|'denied'|'default'|'unsupported'}
 */
export function getNotificationPermissionState() {
  return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
}

/**
 * Request Notification API permission if available.
 * @returns {Promise<'granted'|'denied'|'default'|'unsupported'>}
 */
export async function requestTimerNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'default';
  }
}

/**
 * Send a timer completion notification if permission is already granted.
 * Prefers ServiceWorkerRegistration.showNotification with fallback to new Notification.
 * @param {string} timerTitle
 * @param {string} bodyText
 */
export function sendTimerNotification(timerTitle, bodyText) {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  const title = timerTitle || 'טיימר הסתיים';
  const options = {
    body: bodyText || '',
    tag: 'myrecipes-cooking-timer',
    renotify: true,
  };

  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
    navigator.serviceWorker.ready
      .then((reg) => {
        if (reg && typeof reg.showNotification === 'function') {
          return reg.showNotification(title, options);
        }
        throw new Error('showNotification unavailable');
      })
      .catch(() => {
        try {
          // eslint-disable-next-line no-new
          new Notification(title, options);
        } catch {
          // Ignore notification fallback errors
        }
      });
    return;
  }

  try {
    // eslint-disable-next-line no-new
    new Notification(title, options);
  } catch {
    // Ignore notification errors
  }
}
