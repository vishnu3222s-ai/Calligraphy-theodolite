const canvas = document.querySelector("#game-canvas");
const context = canvas.getContext("2d");
const backgroundCanvas = document.createElement("canvas");
const backgroundContext = backgroundCanvas.getContext("2d");

export const GameState = Object.freeze({
  MENU: "MENU",
  LEVEL_1: "LEVEL_1",
  LEVEL_2: "LEVEL_2",
  WIN: "WIN",
  LOSE: "LOSE",
});

export const LEVEL_DURATION_SECONDS = 180;
export const LEVEL_2_DURATION_SECONDS = 120;
export const CLEAN_PASS_BONUS_SECONDS = 1;
export const MAX_CLEAN_PASS_COMBO = 5;
const INK_SPILL_ACTIVE_SECONDS = 3;
const INK_SPILL_CYCLE_SECONDS = 9;
const INK_SPILL_BLOCK_THRESHOLD = 0.5;
const VIADUCT_DISSOLVE_SECONDS = 0.7;
const BRUSH_TRAIL_INTERVAL = 0.045;
const BRUSH_TRAIL_LIFETIME = 0.34;
const MAX_BRUSH_STROKES = 96;
const MAX_INK_SPLATTERS = 12;
const MAX_INK_DROPS = 96;
const BRUSH_AUDIO_INTERVAL_SECONDS = 0.18;
export let gameState = GameState.MENU;
export let deltaTime = 0;
export let cleanPassCount = 0;
export let comboMultiplier = 0;
export let remainingLevelTime = LEVEL_DURATION_SECONDS;

let previousFrameTime = null;
let activeScopeIndex = 0;
let chasmAnchorPairs = [];
let levelElapsedTime = 0;
let levelCleanPassCount = 0;
let bestComboMultiplier = 0;
let cleanPassBannerTime = 0;
let lastCleanPassMultiplier = 0;
let lastCleanPassBonus = 0;
let levelHazardTime = 0;
let spillBlockedBannerTime = 0;
let visualEffectsTime = 0;
let brushTrailCooldown = 0;
let brushAudioCooldown = 0;
let audioContext = null;
let audioResumePromise = null;
let brushNoiseBuffer = null;
let audioUnavailable = false;
let timerWarningThresholds = [];
let currentRoom = GameState.LEVEL_1;
let tutorialBridgeBuilt = false;
let tutorialHazardsActive = false;
let tutorialNoticeTime = 0;
const level2CrossedTargets = new Set();
const pressedKeys = new Set();
const solidifiedViaducts = new Set();
const dissolvingViaducts = new Map();
const brushStrokes = [];
const inkSplatters = [];
const inkDrops = [];
const viaductTraversal = {
  chasmIndex: null,
  direction: 0,
  hesitationTime: 0,
  clean: true,
};
const scopes = [
  { facing: 1, angle: -0.35, locked: false, aimPoint: null },
  { facing: -1, angle: -0.35, locked: false, aimPoint: null },
];
const player = {
  x: 0,
  y: 0,
  radius: 8,
  speed: 150,
  facing: 1,
  walkPhase: 0,
  moving: false,
  falling: false,
  fallTime: 0,
  lastSafeX: 0,
  lastSafeY: 0,
};
const CLEAN_LANE_TOLERANCE = 5.5;
const HESITATION_LIMIT = 0.2;

function initializeAudio() {
  if (!audioContext && !audioUnavailable) {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) {
      audioUnavailable = true;
      console.warn("Web Audio is unavailable; gameplay will continue without sound.");
      return null;
    }

    try {
      audioContext = new AudioContextConstructor();
    } catch (error) {
      audioUnavailable = true;
      console.error("Could not initialize Web Audio; gameplay will continue without sound.", error);
      return null;
    }
  }

  if (!audioContext) {
    return null;
  }

  if (audioContext.state !== "running" && !audioResumePromise) {
    try {
      audioResumePromise = audioContext.resume().then(
        () => {
          audioResumePromise = null;
        },
        (error) => {
          audioResumePromise = null;
          console.error("Could not resume Web Audio.", error);
        },
      );
    } catch (error) {
      audioResumePromise = null;
      console.error("Could not resume Web Audio.", error);
    }
  }

  return audioContext;
}

function withAudioContext(playSound) {
  const activeAudioContext = initializeAudio();
  if (!activeAudioContext) {
    return;
  }

  if (activeAudioContext.state === "running") {
    playSound(activeAudioContext);
  } else if (audioResumePromise) {
    audioResumePromise.then(() => {
      if (activeAudioContext.state === "running") {
        playSound(activeAudioContext);
      }
    });
  }
}

function playTone(frequency, duration, volume = 0.035, startOffset = 0, type = "sine") {
  withAudioContext((activeAudioContext) => {
    const startTime = activeAudioContext.currentTime + startOffset;
    const oscillator = activeAudioContext.createOscillator();
    const gain = activeAudioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    oscillator.connect(gain);
    gain.connect(activeAudioContext.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.01);
  });
}

function playScopeClick(locked) {
  playTone(locked ? 720 : 430, 0.075, 0.035, 0, "triangle");
}

function playBrushStrokeSound() {
  withAudioContext((activeAudioContext) => {
    if (!brushNoiseBuffer) {
      const sampleCount = Math.ceil(activeAudioContext.sampleRate * 0.1);
      brushNoiseBuffer = activeAudioContext.createBuffer(
        1,
        sampleCount,
        activeAudioContext.sampleRate,
      );
      const samples = brushNoiseBuffer.getChannelData(0);
      for (let index = 0; index < samples.length; index += 1) {
        samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length);
      }
    }

    const startTime = activeAudioContext.currentTime;
    const source = activeAudioContext.createBufferSource();
    const filter = activeAudioContext.createBiquadFilter();
    const gain = activeAudioContext.createGain();
    source.buffer = brushNoiseBuffer;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(650 + Math.random() * 450, startTime);
    filter.Q.setValueAtTime(0.9, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.028, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.09);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(activeAudioContext.destination);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start(startTime);
    source.stop(startTime + 0.1);
  });
}

function playComboChime(multiplier) {
  const note = 520 + multiplier * 65;
  playTone(note, 0.18, 0.04);
  playTone(note * 1.25, 0.16, 0.028, 0.075);
}

function playTimerWarning(secondsRemaining) {
  const frequency = secondsRemaining <= 5 ? 880 : secondsRemaining <= 10 ? 740 : 560;
  const noteCount = secondsRemaining <= 5 ? 3 : secondsRemaining <= 10 ? 2 : 1;
  for (let index = 0; index < noteCount; index += 1) {
    playTone(frequency, 0.1, 0.035, index * 0.13, "triangle");
  }
}

function isLevelState(state) {
  return state === GameState.LEVEL_1 || state === GameState.LEVEL_2;
}

function areInkSpillsEnabled() {
  return gameState === GameState.LEVEL_2
    || (gameState === GameState.LEVEL_1 && tutorialHazardsActive);
}

function clearVisualEffects() {
  brushStrokes.length = 0;
  inkSplatters.length = 0;
  inkDrops.length = 0;
  visualEffectsTime = 0;
  brushTrailCooldown = 0;
  brushAudioCooldown = 0;
}

function updateVisualEffects(elapsedSeconds) {
  visualEffectsTime += elapsedSeconds;
  brushTrailCooldown = Math.max(0, brushTrailCooldown - elapsedSeconds);
  brushAudioCooldown = Math.max(0, brushAudioCooldown - elapsedSeconds);

  for (let index = brushStrokes.length - 1; index >= 0; index -= 1) {
    const stroke = brushStrokes[index];
    stroke.age += elapsedSeconds;
    if (stroke.age >= stroke.lifetime) {
      brushStrokes.splice(index, 1);
    }
  }

  for (let index = inkSplatters.length - 1; index >= 0; index -= 1) {
    const splatter = inkSplatters[index];
    splatter.age += elapsedSeconds;
    if (splatter.age >= splatter.lifetime) {
      inkSplatters.splice(index, 1);
    }
  }

  for (let index = inkDrops.length - 1; index >= 0; index -= 1) {
    const drop = inkDrops[index];
    drop.age += elapsedSeconds;
    if (drop.age >= drop.lifetime) {
      inkDrops.splice(index, 1);
      continue;
    }

    drop.x += drop.velocityX * elapsedSeconds;
    drop.y += drop.velocityY * elapsedSeconds;
    drop.velocityX *= Math.exp(-2.8 * elapsedSeconds);
    drop.velocityY += 115 * elapsedSeconds;
  }
}

function emitBrushTrail(fromX, fromY, toX, toY) {
  const deltaX = toX - fromX;
  const deltaY = toY - fromY;
  const distance = Math.hypot(deltaX, deltaY);
  if (distance < 0.1 || brushTrailCooldown > 0) {
    return;
  }

  const directionX = deltaX / distance;
  const directionY = deltaY / distance;
  const normalX = -directionY;
  const normalY = directionX;
  const lateralOffset = (Math.random() - 0.5) * 5;
  const centerX = toX - directionX * (4 + Math.random() * 3) + normalX * lateralOffset;
  const centerY = toY - directionY * (4 + Math.random() * 3) + normalY * lateralOffset;
  const strokeLength = 8 + Math.random() * 6;
  const halfLength = strokeLength / 2;
  const bend = (Math.random() - 0.5) * 3;

  brushStrokes.push({
    startX: centerX - directionX * halfLength,
    startY: centerY - directionY * halfLength,
    controlX: centerX + normalX * bend,
    controlY: centerY + normalY * bend,
    endX: centerX + directionX * halfLength,
    endY: centerY + directionY * halfLength,
    width: 1.3 + Math.random() * 2.2,
    age: 0,
    lifetime: BRUSH_TRAIL_LIFETIME * (0.8 + Math.random() * 0.4),
  });
  if (brushStrokes.length > MAX_BRUSH_STROKES) {
    brushStrokes.splice(0, brushStrokes.length - MAX_BRUSH_STROKES);
  }
  brushTrailCooldown = BRUSH_TRAIL_INTERVAL;
  if (brushAudioCooldown <= 0) {
    playBrushStrokeSound();
    brushAudioCooldown = BRUSH_AUDIO_INTERVAL_SECONDS;
  }
}

function addInkSplat(x, y, scale = 1) {
  inkSplatters.push({
    x,
    y,
    age: 0,
    lifetime: 0.5,
    radius: 7 + scale * 5,
    shape: Math.random() * Math.PI * 2,
  });
  if (inkSplatters.length > MAX_INK_SPLATTERS) {
    inkSplatters.splice(0, inkSplatters.length - MAX_INK_SPLATTERS);
  }

  const dropCount = Math.round(7 + scale * 4);
  for (let index = 0; index < dropCount; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (24 + Math.random() * 68) * scale;
    inkDrops.push({
      x,
      y,
      velocityX: Math.cos(angle) * speed,
      velocityY: Math.sin(angle) * speed - 18,
      age: 0,
      lifetime: 0.35 + Math.random() * 0.3,
      size: 1.2 + Math.random() * 2.6,
      angle,
    });
  }
  if (inkDrops.length > MAX_INK_DROPS) {
    inkDrops.splice(0, inkDrops.length - MAX_INK_DROPS);
  }
}

function getInkSpillIntensity(chasmIndex) {
  if (!areInkSpillsEnabled()) {
    return 0;
  }

  const phase = (
    (levelHazardTime - chasmIndex * INK_SPILL_ACTIVE_SECONDS) % INK_SPILL_CYCLE_SECONDS
    + INK_SPILL_CYCLE_SECONDS
  ) % INK_SPILL_CYCLE_SECONDS;
  if (phase >= INK_SPILL_ACTIVE_SECONDS) {
    return 0;
  }

  return Math.sin((phase / INK_SPILL_ACTIVE_SECONDS) * Math.PI);
}

function isInkSpillBlocking(chasmIndex) {
  return getInkSpillIntensity(chasmIndex) >= INK_SPILL_BLOCK_THRESHOLD;
}

export function setGameState(nextState) {
  if (!Object.values(GameState).includes(nextState)) {
    throw new RangeError(`Unknown game state: ${nextState}`);
  }

  if (nextState === gameState) {
    return;
  }

  gameState = nextState;
  pressedKeys.clear();
  resetCleanPassCombo();
  cleanPassBannerTime = 0;
  spillBlockedBannerTime = 0;
  timerWarningThresholds = isLevelState(nextState)
    ? nextState === GameState.LEVEL_2 ? [20, 10, 5] : [10, 5]
    : [];

  if (isLevelState(nextState)) {
    clearVisualEffects();
    currentRoom = nextState;
    levelElapsedTime = 0;
    levelCleanPassCount = 0;
    bestComboMultiplier = 0;
    remainingLevelTime = nextState === GameState.LEVEL_2
      ? LEVEL_2_DURATION_SECONDS
      : LEVEL_DURATION_SECONDS;
    levelHazardTime = 0;
    solidifiedViaducts.clear();
    dissolvingViaducts.clear();
    level2CrossedTargets.clear();
    tutorialBridgeBuilt = false;
    tutorialHazardsActive = false;
    tutorialNoticeTime = 0;
    resizeCanvas();
  } else if (nextState === GameState.MENU) {
    clearVisualEffects();
    currentRoom = GameState.LEVEL_1;
    solidifiedViaducts.clear();
    dissolvingViaducts.clear();
    level2CrossedTargets.clear();
    tutorialBridgeBuilt = false;
    tutorialHazardsActive = false;
    tutorialNoticeTime = 0;
    resizeCanvas();
  }
}

function createRandom(seed) {
  let value = seed;

  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296;
    return value / 4294967296;
  };
}

function drawChasm(target, centerX, top, bottom, width, random) {
  const leftEdge = [];
  const rightEdge = [];
  const step = 32;

  for (let y = top; y <= bottom + step; y += step) {
    const center = centerX + (random() - 0.5) * width * 0.8;
    const halfWidth = width * (0.34 + random() * 0.16);
    leftEdge.push({ x: center - halfWidth, y: Math.min(y, bottom) });
    rightEdge.push({ x: center + halfWidth, y: Math.min(y, bottom) });
  }

  target.save();
  target.shadowColor = "rgba(58, 35, 18, 0.55)";
  target.shadowBlur = 12;
  target.beginPath();
  target.moveTo(leftEdge[0].x, leftEdge[0].y);
  leftEdge.slice(1).forEach(({ x, y }) => target.lineTo(x, y));
  rightEdge.slice().reverse().forEach(({ x, y }) => target.lineTo(x, y));
  target.closePath();

  const depth = target.createLinearGradient(centerX - width, 0, centerX + width, 0);
  depth.addColorStop(0, "#49321f");
  depth.addColorStop(0.28, "#211810");
  depth.addColorStop(0.72, "#100d0b");
  depth.addColorStop(1, "#3d2919");
  target.fillStyle = depth;
  target.fill();
  target.shadowBlur = 0;
  target.lineWidth = 1.5;
  target.strokeStyle = "rgba(82, 54, 29, 0.8)";
  target.stroke();

  target.beginPath();
  target.moveTo(leftEdge[0].x + 2, leftEdge[0].y);
  leftEdge.slice(1).forEach(({ x, y }) => target.lineTo(x + 2, y));
  target.strokeStyle = "rgba(247, 224, 172, 0.48)";
  target.lineWidth = 1;
  target.stroke();
  target.restore();

  const targetY = (top + bottom) / 2;
  const middleIndex = leftEdge.reduce(
    (nearest, edge, index) => (
      Math.abs(edge.y - targetY) < Math.abs(leftEdge[nearest].y - targetY) ? index : nearest
    ),
    0,
  );
  const leftBank = leftEdge[middleIndex];
  const rightBank = rightEdge[middleIndex];
  const bankOffset = 9;
  return {
    left: { x: leftBank.x - bankOffset, y: leftBank.y },
    right: { x: rightBank.x + bankOffset, y: rightBank.y },
    leftEdge,
    rightEdge,
    top,
    bottom,
  };
}

function drawParchment(width, height) {
  const target = backgroundContext;
  const random = createRandom(28473);
  const inset = Math.min(42, Math.max(16, Math.min(width, height) * 0.035));

  backgroundCanvas.width = Math.max(1, Math.ceil(width));
  backgroundCanvas.height = Math.max(1, Math.ceil(height));

  const paper = target.createLinearGradient(0, 0, width, height);
  paper.addColorStop(0, "#c8a874");
  paper.addColorStop(0.28, "#e7d2a2");
  paper.addColorStop(0.68, "#dfc58e");
  paper.addColorStop(1, "#b99560");
  target.fillStyle = paper;
  target.fillRect(0, 0, width, height);

  const glow = target.createRadialGradient(
    width * 0.48,
    height * 0.42,
    0,
    width * 0.48,
    height * 0.42,
    Math.max(width, height) * 0.72,
  );
  glow.addColorStop(0, "rgba(255, 246, 212, 0.38)");
  glow.addColorStop(1, "rgba(91, 56, 27, 0.16)");
  target.fillStyle = glow;
  target.fillRect(0, 0, width, height);

  const fiberCount = Math.floor((width * height) / 2800);
  for (let i = 0; i < fiberCount; i += 1) {
    const x = random() * width;
    const y = random() * height;
    const length = 3 + random() * 24;
    target.beginPath();
    target.moveTo(x, y);
    target.lineTo(x + length, y + (random() - 0.5) * 2);
    target.strokeStyle = random() > 0.5
      ? "rgba(117, 78, 39, 0.09)"
      : "rgba(255, 248, 218, 0.18)";
    target.lineWidth = 0.5 + random() * 0.6;
    target.stroke();
  }

  const chasmWidth = Math.max(20, Math.min(48, width * 0.035));
  chasmAnchorPairs = currentRoom === GameState.LEVEL_1
    ? [
      drawChasm(target, width * 0.5, height * 0.28, height * 0.72, chasmWidth * 0.8, random),
    ]
    : [
      drawChasm(target, width * 0.35, height * 0.12, height * 0.48, chasmWidth, random),
      drawChasm(target, width * 0.65, height * 0.52, height * 0.88, chasmWidth * 0.9, random),
    ];

  const roll = target.createLinearGradient(0, 0, 0, inset * 1.4);
  roll.addColorStop(0, "rgba(94, 59, 29, 0.28)");
  roll.addColorStop(0.35, "rgba(245, 224, 177, 0.32)");
  roll.addColorStop(1, "rgba(113, 75, 38, 0)");
  target.fillStyle = roll;
  target.fillRect(0, 0, width, inset * 1.4);
  target.save();
  target.translate(0, height);
  target.scale(1, -1);
  target.fillRect(0, 0, width, inset * 1.4);
  target.restore();

  target.strokeStyle = "rgba(89, 58, 31, 0.72)";
  target.lineWidth = 2;
  target.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
  target.strokeStyle = "rgba(255, 241, 199, 0.72)";
  target.lineWidth = 1;
  target.strokeRect(inset + 5, inset + 5, width - (inset + 5) * 2, height - (inset + 5) * 2);
}

function drawTheodolite(target, anchorX, anchorY, facing, scale, scope, active) {
  target.save();
  target.translate(anchorX, anchorY);
  target.scale(facing * scale, scale);
  target.lineCap = "round";
  target.lineJoin = "round";

  target.beginPath();
  target.moveTo(2, 0);
  target.lineTo(22, 8);
  target.lineTo(29, 8);
  target.strokeStyle = "#49321f";
  target.lineWidth = 6;
  target.stroke();
  target.strokeStyle = "#d3ae71";
  target.lineWidth = 2;
  target.stroke();

  target.beginPath();
  target.arc(2, 0, 9, 0, Math.PI * 2);
  target.fillStyle = "#c29a61";
  target.fill();
  target.strokeStyle = scope.locked ? "#8b3f2d" : active ? "#80521c" : "#392719";
  target.lineWidth = 2;
  target.stroke();
  target.beginPath();
  target.arc(2, 0, 3, 0, Math.PI * 2);
  target.fillStyle = scope.locked ? "#8b3f2d" : active ? "#f0c46d" : "#342419";
  target.fill();

  target.beginPath();
  target.moveTo(44, 13);
  target.lineTo(23, 50);
  target.moveTo(44, 13);
  target.lineTo(67, 50);
  target.moveTo(44, 13);
  target.lineTo(44, 54);
  target.strokeStyle = "#382719";
  target.lineWidth = 5;
  target.stroke();
  target.strokeStyle = "#bd9257";
  target.lineWidth = 1.5;
  target.stroke();

  target.beginPath();
  target.moveTo(22, 51);
  target.lineTo(29, 51);
  target.moveTo(64, 51);
  target.lineTo(71, 51);
  target.moveTo(40, 55);
  target.lineTo(48, 55);
  target.strokeStyle = "#392719";
  target.lineWidth = 3;
  target.stroke();

  target.beginPath();
  target.arc(44, 0, 24, 0, Math.PI * 2);
  target.fillStyle = "rgba(227, 203, 157, 0.88)";
  target.fill();
  target.strokeStyle = scope.locked ? "#8b3f2d" : active ? "#80521c" : "#382719";
  target.lineWidth = active || scope.locked ? 3 : 2.5;
  target.stroke();
  target.beginPath();
  target.arc(44, 0, 19, 0, Math.PI * 2);
  target.strokeStyle = "rgba(104, 70, 38, 0.85)";
  target.lineWidth = 1;
  target.stroke();

  for (let tick = 0; tick < 36; tick += 1) {
    const angle = (tick / 36) * Math.PI * 2;
    const major = tick % 3 === 0;
    const outerRadius = 22;
    const innerRadius = major ? 16 : 19;
    target.beginPath();
    target.moveTo(44 + Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius);
    target.lineTo(44 + Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius);
    target.strokeStyle = "#604126";
    target.lineWidth = major ? 1.4 : 0.8;
    target.stroke();
  }

  target.save();
  target.translate(44, 0);
  target.rotate(scope.angle);
  target.beginPath();
  target.moveTo(-16, 0);
  target.lineTo(31, 0);
  target.strokeStyle = "#382719";
  target.lineWidth = 14;
  target.stroke();
  target.strokeStyle = "#c39a5e";
  target.lineWidth = 9;
  target.stroke();
  target.beginPath();
  target.moveTo(-12, 0);
  target.lineTo(27, 0);
  target.strokeStyle = "#e0bd7e";
  target.lineWidth = 1.5;
  target.stroke();

  target.beginPath();
  target.arc(32, 0, 8, 0, Math.PI * 2);
  target.fillStyle = "#bd9257";
  target.fill();
  target.strokeStyle = "#382719";
  target.lineWidth = 2;
  target.stroke();
  target.beginPath();
  target.arc(32, 0, 4, 0, Math.PI * 2);
  target.fillStyle = "#30241a";
  target.fill();

  target.beginPath();
  target.arc(-16, 0, 6, 0, Math.PI * 2);
  target.fillStyle = "#d2aa6b";
  target.fill();
  target.strokeStyle = "#382719";
  target.lineWidth = 2;
  target.stroke();
  target.restore();

  target.beginPath();
  target.moveTo(44, 21);
  target.lineTo(44, 31);
  target.moveTo(39, 27);
  target.lineTo(49, 27);
  target.arc(44, 27, 4, 0, Math.PI * 2);
  target.strokeStyle = "#382719";
  target.lineWidth = 2;
  target.stroke();

  if (scope.locked) {
    target.beginPath();
    target.moveTo(41, 36);
    target.lineTo(41, 33);
    target.arc(44, 33, 3, Math.PI, 0);
    target.lineTo(47, 36);
    target.strokeStyle = "#8b3f2d";
    target.lineWidth = 2;
    target.stroke();
    target.fillStyle = "#8b3f2d";
    target.fillRect(40, 36, 8, 7);
  }

  target.restore();
}

function getRigLayout(width, height) {
  const inset = Math.min(42, Math.max(16, Math.min(width, height) * 0.035));
  const scale = Math.min(1.2, Math.max(0.65, Math.min(width, height) / 600));

  return [
    { x: inset + 10, y: height * 0.52, scale },
    { x: width - inset - 10, y: height * 0.52, scale },
  ];
}

function aimScopeAt(index, clientX, clientY) {
  const bounds = canvas.getBoundingClientRect();
  const pointX = clientX - bounds.left;
  const pointY = clientY - bounds.top;
  setScopeAimPoint(index, pointX, pointY);
}

function setScopeAimPoint(index, pointX, pointY) {
  const bounds = canvas.getBoundingClientRect();
  const scope = scopes[index];
  const rig = getRigLayout(bounds.width, bounds.height)[index];
  const pivotX = rig.x + scope.facing * 44 * rig.scale;
  const pivotY = rig.y;
  const localX = (pointX - pivotX) / (scope.facing * rig.scale);
  const localY = (pointY - pivotY) / rig.scale;

  scope.angle = Math.atan2(localY, localX);
  scope.aimPoint = { x: pointX, y: pointY };
}

function findNearestAnchor(x, y, scopeIndex) {
  let nearest = null;

  chasmAnchorPairs.forEach((pair, chasmIndex) => {
    const anchors = scopeIndex === undefined
      ? [{ point: pair.left, scopeIndex: 0 }, { point: pair.right, scopeIndex: 1 }]
      : [{ point: scopeIndex === 0 ? pair.left : pair.right, scopeIndex }];

    anchors.forEach(({ point, scopeIndex: anchorScopeIndex }) => {
      const distance = Math.hypot(point.x - x, point.y - y);
      if (!nearest || distance < nearest.distance) {
        nearest = { point, scopeIndex: anchorScopeIndex, chasmIndex, distance };
      }
    });
  });

  return nearest;
}

function trySolidifyViaduct() {
  const leftScope = scopes[0];
  const rightScope = scopes[1];
  if (!leftScope.locked || !rightScope.locked || !leftScope.aimPoint || !rightScope.aimPoint) {
    return;
  }

  const leftHit = findNearestAnchor(leftScope.aimPoint.x, leftScope.aimPoint.y, 0);
  const rightHit = findNearestAnchor(rightScope.aimPoint.x, rightScope.aimPoint.y, 1);
  const snapDistance = 16;

  if (
    leftHit
    && rightHit
    && leftHit.distance <= snapDistance
    && rightHit.distance <= snapDistance
    && leftHit.chasmIndex === rightHit.chasmIndex
    && Math.abs(leftHit.point.y - rightHit.point.y) <= 2
  ) {
    if (isInkSpillBlocking(leftHit.chasmIndex)) {
      spillBlockedBannerTime = 2;
      return;
    }

    solidifiedViaducts.add(leftHit.chasmIndex);
    dissolvingViaducts.delete(leftHit.chasmIndex);
    if (gameState === GameState.LEVEL_1) {
      tutorialBridgeBuilt = true;
    }
  }
}

function toggleScopeLock(index) {
  const scope = scopes[index];
  scope.locked = !scope.locked;
  playScopeClick(scope.locked);
  pressedKeys.clear();

  if (scope.locked && scope.aimPoint) {
    const anchor = findNearestAnchor(scope.aimPoint.x, scope.aimPoint.y, index);
    if (anchor && anchor.distance <= 16) {
      setScopeAimPoint(index, anchor.point.x, anchor.point.y);
    }
    trySolidifyViaduct();
  }
}

function handleKeyDown(event) {
  initializeAudio();

  if (event.code === "Escape" && gameState !== GameState.MENU) {
    event.preventDefault();
    setGameState(GameState.MENU);
    return;
  }

  if (event.code === "Enter" && gameState === GameState.WIN) {
    event.preventDefault();
    if (!event.repeat) {
      setGameState(GameState.MENU);
    }
    return;
  }

  if (
    (event.code === "Digit2" || event.code === "Numpad2")
    && gameState === GameState.MENU
  ) {
    event.preventDefault();
    if (!event.repeat) {
      setGameState(GameState.LEVEL_2);
    }
    return;
  }

  if (
    (event.code === "KeyR" || event.code === "Space")
    && (gameState === GameState.WIN || gameState === GameState.LOSE)
  ) {
    event.preventDefault();
    if (!event.repeat) {
      setGameState(currentRoom);
    }
    return;
  }

  if (event.code === "Enter" && (gameState === GameState.MENU || gameState === GameState.LOSE)) {
    event.preventDefault();
    if (!event.repeat) {
      setGameState(
        gameState === GameState.LOSE && currentRoom === GameState.LEVEL_2
          ? GameState.LEVEL_2
          : GameState.LEVEL_1,
      );
    }
    return;
  }

  if (!isLevelState(gameState)) {
    return;
  }

  if (event.code === "Tab") {
    event.preventDefault();
    activeScopeIndex = (activeScopeIndex + 1) % scopes.length;
    return;
  }

  if (event.code === "Space") {
    event.preventDefault();
    if (!event.repeat) {
      toggleScopeLock(activeScopeIndex);
    }
    return;
  }

  if (["ArrowLeft", "ArrowRight", "KeyQ", "KeyE", "KeyW", "KeyA", "KeyS", "KeyD"].includes(event.code)) {
    event.preventDefault();
    pressedKeys.add(event.code);
  }
}

function updateScopes(elapsedSeconds) {
  const scope = scopes[activeScopeIndex];
  if (scope.locked) {
    return;
  }

  const turnLeft = pressedKeys.has("ArrowLeft") || pressedKeys.has("KeyQ");
  const turnRight = pressedKeys.has("ArrowRight") || pressedKeys.has("KeyE");
  const direction = Number(turnRight) - Number(turnLeft);
  if (direction !== 0) {
    scope.angle += direction * elapsedSeconds * 1.5;
    scope.aimPoint = null;
  }
}

function getChasmEdgesAtY(chasm, y) {
  const leftEdge = chasm.leftEdge;
  const rightEdge = chasm.rightEdge;

  for (let index = 1; index < leftEdge.length; index += 1) {
    if (y <= leftEdge[index].y) {
      const previousY = leftEdge[index - 1].y;
      const segmentLength = leftEdge[index].y - previousY;
      const fraction = segmentLength === 0 ? 0 : (y - previousY) / segmentLength;
      return {
        left: leftEdge[index - 1].x + (leftEdge[index].x - leftEdge[index - 1].x) * fraction,
        right: rightEdge[index - 1].x + (rightEdge[index].x - rightEdge[index - 1].x) * fraction,
      };
    }
  }

  const lastIndex = leftEdge.length - 1;
  return { left: leftEdge[lastIndex].x, right: rightEdge[lastIndex].x };
}

function isPlayerPositionInBounds(x, y, width, height) {
  const inset = Math.min(42, Math.max(16, Math.min(width, height) * 0.035));
  return x >= inset + player.radius
    && x <= width - inset - player.radius
    && y >= inset + player.radius
    && y <= height - inset - player.radius;
}

function hasChasmSupport(x, y) {
  for (let index = 0; index < chasmAnchorPairs.length; index += 1) {
    const chasm = chasmAnchorPairs[index];
    if (y + player.radius < chasm.top || y - player.radius > chasm.bottom) {
      continue;
    }

    const sampleY = Math.max(chasm.top, Math.min(chasm.bottom, y));
    const edges = getChasmEdgesAtY(chasm, sampleY);
    const overlapsGap = x + player.radius > edges.left && x - player.radius < edges.right;
    const onViaduct = solidifiedViaducts.has(index)
      && Math.abs(y - chasm.left.y) <= 6;

    if (overlapsGap && !onViaduct) {
      return false;
    }
  }

  return true;
}

function isPlayerOverChasm(chasmIndex, x, y) {
  const chasm = chasmAnchorPairs[chasmIndex];
  if (!chasm || y + player.radius < chasm.top || y - player.radius > chasm.bottom) {
    return false;
  }

  const sampleY = Math.max(chasm.top, Math.min(chasm.bottom, y));
  const edges = getChasmEdgesAtY(chasm, sampleY);
  return x + player.radius > edges.left && x - player.radius < edges.right;
}

function updateInkSpills(elapsedSeconds) {
  if (!areInkSpillsEnabled()) {
    return;
  }

  levelHazardTime += elapsedSeconds;

  chasmAnchorPairs.forEach((_, chasmIndex) => {
    if (
      solidifiedViaducts.has(chasmIndex)
      && isInkSpillBlocking(chasmIndex)
      && !dissolvingViaducts.has(chasmIndex)
    ) {
      dissolvingViaducts.set(chasmIndex, VIADUCT_DISSOLVE_SECONDS);
      const pair = chasmAnchorPairs[chasmIndex];
      addInkSplat(
        (pair.left.x + pair.right.x) / 2,
        (pair.left.y + pair.right.y) / 2,
        1.15,
      );
    }
  });

  dissolvingViaducts.forEach((remainingTime, chasmIndex) => {
    const timeLeft = remainingTime - elapsedSeconds;
    if (timeLeft > 0) {
      dissolvingViaducts.set(chasmIndex, timeLeft);
      return;
    }

    dissolvingViaducts.delete(chasmIndex);
    solidifiedViaducts.delete(chasmIndex);
    if (viaductTraversal.chasmIndex === chasmIndex) {
      resetCleanPassCombo();
      resetViaductTraversal();
    }

    if (!player.falling && isPlayerOverChasm(chasmIndex, player.x, player.y)) {
      const pair = chasmAnchorPairs[chasmIndex];
      const midpoint = (pair.left.x + pair.right.x) / 2;
      player.lastSafeX = player.x < midpoint
        ? pair.left.x - player.radius - 1
        : pair.right.x + player.radius + 1;
      player.lastSafeY = player.y;
      beginPlayerFall(player.x, player.y);
    }
  });
}

function beginPlayerFall(x, y) {
  player.x = x;
  player.y = y;
  addInkSplat(x, y, 0.9);
  player.falling = true;
  player.fallTime = 0;
  player.moving = false;
  pressedKeys.clear();
  resetCleanPassCombo();
  resetViaductTraversal();
}

function resetCleanPassCombo() {
  comboMultiplier = 0;
}

function resetViaductTraversal() {
  viaductTraversal.chasmIndex = null;
  viaductTraversal.direction = 0;
  viaductTraversal.hesitationTime = 0;
  viaductTraversal.clean = true;
}

function trackViaductTraversal(previousX, previousY, elapsedSeconds) {
  const movement = player.x - previousX;
  const direction = Math.sign(movement);

  if (viaductTraversal.chasmIndex === null) {
    if (direction === 0) {
      return;
    }

    solidifiedViaducts.forEach((chasmIndex) => {
      if (viaductTraversal.chasmIndex !== null) {
        return;
      }

      const pair = chasmAnchorPairs[chasmIndex];
      const enteredFromLeft = direction > 0 && previousX < pair.left.x && player.x >= pair.left.x;
      const enteredFromRight = direction < 0 && previousX > pair.right.x && player.x <= pair.right.x;
      if (
        (enteredFromLeft || enteredFromRight)
        && Math.abs(previousY - pair.left.y) <= CLEAN_LANE_TOLERANCE
      ) {
        viaductTraversal.chasmIndex = chasmIndex;
        viaductTraversal.direction = direction;
        viaductTraversal.hesitationTime = 0;
        viaductTraversal.clean = Math.abs(pair.left.y - pair.right.y) <= 2;
      }
    });
  }

  if (viaductTraversal.chasmIndex === null) {
    return;
  }

  const pair = chasmAnchorPairs[viaductTraversal.chasmIndex];
  if (Math.abs(player.y - pair.left.y) > CLEAN_LANE_TOLERANCE) {
    viaductTraversal.clean = false;
  }

  if (direction === 0) {
    viaductTraversal.hesitationTime += elapsedSeconds;
    if (viaductTraversal.hesitationTime > HESITATION_LIMIT) {
      viaductTraversal.clean = false;
    }
  } else if (direction === viaductTraversal.direction) {
    viaductTraversal.hesitationTime = 0;
  } else {
    viaductTraversal.clean = false;
  }

  if (!viaductTraversal.clean) {
    resetCleanPassCombo();
  }

  const crossedBridge = viaductTraversal.direction > 0
    ? player.x >= pair.right.x + player.radius
    : player.x <= pair.left.x - player.radius;
  if (crossedBridge) {
    let level2Complete = false;
    if (gameState === GameState.LEVEL_2) {
      level2CrossedTargets.add(viaductTraversal.chasmIndex);
      level2Complete = level2CrossedTargets.size === 2;
    }

    if (gameState === GameState.LEVEL_1 && !tutorialHazardsActive) {
      tutorialHazardsActive = true;
      levelHazardTime = 0;
      tutorialNoticeTime = 3;
    }

    if (viaductTraversal.clean && Math.abs(pair.left.y - pair.right.y) <= 2) {
      comboMultiplier = Math.min(comboMultiplier + 1, MAX_CLEAN_PASS_COMBO);
      bestComboMultiplier = Math.max(bestComboMultiplier, comboMultiplier);
      playComboChime(comboMultiplier);
      lastCleanPassMultiplier = comboMultiplier;
      lastCleanPassBonus = CLEAN_PASS_BONUS_SECONDS * comboMultiplier;
      remainingLevelTime += lastCleanPassBonus;
      cleanPassCount += 1;
      levelCleanPassCount += 1;
      cleanPassBannerTime = 4;
    } else {
      resetCleanPassCombo();
    }
    resetViaductTraversal();
    if (level2Complete) {
      setGameState(GameState.WIN);
    }
    return;
  }

  const returnedToEntrySide = viaductTraversal.direction > 0
    ? player.x < pair.left.x - player.radius
    : player.x > pair.right.x + player.radius;
  if (returnedToEntrySide) {
    resetCleanPassCombo();
    resetViaductTraversal();
  }
}

function updatePlayer(elapsedSeconds, width, height) {
  if (player.falling) {
    player.fallTime += elapsedSeconds;
    if (player.fallTime >= 0.85) {
      player.x = player.lastSafeX;
      player.y = player.lastSafeY;
      addInkSplat(player.x, player.y, 0.65);
      player.falling = false;
      player.fallTime = 0;
    }
    return;
  }

  const horizontal = Number(pressedKeys.has("KeyD")) - Number(pressedKeys.has("KeyA"));
  const vertical = Number(pressedKeys.has("KeyS")) - Number(pressedKeys.has("KeyW"));
  const length = Math.hypot(horizontal, vertical);
  player.moving = length > 0;
  const previousX = player.x;
  const previousY = player.y;

  if (length === 0) {
    trackViaductTraversal(previousX, previousY, elapsedSeconds);
    return;
  }

  const moveX = horizontal / length * player.speed * elapsedSeconds;
  const moveY = vertical / length * player.speed * elapsedSeconds;
  if (horizontal !== 0) {
    player.facing = Math.sign(horizontal);
  }

  const nextX = player.x + moveX;
  if (isPlayerPositionInBounds(nextX, player.y, width, height)) {
    if (!hasChasmSupport(nextX, player.y)) {
      beginPlayerFall(nextX, player.y);
      return;
    }
    player.x = nextX;
  }

  const nextY = player.y + moveY;
  if (isPlayerPositionInBounds(player.x, nextY, width, height)) {
    if (!hasChasmSupport(player.x, nextY)) {
      beginPlayerFall(player.x, nextY);
      return;
    }
    player.y = nextY;
  }
  player.walkPhase += elapsedSeconds * 12;
  player.lastSafeX = player.x;
  player.lastSafeY = player.y;
  emitBrushTrail(previousX, previousY, player.x, player.y);
  trackViaductTraversal(previousX, previousY, elapsedSeconds);
}

function drawSightline(target, scope, rig, width, height) {
  const directionX = scope.facing * Math.cos(scope.angle);
  const directionY = Math.sin(scope.angle);
  const lensX = rig.x + scope.facing * (44 + 32 * Math.cos(scope.angle)) * rig.scale;
  const lensY = rig.y + 32 * Math.sin(scope.angle) * rig.scale;
  const startX = lensX + directionX * 9 * rig.scale;
  const startY = lensY + directionY * 9 * rig.scale;
  let endX;
  let endY;

  if (scope.aimPoint) {
    endX = scope.aimPoint.x;
    endY = scope.aimPoint.y;
  } else {
    const inset = Math.min(42, Math.max(16, Math.min(width, height) * 0.035)) + 4;
    const distances = [];

    if (directionX > 0) distances.push((width - inset - startX) / directionX);
    if (directionX < 0) distances.push((inset - startX) / directionX);
    if (directionY > 0) distances.push((height - inset - startY) / directionY);
    if (directionY < 0) distances.push((inset - startY) / directionY);

    const intersections = distances.filter((value) => value > 0);
    const distance = intersections.length > 0 ? Math.min(...intersections) : 0;
    endX = startX + directionX * distance;
    endY = startY + directionY * distance;
  }

  target.save();
  target.setLineDash([2, 6]);
  target.lineWidth = 1;
  target.strokeStyle = "rgba(60, 42, 27, 0.38)";
  target.beginPath();
  target.moveTo(startX, startY);
  target.lineTo(endX, endY);
  target.stroke();
  target.setLineDash([]);

  target.beginPath();
  target.arc(endX, endY, 8, 0, Math.PI * 2);
  target.moveTo(endX - 13, endY);
  target.lineTo(endX - 9, endY);
  target.moveTo(endX + 9, endY);
  target.lineTo(endX + 13, endY);
  target.moveTo(endX, endY - 13);
  target.lineTo(endX, endY - 9);
  target.moveTo(endX, endY + 9);
  target.lineTo(endX, endY + 13);
  target.strokeStyle = "rgba(65, 43, 26, 0.7)";
  target.lineWidth = 1.2;
  target.stroke();
  target.beginPath();
  target.arc(endX, endY, 2, 0, Math.PI * 2);
  target.fillStyle = "rgba(65, 43, 26, 0.72)";
  target.fill();
  target.restore();
}

function drawAnchorPoints(target) {
  chasmAnchorPairs.forEach((pair, chasmIndex) => {
    [pair.left, pair.right].forEach((point) => {
      target.beginPath();
      target.arc(point.x, point.y, 5, 0, Math.PI * 2);
      target.fillStyle = solidifiedViaducts.has(chasmIndex) ? "#e5bd70" : "#dfc695";
      target.fill();
      target.strokeStyle = "#513a24";
      target.lineWidth = 1.5;
      target.stroke();
      target.beginPath();
      target.arc(point.x, point.y, 1.5, 0, Math.PI * 2);
      target.fillStyle = "#513a24";
      target.fill();
    });
  });
}

function drawViaducts(target) {
  solidifiedViaducts.forEach((chasmIndex) => {
    const pair = chasmAnchorPairs[chasmIndex];
    if (!pair) {
      return;
    }

    const dissolveTime = dissolvingViaducts.get(chasmIndex);
    const dissolveAlpha = dissolveTime === undefined
      ? 1
      : dissolveTime / VIADUCT_DISSOLVE_SECONDS;
    target.save();
    target.globalAlpha = dissolveAlpha;
    target.lineCap = "round";
    target.shadowColor = "rgba(37, 24, 16, 0.45)";
    target.shadowBlur = 6;
    target.beginPath();
    target.moveTo(pair.left.x, pair.left.y);
    target.lineTo(pair.right.x, pair.right.y);
    target.strokeStyle = "#2c1e16";
    target.lineWidth = 12;
    target.stroke();
    target.shadowBlur = 0;
    target.strokeStyle = "#9c6e3c";
    target.lineWidth = 8;
    target.stroke();
    target.strokeStyle = "#e2bd78";
    target.lineWidth = 2;
    target.stroke();
    const pulse = 0.5 + 0.5 * Math.sin(visualEffectsTime * Math.PI * 2 / 1.8);
    target.globalAlpha = dissolveAlpha * (0.25 + pulse * 0.55);
    target.shadowColor = "rgba(255, 195, 91, 0.95)";
    target.shadowBlur = 7 + pulse * 10;
    target.strokeStyle = "#ffe6a3";
    target.lineWidth = 3.5;
    target.stroke();
    target.shadowBlur = 3 + pulse * 3;
    target.strokeStyle = "#fff4d0";
    target.lineWidth = 1.2;
    target.stroke();
    target.restore();
  });
}

function drawInkSpills(target) {
  chasmAnchorPairs.forEach((pair, chasmIndex) => {
    const intensity = getInkSpillIntensity(chasmIndex);
    if (intensity <= 0.02) {
      return;
    }

    const centerX = (pair.left.x + pair.right.x) / 2;
    const centerY = (pair.left.y + pair.right.y) / 2;
    const halfSpan = Math.abs(pair.right.x - pair.left.x) / 2;
    const radiusX = 5 + (halfSpan + 13) * intensity;
    const radiusY = 4 + 12 * intensity;

    target.save();
    target.globalAlpha = 0.5 + intensity * 0.45;
    target.shadowColor = "rgba(22, 12, 8, 0.72)";
    target.shadowBlur = 7 + intensity * 5;
    target.beginPath();
    target.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
    const ink = target.createRadialGradient(
      centerX - radiusX * 0.2,
      centerY - radiusY * 0.3,
      1,
      centerX,
      centerY,
      radiusX,
    );
    ink.addColorStop(0, "#17110e");
    ink.addColorStop(0.72, "#302018");
    ink.addColorStop(1, "rgba(48, 32, 24, 0.12)");
    target.fillStyle = ink;
    target.fill();
    target.shadowBlur = 0;

    for (let lobeIndex = 0; lobeIndex < 5; lobeIndex += 1) {
      const angle = levelHazardTime * 0.8 + lobeIndex * (Math.PI * 2 / 5);
      const lobeX = centerX + Math.cos(angle) * radiusX * 0.72;
      const lobeY = centerY + Math.sin(angle) * radiusY * 0.72;
      target.beginPath();
      target.arc(lobeX, lobeY, 1.5 + intensity * 2, 0, Math.PI * 2);
      target.fillStyle = "#241812";
      target.fill();
    }
    target.restore();
  });
}

function drawSpillBlockedBanner(target, width) {
  if (spillBlockedBannerTime <= 0) {
    return;
  }

  target.save();
  target.globalAlpha = Math.min(1, spillBlockedBannerTime / 0.25);
  target.fillStyle = "rgba(235, 218, 180, 0.96)";
  target.fillRect(width / 2 - 122, 164, 244, 34);
  target.strokeStyle = "#73512d";
  target.lineWidth = 1.5;
  target.strokeRect(width / 2 - 122, 164, 244, 34);
  target.textAlign = "center";
  target.textBaseline = "middle";
  target.font = "bold 14px Georgia, serif";
  target.fillStyle = "#51351f";
  target.fillText("INK SPILL - VIADUCT BLOCKED", width / 2, 181);
  target.restore();
}

function drawTutorialPrompt(target, width) {
  if (gameState !== GameState.LEVEL_1 && gameState !== GameState.LEVEL_2) {
    return;
  }

  let title;
  let instruction;
  let detail;
  if (gameState === GameState.LEVEL_2) {
    title = "LEVEL 2: SPLIT LANES";
    instruction = `Cross both viaduct targets: ${level2CrossedTargets.size}/2`;
    detail = "Spills cycle immediately; build and cross both bridges.";
  } else if (tutorialHazardsActive && tutorialNoticeTime > 0) {
    title = "TUTORIAL COMPLETE";
    instruction = "Ink spills are now cycling across the chasm.";
    detail = "Wait for a spill to pass before rebuilding a viaduct.";
  } else if (!tutorialBridgeBuilt) {
    title = "LEVEL 1: ALIGN THEODOLITES";
    instruction = "Click matching anchor rings to lock both scopes.";
    detail = "A viaduct forms when both sights meet one chasm.";
  } else if (!tutorialHazardsActive) {
    title = "FIRST VIADUCT BUILT";
    instruction = "Move the runner across with A/D.";
    detail = "Ink spills begin only after your first crossing.";
  } else {
    return;
  }

  const panelWidth = Math.min(460, Math.max(100, width - 188));
  const panelX = 16;
  const panelY = 20;

  target.save();
  target.fillStyle = "rgba(235, 218, 180, 0.96)";
  target.fillRect(panelX, panelY, panelWidth, 78);
  target.strokeStyle = "#73512d";
  target.lineWidth = 1.5;
  target.strokeRect(panelX, panelY, panelWidth, 78);
  target.textAlign = "left";
  target.textBaseline = "middle";
  target.fillStyle = "#73512d";
  target.font = "bold 11px Georgia, serif";
  target.fillText(title, panelX + 10, panelY + 15, panelWidth - 20);
  target.fillStyle = "#51351f";
  target.font = "13px Georgia, serif";
  target.fillText(instruction, panelX + 10, panelY + 38, panelWidth - 20);
  target.font = "11px Georgia, serif";
  target.fillText(detail, panelX + 10, panelY + 61, panelWidth - 20);
  target.restore();
}

function drawBrushTrails(target) {
  target.save();
  target.lineCap = "round";
  target.lineJoin = "round";

  brushStrokes.forEach((stroke) => {
    const fade = 1 - stroke.age / stroke.lifetime;
    target.globalAlpha = fade * 0.58;
    target.beginPath();
    target.moveTo(stroke.startX, stroke.startY);
    target.quadraticCurveTo(stroke.controlX, stroke.controlY, stroke.endX, stroke.endY);
    target.strokeStyle = "#2b1b13";
    target.lineWidth = stroke.width;
    target.stroke();

    target.globalAlpha = fade * 0.35;
    target.beginPath();
    target.moveTo(stroke.startX, stroke.startY);
    target.quadraticCurveTo(
      stroke.controlX - 1,
      stroke.controlY - 1,
      stroke.endX,
      stroke.endY,
    );
    target.strokeStyle = "#9c6e3c";
    target.lineWidth = Math.max(0.55, stroke.width * 0.3);
    target.stroke();
  });
  target.restore();
}

function drawInkImpacts(target) {
  target.save();
  inkSplatters.forEach((splatter) => {
    const progress = splatter.age / splatter.lifetime;
    const fade = Math.min(1, progress * 8) * (1 - progress);
    const radius = splatter.radius * (0.55 + progress * 0.75);
    const points = 12;
    target.globalAlpha = fade * 0.9;
    target.beginPath();
    for (let index = 0; index < points; index += 1) {
      const angle = (index / points) * Math.PI * 2;
      const unevenness = 0.72 + 0.28 * Math.sin(angle * 5 + splatter.shape);
      const pointX = splatter.x + Math.cos(angle) * radius * unevenness;
      const pointY = splatter.y + Math.sin(angle) * radius * unevenness * 0.62;
      if (index === 0) {
        target.moveTo(pointX, pointY);
      } else {
        target.lineTo(pointX, pointY);
      }
    }
    target.closePath();
    target.fillStyle = "#21150f";
    target.shadowColor = "rgba(24, 14, 9, 0.45)";
    target.shadowBlur = 3;
    target.fill();
    target.shadowBlur = 0;
  });

  inkDrops.forEach((drop) => {
    const fade = 1 - drop.age / drop.lifetime;
    target.globalAlpha = fade * 0.88;
    target.save();
    target.translate(drop.x, drop.y);
    target.rotate(drop.angle + drop.age * 2);
    target.beginPath();
    target.ellipse(0, 0, drop.size * 1.35, drop.size * 0.72, 0, 0, Math.PI * 2);
    target.fillStyle = "#21150f";
    target.fill();
    target.restore();
  });
  target.restore();
}

function drawInkRunner(target) {
  const fallProgress = player.falling ? Math.min(player.fallTime / 0.85, 1) : 0;
  const stride = player.moving && !player.falling ? Math.sin(player.walkPhase) * 3 : 0;
  const look = player.facing * 1.5;

  target.save();
  target.translate(player.x, player.y);
  if (player.falling) {
    target.beginPath();
    target.ellipse(0, 7, 7 + fallProgress * 12, 2 + fallProgress * 4, 0, 0, Math.PI * 2);
    target.strokeStyle = `rgba(44, 30, 22, ${1 - fallProgress})`;
    target.lineWidth = 1.5;
    target.stroke();
  }
  target.translate(0, fallProgress * 9);
  target.scale(1 - fallProgress * 0.78, 1 - fallProgress * 0.78);
  target.globalAlpha = 1 - fallProgress * 0.7;
  target.fillStyle = "rgba(54, 35, 20, 0.2)";
  target.beginPath();
  target.ellipse(0, 9, 9, 3, 0, 0, Math.PI * 2);
  target.fill();

  target.lineCap = "round";
  target.lineWidth = 2.5;
  target.strokeStyle = "#2c1e16";
  target.beginPath();
  target.moveTo(-3, 5);
  target.lineTo(-3 + stride, 10);
  target.moveTo(3, 5);
  target.lineTo(3 - stride, 10);
  target.stroke();

  target.beginPath();
  target.moveTo(0, -13);
  target.bezierCurveTo(4, -7, 9, -1, 8, 4);
  target.bezierCurveTo(7, 10, -7, 10, -8, 4);
  target.bezierCurveTo(-9, -1, -4, -7, 0, -13);
  target.fillStyle = "#261a14";
  target.fill();
  target.strokeStyle = "#68472b";
  target.lineWidth = 1.5;
  target.stroke();

  target.fillStyle = "#e9d8ae";
  target.beginPath();
  target.arc(-2 + look, -1, 1.4, 0, Math.PI * 2);
  target.arc(3 + look, -1, 1.4, 0, Math.PI * 2);
  target.fill();
  target.fillStyle = "#c89b56";
  target.beginPath();
  target.arc(0, 5, 2, 0, Math.PI * 2);
  target.fill();
  target.restore();
}

function drawCleanPassBanner(target, width) {
  if (cleanPassBannerTime <= 0) {
    return;
  }

  target.save();
  target.globalAlpha = Math.min(1, cleanPassBannerTime / 0.25);
  target.fillStyle = "rgba(235, 218, 180, 0.96)";
  target.fillRect(width / 2 - 110, 104, 220, 50);
  target.strokeStyle = "#73512d";
  target.lineWidth = 1.5;
  target.strokeRect(width / 2 - 110, 104, 220, 50);
  target.textAlign = "center";
  target.textBaseline = "middle";
  target.font = "bold 19px Georgia, serif";
  target.lineWidth = 4;
  target.strokeStyle = "rgba(241, 220, 179, 0.9)";
  target.strokeText("CLEAN PASS", width / 2, 120);
  target.fillStyle = "#51351f";
  target.fillText("CLEAN PASS", width / 2, 120);
  target.font = "12px Georgia, serif";
  target.fillText(
    `COMBO x${lastCleanPassMultiplier}  +${lastCleanPassBonus}s`,
    width / 2,
    140,
  );
  target.restore();
}

function drawLevelHud(target, width) {
  if (!isLevelState(gameState)) {
    return;
  }

  const totalSeconds = Math.ceil(remainingLevelTime);
  const timeLabel = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  const panelWidth = 156;
  const panelHeight = 136;
  const panelX = width - panelWidth - 16;
  const activeScope = scopes[activeScopeIndex];
  const scopeLabel = activeScopeIndex === 0 ? "L" : "R";
  const displayAngle = Math.atan2(Math.sin(activeScope.angle), Math.cos(activeScope.angle));
  const angleDegrees = Math.round(displayAngle * 180 / Math.PI);
  const angleLabel = `${angleDegrees > 0 ? "+" : ""}${angleDegrees}°`;
  const levelLabel = gameState === GameState.LEVEL_1
    ? "LEVEL 1 - TUTORIAL"
    : "LEVEL 2 - SPLIT LANES";
  const warningThreshold = gameState === GameState.LEVEL_2 ? 20 : 10;

  target.save();
  target.fillStyle = "rgba(235, 218, 180, 0.96)";
  target.fillRect(panelX, 16, panelWidth, panelHeight);
  target.strokeStyle = "#73512d";
  target.lineWidth = 1.2;
  target.strokeRect(panelX, 16, panelWidth, panelHeight);
  target.textBaseline = "middle";

  target.textAlign = "center";
  target.fillStyle = "#51351f";
  target.font = "bold 11px Georgia, serif";
  target.fillText(levelLabel, panelX + panelWidth / 2, 30, panelWidth - 16);
  target.beginPath();
  target.moveTo(panelX + 10, 42);
  target.lineTo(panelX + panelWidth - 10, 42);
  target.strokeStyle = "rgba(115, 81, 45, 0.5)";
  target.stroke();

  target.textAlign = "left";
  target.fillStyle = "#73512d";
  target.font = "bold 9px Georgia, serif";
  target.fillText("TIME", panelX + 10, 58);
  target.textAlign = "right";
  target.fillStyle = totalSeconds <= warningThreshold ? "#9b3024" : "#51351f";
  target.font = "bold 20px Georgia, serif";
  target.fillText(timeLabel, panelX + panelWidth - 10, 58);

  target.textAlign = "left";
  target.fillStyle = "#51351f";
  target.font = "bold 12px Georgia, serif";
  target.fillText(`COMBO x${comboMultiplier}`, panelX + 10, 82);
  target.beginPath();
  target.moveTo(panelX + 10, 94);
  target.lineTo(panelX + panelWidth - 10, 94);
  target.strokeStyle = "rgba(115, 81, 45, 0.5)";
  target.stroke();

  target.font = "bold 11px Georgia, serif";
  target.fillText(`ALIGN ${scopeLabel} ${angleLabel}`, panelX + 10, 111);
  target.textAlign = "right";
  target.fillStyle = "#73512d";
  target.font = "9px Georgia, serif";
  target.fillText(activeScope.locked ? "LOCKED" : "AIMING", panelX + panelWidth - 10, 132);
  target.restore();
}

function formatRunTime(seconds) {
  const totalSeconds = Math.floor(Math.max(0, seconds));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function drawStateOverlay(target, width, height) {
  if (
    gameState !== GameState.MENU
    && gameState !== GameState.LOSE
    && gameState !== GameState.WIN
  ) {
    return;
  }

  const isMenu = gameState === GameState.MENU;
  const isEndState = !isMenu;
  const panelWidth = Math.min(isEndState ? 440 : 360, width - 32);
  const panelHeight = isEndState ? 260 : 136;
  const panelX = (width - panelWidth) / 2;
  const panelY = (height - panelHeight) / 2;
  const levelLabel = currentRoom === GameState.LEVEL_2
    ? "LEVEL 2 - SPLIT LANES"
    : "LEVEL 1 - TUTORIAL";
  const summaryStats = [
    {
      label: gameState === GameState.WIN ? "TIME LEFT" : "TIME PLAYED",
      value: formatRunTime(gameState === GameState.WIN ? remainingLevelTime : levelElapsedTime),
    },
    { label: "CLEAN PASSES", value: String(levelCleanPassCount) },
    { label: "BEST COMBO", value: `x${bestComboMultiplier}` },
  ];
  if (currentRoom === GameState.LEVEL_2) {
    summaryStats.push({
      label: "TARGETS CROSSED",
      value: `${level2CrossedTargets.size}/2`,
    });
  }

  target.save();
  target.fillStyle = "rgba(26, 19, 13, 0.42)";
  target.fillRect(0, 0, width, height);
  target.fillStyle = "rgba(235, 218, 180, 0.97)";
  target.fillRect(panelX, panelY, panelWidth, panelHeight);
  target.strokeStyle = "#73512d";
  target.lineWidth = 2;
  target.strokeRect(panelX, panelY, panelWidth, panelHeight);
  target.textBaseline = "middle";

  if (isMenu) {
    target.textAlign = "center";
    target.fillStyle = "#51351f";
    target.font = "bold 25px Georgia, serif";
    target.fillText("INK VIADUCT", width / 2, panelY + 40);
    target.font = "16px Georgia, serif";
    target.fillText("ENTER: Level 1  |  2: Level 2", width / 2, panelY + 82);
    target.font = "13px Georgia, serif";
    target.fillStyle = "#73512d";
    target.fillText("Level 1 tutorial or Level 2 split-lane challenge.", width / 2, panelY + 108);
  } else {
    target.textAlign = "center";
    target.fillStyle = "#51351f";
    target.font = "bold 24px Georgia, serif";
    target.fillText(
      gameState === GameState.WIN ? "LEVEL COMPLETE" : "TIME EXPIRED",
      width / 2,
      panelY + 34,
    );
    target.fillStyle = "#73512d";
    target.font = "13px Georgia, serif";
    target.fillText(levelLabel, width / 2, panelY + 62);

    target.beginPath();
    target.moveTo(panelX + 24, panelY + 82);
    target.lineTo(panelX + panelWidth - 24, panelY + 82);
    target.strokeStyle = "rgba(115, 81, 45, 0.5)";
    target.stroke();

    target.textAlign = "left";
    target.fillStyle = "#51351f";
    target.font = "bold 14px Georgia, serif";
    summaryStats.forEach((stat, index) => {
      const rowY = panelY + 105 + index * 26;
      target.textAlign = "left";
      target.fillText(stat.label, panelX + 32, rowY);
      target.textAlign = "right";
      target.fillText(stat.value, panelX + panelWidth - 32, rowY);
    });

    target.textAlign = "center";
    target.fillStyle = "#51351f";
    target.font = "bold 15px Georgia, serif";
    target.fillText("R / SPACE: RESTART LEVEL", width / 2, panelY + 222);
    target.fillStyle = "#73512d";
    target.font = "11px Georgia, serif";
    target.fillText(
      gameState === GameState.WIN ? "ENTER: MENU" : "ENTER: RETRY  |  ESC: MENU",
      width / 2,
      panelY + 242,
    );
  }
  target.restore();
}

function resizeCanvas() {
  const pixelRatio = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();

  resetViaductTraversal();
  scopes.forEach((scope) => {
    scope.locked = false;
    scope.aimPoint = null;
  });
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawParchment(width, height);
  const leftRig = getRigLayout(width, height)[0];
  player.x = Math.min(width * 0.24, leftRig.x + 105 * leftRig.scale);
  player.y = isLevelState(currentRoom) && chasmAnchorPairs.length > 0
    ? chasmAnchorPairs[0].left.y
    : height * 0.52;
  player.lastSafeX = player.x;
  player.lastSafeY = player.y;
  player.falling = false;
  player.fallTime = 0;
}

function render() {
  const { width, height } = canvas.getBoundingClientRect();
  context.drawImage(backgroundCanvas, 0, 0, width, height);

  drawViaducts(context);
  drawInkSpills(context);
  drawBrushTrails(context);
  drawAnchorPoints(context);
  const rigs = getRigLayout(width, height);
  drawSightline(context, scopes[activeScopeIndex], rigs[activeScopeIndex], width, height);
  rigs.forEach((rig, index) => {
    drawTheodolite(
      context,
      rig.x,
      rig.y,
      scopes[index].facing,
      rig.scale,
      scopes[index],
      index === activeScopeIndex,
    );
  });
  drawInkRunner(context);
  drawInkImpacts(context);
  drawCleanPassBanner(context, width);
  drawSpillBlockedBanner(context, width);
  drawTutorialPrompt(context, width);
  drawLevelHud(context, width);
  drawStateOverlay(context, width, height);
}

function frame(timestamp) {
  deltaTime = previousFrameTime === null ? 0 : (timestamp - previousFrameTime) / 1000;
  previousFrameTime = timestamp;
  cleanPassBannerTime = Math.max(0, cleanPassBannerTime - deltaTime);
  spillBlockedBannerTime = Math.max(0, spillBlockedBannerTime - deltaTime);
  tutorialNoticeTime = Math.max(0, tutorialNoticeTime - deltaTime);
  updateVisualEffects(deltaTime);

  if (isLevelState(gameState)) {
    levelElapsedTime += deltaTime;
    const previousLevelTime = remainingLevelTime;
    remainingLevelTime = Math.max(0, remainingLevelTime - deltaTime);
    timerWarningThresholds.forEach((threshold) => {
      if (previousLevelTime > threshold && remainingLevelTime <= threshold && remainingLevelTime > 0) {
        playTimerWarning(threshold);
      }
    });
    timerWarningThresholds = timerWarningThresholds.filter(
      (threshold) => remainingLevelTime > threshold,
    );
    if (remainingLevelTime === 0) {
      setGameState(GameState.LOSE);
    } else {
      updateInkSpills(deltaTime);
      updateScopes(deltaTime);
      const { width, height } = canvas.getBoundingClientRect();
      updatePlayer(deltaTime, width, height);
    }
  }

  render();
  window.requestAnimationFrame(frame);
}

window.addEventListener("resize", resizeCanvas);
window.addEventListener("keydown", handleKeyDown);
window.addEventListener("keyup", (event) => pressedKeys.delete(event.code));
window.addEventListener("blur", () => pressedKeys.clear());
canvas.addEventListener("pointermove", (event) => {
  if (!isLevelState(gameState)) {
    return;
  }

  const scope = scopes[activeScopeIndex];
  if (!scope.locked) {
    aimScopeAt(activeScopeIndex, event.clientX, event.clientY);
  }
});
canvas.addEventListener("pointerdown", (event) => {
  if (!isLevelState(gameState)) {
    return;
  }

  const bounds = canvas.getBoundingClientRect();
  const pointX = event.clientX - bounds.left;
  const pointY = event.clientY - bounds.top;
  const anchor = findNearestAnchor(pointX, pointY);
  if (anchor && anchor.distance <= 16) {
    activeScopeIndex = anchor.scopeIndex;
  } else {
    activeScopeIndex = pointX < bounds.width / 2 ? 0 : 1;
  }
  const scope = scopes[activeScopeIndex];

  if (scope.locked) {
    toggleScopeLock(activeScopeIndex);
    return;
  }

  if (anchor && anchor.distance <= 16) {
    setScopeAimPoint(activeScopeIndex, anchor.point.x, anchor.point.y);
  } else {
    aimScopeAt(activeScopeIndex, event.clientX, event.clientY);
  }
  toggleScopeLock(activeScopeIndex);
});
resizeCanvas();
window.requestAnimationFrame(frame);
