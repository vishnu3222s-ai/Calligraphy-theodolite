const canvas = document.querySelector("#game-canvas");
const context = canvas.getContext("2d");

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

function resizeCanvas() {
  const pixelRatio = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();

  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
}

function render() {
  const { width, height } = canvas.getBoundingClientRect();
  context.clearRect(0, 0, width, height);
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
