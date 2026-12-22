// Regression tests for bugs in save states, the PPU's memory map, the APU and
// loading ROMs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import NES from "../src/nes.js";
import GameGenie from "../src/gamegenie.js";

const CROOM = fs.readFileSync("roms/croom/croom.nes");

function loadCroom(options) {
  const nes = new NES(options);
  nes.loadROM(CROOM);
  return nes;
}

describe("Save states", function () {
  it("don't change when the emulator carries on", function () {
    const nes = loadCroom();
    nes.frame();
    const state = nes.toJSON();
    const before = JSON.stringify(state);

    nes.buttonDown(1, 0);
    nes.ppu.setMirroring(nes.rom.SINGLESCREEN_MIRRORING2);
    nes.frame();
    assert.equal(JSON.stringify(state), before);

    nes.fromJSON(state);
    nes.buttonDown(1, 0);
    nes.ppu.setMirroring(nes.rom.SINGLESCREEN_MIRRORING2);
    nes.frame();
    assert.equal(JSON.stringify(state), before);
  });

  it("restore the nametable mirroring after going through JSON", function () {
    const nes = loadCroom();
    nes.ppu.setMirroring(nes.rom.SINGLESCREEN_MIRRORING2);
    const state = JSON.parse(JSON.stringify(nes.toJSON()));
    // Older versions saved a typed array, which JSON turns into an object.
    const oldState = JSON.parse(JSON.stringify(state));
    oldState.ppu.vramMirrorTable = { ...state.ppu.vramMirrorTable };

    for (const s of [state, oldState]) {
      const restored = loadCroom();
      restored.fromJSON(s);
      assert.deepEqual(restored.ppu.vramMirrorTable, nes.ppu.vramMirrorTable);
    }
  });

  it("don't overwrite the ROM's decoded tiles", function () {
    const nes = loadCroom();
    const tiles = JSON.stringify(nes.rom.vromTile);
    const state = nes.toJSON();
    state.ppu.vramMem.fill(0x5a, 0, 0x2000); // as if other banks were mapped
    nes.fromJSON(state);
    assert.equal(JSON.stringify(nes.rom.vromTile), tiles);
  });

  it("keep the sample rate of the emulator they're loaded into", function () {
    const state = loadCroom({ sampleRate: 44100 }).toJSON();
    let samples = 0;
    const nes = loadCroom({
      sampleRate: 48000,
      onAudioSample: () => samples++,
    });
    nes.fromJSON(state);
    for (let i = 0; i < 60; i++) nes.frame();
    assert.ok(Math.abs(samples / 60 - 800) < 5, `${samples / 60} per frame`);
  });
});

describe("Loading ROMs", function () {
  it("keeps the current cartridge if the new one isn't supported", function () {
    const nes = loadCroom();
    const unsupported = Uint8Array.from(CROOM);
    unsupported[6] = 0xf0; // mapper 255
    unsupported[7] = 0xf0;
    unsupported.fill(0, 8, 16);
    assert.throws(() => nes.loadROM(unsupported), /Unsupported mapper: 255/);
    nes.frame();
    nes.reset();
    nes.frame();
  });

  it("keeps the frame rate set with setFramerate()", function () {
    let samples = 0;
    const nes = new NES({ onAudioSample: () => samples++ });
    nes.setFramerate(30);
    nes.loadROM(CROOM);
    for (let i = 0; i < 60; i++) nes.frame();
    assert.ok(Math.abs(samples / 60 - 1600) < 10, `${samples / 60} per frame`);
  });
});

describe("PPU memory map", function () {
  function write(ppu, address, value) {
    ppu.vramAddress = address;
    ppu.vramWrite(value);
  }
  function read(ppu, address) {
    ppu.vramAddress = address;
    ppu.vramLoad(); // fills the read buffer
    return ppu.vramLoad();
  }

  it("mirrors palette RAM throughout $3F00-$3FFF", function () {
    const { ppu } = loadCroom();
    for (let base = 0x3f00; base < 0x4000; base += 0x20) {
      const value = (base >> 5) & 0x3f;
      write(ppu, base + 5, value);
      assert.equal(ppu.vramMem[0x3f05], value);
      write(ppu, base + 0x10, value ^ 1); // sprite backdrop = BG backdrop
      assert.equal(ppu.vramMem[0x3f00], value ^ 1);
    }
  });

  it("applies nametable mirroring to $3000-$3EFF", function () {
    const nes = loadCroom();
    nes.ppu.setMirroring(nes.rom.HORIZONTAL_MIRRORING);
    write(nes.ppu, 0x3405, 0x12);
    assert.equal(read(nes.ppu, 0x2005), 0x12);
    assert.equal(read(nes.ppu, 0x3405), 0x12);
  });

  it("emphasizes the right colors, in greyscale mode too", function () {
    const { ppu } = loadCroom();
    write(ppu, 0x3f00, 0x30); // white
    // Colors are 0xBBGGRR. Emphasizing one component darkens the others.
    const expected = { 0x20: 0xbfbfff, 0x40: 0xbfffbf, 0x80: 0xffbfbf };
    for (const [bits, color] of Object.entries(expected)) {
      ppu.updateControlReg2(Number(bits));
      assert.equal(ppu.palColors[0], color);
      ppu.updateControlReg2(0);
      ppu.updateControlReg2(Number(bits) | 1);
      assert.equal(ppu.palColors[0], color);
    }
  });
});

describe("APU square channels", function () {
  it("restart the waveform when $4003 is written", function () {
    const { papu } = loadCroom();
    papu.square1.squareCounter = 5;
    papu.writeReg(0x4003, 0);
    assert.equal(papu.square1.squareCounter, 0);
  });

  it("keep their period when the sweep unit mutes them", function () {
    const { square1 } = loadCroom().papu;
    square1.progTimerMax = 0x700;
    square1.sweepActive = true;
    square1.sweepShiftAmount = 1;
    square1.sweepCounter = 0;
    square1.clockSweep();
    assert.equal(square1.progTimerMax, 0x700);
  });
});

describe("Game Genie", function () {
  it("rejects invalid codes", function () {
    const gg = new GameGenie();
    for (const code of ["", "SXIOP", "SXIOPOA", "BBBBBB", "zz11d9:ad"]) {
      assert.throws(() => gg.addCode(code), /Invalid Game Genie code/);
    }
  });

  it("accepts CPU addresses", function () {
    const gg = new GameGenie();
    gg.addCode("91d9:ad");
    assert.equal(gg.applyCodes(0x91d9, 0), 0xad);
    gg.addPatch(0x9234, 0x42);
    assert.equal(gg.applyCodes(0x9234, 0), 0x42);
    assert.equal(gg.encode(0x91d9, 0xad), "SXIOPO");
  });
});
