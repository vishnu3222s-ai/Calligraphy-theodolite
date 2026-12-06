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

export let gameState = GameState.MENU;
export let deltaTime = 0;

let previousFrameTime = null;

export function setGameState(nextState) {
  if (!Object.values(GameState).includes(nextState)) {
    throw new RangeError(`Unknown game state: ${nextState}`);
  }

  gameState = nextState;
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
  drawChasm(target, width * 0.34, height * 0.2, height * 0.76, chasmWidth, random);
  drawChasm(target, width * 0.68, height * 0.38, height * 0.9, chasmWidth * 0.85, random);
  drawChasm(target, width * 0.51, height * 0.08, height * 0.24, chasmWidth * 0.7, random);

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

function resizeCanvas() {
  const pixelRatio = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();

  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawParchment(width, height);
}

function render() {
  const { width, height } = canvas.getBoundingClientRect();
  context.drawImage(backgroundCanvas, 0, 0, width, height);
}

function frame(timestamp) {
  deltaTime = previousFrameTime === null ? 0 : (timestamp - previousFrameTime) / 1000;
  previousFrameTime = timestamp;

  render();
  window.requestAnimationFrame(frame);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();
window.requestAnimationFrame(frame);
