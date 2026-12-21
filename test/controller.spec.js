import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Controller from "../src/controller.js";

const RELEASED = 0x40;
const PRESSED = 0x41;

describe("Controller", function () {
  it("starts with every standard button released", function () {
    const controller = new Controller();

    assert.deepStrictEqual(controller.state, new Array(8).fill(RELEASED));
  });

  it("tracks standard button presses and releases independently", function () {
    const controller = new Controller();

    for (let button = 0; button < 8; button++) {
      controller.buttonDown(button);
      assert.strictEqual(controller.state[button], PRESSED);

      for (let other = 0; other < 8; other++) {
        if (other !== button) {
          assert.strictEqual(controller.state[other], RELEASED);
        }
      }

      controller.buttonUp(button);
      assert.strictEqual(controller.state[button], RELEASED);
    }
  });

  it("toggles turbo A once per clock and restores the base A state", function () {
    const controller = new Controller();

    controller.buttonDown(Controller.BUTTON_TURBO_A);
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);

    controller.clock();
    assert.strictEqual(controller.state[Controller.BUTTON_A], PRESSED);
    controller.clock();
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);

    controller.buttonUp(Controller.BUTTON_TURBO_A);
    assert.strictEqual(controller.turboA, false);
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);
  });

  it("toggles turbo B independently while turbo A is active", function () {
    const controller = new Controller();

    controller.buttonDown(Controller.BUTTON_TURBO_A);
    controller.buttonDown(Controller.BUTTON_TURBO_B);
    controller.clock();

    assert.strictEqual(controller.state[Controller.BUTTON_A], PRESSED);
    assert.strictEqual(controller.state[Controller.BUTTON_B], PRESSED);

    controller.buttonUp(Controller.BUTTON_TURBO_A);
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);

    controller.clock();
    assert.strictEqual(controller.state[Controller.BUTTON_B], RELEASED);

    controller.buttonUp(Controller.BUTTON_TURBO_B);
    assert.strictEqual(controller.state[Controller.BUTTON_B], RELEASED);
  });

  it("preserves a held regular A button when turbo A is released", function () {
    const controller = new Controller();

    controller.buttonDown(Controller.BUTTON_A);
    controller.buttonDown(Controller.BUTTON_TURBO_A);
    controller.clock();
    assert.strictEqual(controller.state[Controller.BUTTON_A], PRESSED);

    controller.clock();
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);

    controller.buttonUp(Controller.BUTTON_TURBO_A);
    assert.strictEqual(controller.state[Controller.BUTTON_A], PRESSED);

    controller.buttonUp(Controller.BUTTON_A);
    assert.strictEqual(controller.state[Controller.BUTTON_A], RELEASED);
  });

  it("round-trips controller state through JSON", function () {
    const controller = new Controller();
    controller.buttonDown(Controller.BUTTON_UP);
    controller.buttonDown(Controller.BUTTON_TURBO_A);
    controller.clock();

    const restored = new Controller();
    restored.fromJSON(controller.toJSON());

    assert.deepStrictEqual(restored.toJSON(), controller.toJSON());
    assert.strictEqual(restored.state[Controller.BUTTON_UP], PRESSED);
    assert.strictEqual(restored.turboA, true);
  });
});
