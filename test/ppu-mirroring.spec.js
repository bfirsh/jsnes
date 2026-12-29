import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import NES from "../src/nes.js";

// The NES has two physical 1KB nametables (A and B). Switching the mirroring
// mode only changes which logical nametable addresses show A and which show
// B; the contents of A and B must survive the switch.
describe("PPU nametable mirroring", function () {
  function setup() {
    const nes = new NES();
    nes.loadROM(fs.readFileSync("roms/croom/croom.nes"));
    return { nes, ppu: nes.ppu, rom: nes.rom };
  }

  // Fill a whole 1KB logical nametable through the mirroring table, the same
  // way the CPU would write it through $2007.
  function fill(ppu, base, value) {
    for (let i = 0; i < 0x400; i++) {
      ppu.mirroredWrite(base + i, (value + i) & 0xff);
    }
  }

  function check(ppu, base, value) {
    for (let i = 0; i < 0x400; i++) {
      assert.equal(ppu.mirroredLoad(base + i), (value + i) & 0xff);
    }
  }

  it("keeps nametable B when switching from horizontal to vertical", function () {
    const { ppu, rom } = setup();
    ppu.setMirroring(rom.HORIZONTAL_MIRRORING);
    fill(ppu, 0x2000, 0x10); // A
    fill(ppu, 0x2800, 0x80); // B ($2800/$2C00 with horizontal mirroring)

    ppu.setMirroring(rom.VERTICAL_MIRRORING);
    check(ppu, 0x2000, 0x10); // A at $2000/$2800
    check(ppu, 0x2800, 0x10);
    check(ppu, 0x2400, 0x80); // B at $2400/$2C00
    check(ppu, 0x2c00, 0x80);
  });

  it("keeps nametable B when switching from vertical to horizontal", function () {
    const { ppu, rom } = setup();
    ppu.setMirroring(rom.VERTICAL_MIRRORING);
    fill(ppu, 0x2000, 0x20); // A
    fill(ppu, 0x2400, 0x90); // B

    ppu.setMirroring(rom.HORIZONTAL_MIRRORING);
    check(ppu, 0x2000, 0x20);
    check(ppu, 0x2400, 0x20);
    check(ppu, 0x2800, 0x90);
    check(ppu, 0x2c00, 0x90);
  });

  it("keeps nametable B when switching to single-screen B and back", function () {
    const { ppu, rom } = setup();
    ppu.setMirroring(rom.HORIZONTAL_MIRRORING);
    fill(ppu, 0x2000, 0x30);
    fill(ppu, 0x2800, 0xa0);

    ppu.setMirroring(rom.SINGLESCREEN_MIRRORING2);
    for (const base of [0x2000, 0x2400, 0x2800, 0x2c00]) {
      check(ppu, base, 0xa0);
    }

    ppu.setMirroring(rom.HORIZONTAL_MIRRORING);
    check(ppu, 0x2000, 0x30);
    check(ppu, 0x2800, 0xa0);
  });
});
