// Debug logging, enabled via localStorage.jsnes_debug = 1
let debugEnabled = false;
try {
  debugEnabled = !!localStorage.getItem("jsnes_debug");
} catch {
  // localStorage not available
}

const FPS = 60.098;

// If animation frames stop for longer than this many NES frames (e.g. the
// computer was asleep), carry on from where we were instead of running all
// the missed frames at once.
const MAX_CATCH_UP_FRAMES = 60;

export default class FrameTimer {
  constructor(props) {
    // Run at 60 FPS
    this.onGenerateFrame = props.onGenerateFrame;
    // Run on animation frame
    this.onWriteFrame = props.onWriteFrame;
    this.onAnimationFrame = this.onAnimationFrame.bind(this);
    this.running = false;
    this.interval = 1e3 / FPS;
    this.lastFrameTime = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.requestAnimationFrame();
  }

  stop() {
    this.running = false;
    if (this._requestID) window.cancelAnimationFrame(this._requestID);
    this.lastFrameTime = false;
  }

  requestAnimationFrame() {
    this._requestID = window.requestAnimationFrame(this.onAnimationFrame);
  }

  generateFrame() {
    // Extra frames that were already scheduled can arrive after stop().
    if (!this.running) return;
    this.onGenerateFrame();
    // (lastFrameTime is false until the first animation frame, and again if
    // onGenerateFrame() stopped the timer.)
    if (this.lastFrameTime !== false) {
      this.lastFrameTime += this.interval;
    }
  }

  onAnimationFrame = (time) => {
    this.requestAnimationFrame();
    // how many ms after 60fps frame time
    let excess = time % this.interval;

    // newFrameTime is the current time aligned to 60fps intervals.
    // i.e. 16.6, 33.3, etc ...
    let newFrameTime = time - excess;

    // first frame, do nothing
    if (this.lastFrameTime === false) {
      this.lastFrameTime = newFrameTime;
      return;
    }

    let numFrames = Math.round(
      (newFrameTime - this.lastFrameTime) / this.interval,
    );

    // This can happen a lot on a 144Hz display
    if (numFrames <= 0) {
      return;
    }

    if (numFrames > MAX_CATCH_UP_FRAMES) {
      this.lastFrameTime = newFrameTime - this.interval;
      numFrames = 1;
    }

    // update display on first frame only
    this.generateFrame();
    this.onWriteFrame();

    // we generate additional frames evenly before the next
    // onAnimationFrame call.
    // additional frames are generated but not displayed
    // until next frame draw
    let timeToNextFrame = this.interval - excess;
    for (let i = 1; i < numFrames; i++) {
      setTimeout(
        () => {
          this.generateFrame();
        },
        (i * timeToNextFrame) / numFrames,
      );
    }
    if (numFrames > 1 && debugEnabled) {
      console.log("SKIP", numFrames - 1, this.lastFrameTime);
    }
  };
}
