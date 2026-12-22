// Tests of the browser components, with small stand-ins for the browser APIs
// they use.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import FrameTimer from "../src/browser/frame-timer.js";
import GamepadController from "../src/browser/gamepad.js";
import KeyboardController from "../src/browser/keyboard.js";
import Speakers from "../src/browser/speakers.js";

// Replace globals for the duration of a test.
let savedGlobals = [];
function setGlobal(name, value) {
  savedGlobals.push([name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}
afterEach(function () {
  for (const [name, descriptor] of savedGlobals.reverse()) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  savedGlobals = [];
  mock.restoreAll();
});

describe("FrameTimer", function () {
  let frames, timer, requests;

  beforeEach(function () {
    frames = 0;
    requests = 0;
    setGlobal("window", {
      requestAnimationFrame: () => ++requests,
      cancelAnimationFrame: () => {},
    });
    // Run the extra catch-up frames immediately.
    setGlobal("setTimeout", (f) => f());
    timer = new FrameTimer({
      onGenerateFrame: () => frames++,
      onWriteFrame: () => {},
    });
  });

  it("only runs one animation loop if started twice", function () {
    timer.start();
    timer.start();
    assert.equal(requests, 1);
  });

  it("doesn't generate frames once stopped", function () {
    timer.start();
    timer.stop();
    timer.generateFrame();
    assert.equal(frames, 0);
    assert.equal(timer.lastFrameTime, false);
  });

  it("doesn't rush to catch up after an extra frame at the start", function () {
    timer.start();
    timer.generateFrame(); // audio ran out before the first animation frame
    frames = 0;
    timer.onAnimationFrame(500);
    timer.onAnimationFrame(517);
    assert.equal(frames, 1);
  });

  it("doesn't run all the frames missed during a long pause", function () {
    timer.start();
    timer.onAnimationFrame(1000);
    timer.onAnimationFrame(1000 + 3600 * 1000);
    assert.equal(frames, 1);
  });
});

describe("GamepadController", function () {
  it("releases held buttons when a gamepad is unplugged", function () {
    const events = [];
    const controller = new GamepadController({
      onButtonDown: (player, button) => events.push(["down", player, button]),
      onButtonUp: (player, button) => events.push(["up", player, button]),
    });
    controller.gamepadConfig = {
      playerGamepadId: ["pad", null],
      configs: { pad: { buttons: [{ type: "button", code: 0, buttonId: 3 }] } },
    };
    const poll = (gamepads) => {
      setGlobal("navigator", { getGamepads: () => gamepads });
      controller.poll();
    };
    const pad = (pressed) => ({ id: "pad", buttons: [{ pressed }], axes: [] });

    poll([pad(false)]);
    poll([pad(true)]);
    poll([]);
    poll([]);
    assert.deepEqual(events, [
      ["down", 1, 3],
      ["up", 1, 3],
    ]);
  });
});

describe("Saved settings", function () {
  beforeEach(function () {
    mock.method(console, "warn", () => {});
  });

  it("fall back to the defaults if they're corrupted", function () {
    setGlobal("localStorage", { getItem: () => "{oops" });
    const keyboard = new KeyboardController({});
    keyboard.loadKeys();
    assert.equal(keyboard.keys[88][2], "X");
    const gamepad = new GamepadController({});
    gamepad.loadGamepadConfig();
    assert.equal(gamepad.gamepadConfig, null);
  });

  it("are used even if they can't be stored", function () {
    setGlobal("localStorage", {
      setItem: () => {
        throw new Error("Quota exceeded");
      },
    });
    const keys = { 74: [1, 0, "J"] };
    const keyboard = new KeyboardController({});
    keyboard.setKeys(keys);
    assert.equal(keyboard.keys, keys);
  });
});

describe("Speakers", function () {
  let contexts, nodes, finishLoading;

  beforeEach(function () {
    contexts = [];
    nodes = [];
    finishLoading = [];
    setGlobal("window", {
      AudioContext: class {
        constructor(options = {}) {
          this.sampleRate = options.sampleRate || 96000;
          this.state = "running";
          this.audioWorklet = {
            addModule: () =>
              new Promise((resolve) => finishLoading.push(resolve)),
          };
          contexts.push(this);
        }
        close() {
          return Promise.resolve();
        }
      },
    });
    setGlobal(
      "AudioWorkletNode",
      class {
        constructor(context) {
          assert.ok(context);
          this.context = context;
          this.port = {};
          nodes.push(this);
        }
        connect() {}
        disconnect() {}
      },
    );
  });

  it("play at the rate the samples are generated at", async function () {
    const speakers = new Speakers({});
    // The NES is created with this rate, before start().
    const rate = speakers.getSampleRate();
    const started = speakers.start();
    finishLoading[0]();
    await started;
    assert.equal(contexts[0].sampleRate, rate);
  });

  it("can be stopped and restarted while loading", async function () {
    const speakers = new Speakers({});
    const first = speakers.start();
    speakers.stop();
    const second = speakers.start();
    finishLoading.forEach((resolve) => resolve());
    await Promise.all([first, second]);
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].context, contexts[1]);
  });
});
