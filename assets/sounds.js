// Global Sound System - ZyroWin (Safe & Non-blocking)
// Lazy init: Audio created on first play(), no preload crashes
// Silent fails, safe state access, zero console errors

const soundsCache = {}; // Lazy cache
let hasInteracted = false;

function playSound(type) {
  // Safe state access - defaults to true if state not loaded
  if (!(state?.soundEnabled ?? true)) return;
  
  if (!soundsCache[type]) {
    // Lazy create Audio only on demand
    soundsCache[type] = new Audio(`assets/sounds/${type}.mp3`);
    const sound = soundsCache[type];
    sound.volume = getVolume(type);
    if (type === 'spin') sound.loop = true;
  }
  
  const sound = soundsCache[type];
  sound.currentTime = 0;
  
  if (!hasInteracted) hasInteracted = true;
  
  // Silent fail - no console spam
  sound.play().catch(() => {});
}

function stopSound(type) {
  const sound = soundsCache[type];
  if (sound) {
    sound.pause();
    sound.currentTime = 0;
  }
}

function vibrate(pattern = [100]) {
  if ('vibrate' in navigator && (state?.vibrateEnabled ?? true)) {
    navigator.vibrate(pattern);
  }
}

function playButtonSound() {
  playSound('click');
  vibrate([100]);
}

// Volume config (safe)
function getVolume(type) {
  const volumes = {
    click: 0.6,
    spin: 0.4,
    win: 0.8,
    lose: 0.5,
    jackpot: 1.0
  };
  return volumes[type] || 0.7;
}

// Preload optional - non-blocking, one-by-one
function preloadSounds() {
  ['click', 'win', 'lose'].forEach(type => {
    playSound(type); // Triggers lazy create
    soundsCache[type].load();
  });
}

// Auto-preload after interaction (safe)
document.addEventListener('click', preloadSounds, { once: true });

// Export functions (for inline scripts)
window.playSound = playSound;
window.stopSound = stopSound;
window.playButtonSound = playButtonSound;
window.vibrate = vibrate;

