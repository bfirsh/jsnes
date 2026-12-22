// Tests of mapper bank switching, run on synthetic ROMs in which every byte
// of a PRG bank (and of a CHR bank) is the bank's number, so that looking at
// one byte tells you which bank is mapped there.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import NES from "../src/nes.js";

// PRG banks are numbered in units of 8 KB, and CHR banks in units of 1 KB.
function loadMapper(mapper, { prg16k = 8, chr8k = 4, flags = 0 } = {}) {
  const prgSize = prg16k * 0x4000;
  const data = new Uint8Array(16 + prgSize + chr8k * 0x2000);
  data.set([0x4e, 0x45, 0x53, 0x1a, prg16k, chr8k]);
  data[6] = ((mapper & 0xf) << 4) | flags;
  data[7] = mapper & 0xf0;
  for (let i = 0; i < prgSize; i++) data[16 + i] = i >> 13;
  for (let i = 0; i < chr8k * 0x2000; i++) data[16 + prgSize + i] = i >> 10;
  const nes = new NES({ emulateSound: false });
  nes.loadROM(data);
  return nes;
}

// The 8 KB PRG banks at $8000, $A000, $C000 and $E000.
function prgBanks(nes) {
  return [0x8000, 0xa000, 0xc000, 0xe000].map((a) => nes.cpu.mem[a]);
}

// The 1 KB CHR banks in the pattern tables.
function chrBanks(nes) {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => nes.ppu.vramMem[i * 0x400]);
}

function writeMmc1(nes, address, value) {
  for (let bit = 0; bit < 5; bit++) {
    nes.mmap.write(address, (value >> bit) & 1);
  }
}

function writeMmc3(nes, select, value) {
  nes.mmap.write(0x8000, select);
  nes.mmap.write(0x8001, value);
}

describe("MMC1 banking", function () {
  it("ignores the low bit of the bank in 32 KB PRG mode", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0x8000, 0x00);
    writeMmc1(nes, 0xe000, 3); // 16 KB banks 2 and 3
    assert.deepEqual(prgBanks(nes), [4, 5, 6, 7]);
  });

  it("applies a new PRG mode to the bank already selected", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0xe000, 2);
    assert.deepEqual(prgBanks(nes), [4, 5, 14, 15]);
    writeMmc1(nes, 0x8000, 0x08); // mode 2: first bank fixed at $8000
    assert.deepEqual(prgBanks(nes), [0, 1, 4, 5]);
  });

  it("goes back to PRG mode 3 on a reset write to any address", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0x8000, 0x08);
    writeMmc1(nes, 0xe000, 2);
    nes.mmap.write(0xe000, 0x80);
    assert.deepEqual(prgBanks(nes), [4, 5, 14, 15]);
  });

  it("ignores the low bit of the bank in 8 KB CHR mode", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0xa000, 3); // 4 KB banks 2 and 3
    assert.deepEqual(chrBanks(nes), [8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it("applies a new CHR mode to the banks already selected", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0xa000, 2);
    writeMmc1(nes, 0xc000, 5);
    writeMmc1(nes, 0x8000, 0x1c); // 4 KB CHR mode
    assert.deepEqual(chrBanks(nes), [8, 9, 10, 11, 20, 21, 22, 23]);
  });

  it("wraps CHR banks around the size of the CHR-ROM", function () {
    const nes = loadMapper(1); // 32 KB = eight 4 KB banks
    writeMmc1(nes, 0x8000, 0x1c);
    writeMmc1(nes, 0xa000, 0x12);
    assert.deepEqual(chrBanks(nes).slice(0, 4), [8, 9, 10, 11]);
  });

  it("selects either nametable in single-screen mode", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0x8000, 0x0c);
    assert.deepEqual(nes.ppu.ntable1, [0, 0, 0, 0]);
    writeMmc1(nes, 0x8000, 0x0d);
    assert.deepEqual(nes.ppu.ntable1, [1, 1, 1, 1]);
  });

  it("ignores the second write of a read-modify-write instruction", function () {
    const nes = loadMapper(1);
    nes.cpu.cycles = 100;
    nes.mmap.write(0x8000, 1);
    nes.cpu.cycles = 101;
    nes.mmap.write(0x8000, 1);
    assert.equal(nes.mmap.regBufferCounter, 1);
    nes.cpu.cycles = 103;
    nes.mmap.write(0x8000, 1);
    assert.equal(nes.mmap.regBufferCounter, 2);
  });

  it("restores CHR bank registers from a save state", function () {
    const nes = loadMapper(1);
    writeMmc1(nes, 0xc000, 5);
    nes.fromJSON(JSON.parse(JSON.stringify(nes.toJSON())));
    writeMmc1(nes, 0x8000, 0x1c);
    assert.deepEqual(chrBanks(nes).slice(4), [20, 21, 22, 23]);
  });
});

describe("MMC3 banking", function () {
  it("swaps PRG banks as soon as the PRG mode changes", function () {
    const nes = loadMapper(4);
    writeMmc3(nes, 6, 3);
    assert.deepEqual(prgBanks(nes), [3, 1, 14, 15]);
    nes.mmap.write(0x8000, 0x46);
    assert.deepEqual(prgBanks(nes), [14, 1, 3, 15]);
  });

  it("swaps CHR banks as soon as the CHR mode changes", function () {
    const nes = loadMapper(4);
    [8, 10, 20, 21, 22, 23].forEach((bank, reg) => writeMmc3(nes, reg, bank));
    assert.deepEqual(chrBanks(nes), [8, 9, 10, 11, 20, 21, 22, 23]);
    nes.mmap.write(0x8000, 0x80);
    assert.deepEqual(chrBanks(nes), [20, 21, 22, 23, 8, 9, 10, 11]);
  });

  it("ignores the low bit of 2 KB CHR banks", function () {
    const nes = loadMapper(4);
    writeMmc3(nes, 0, 9);
    assert.deepEqual(chrBanks(nes).slice(0, 2), [8, 9]);
  });

  it("keeps four-screen mirroring", function () {
    const nes = loadMapper(4, { flags: 0x08 });
    nes.mmap.write(0xa000, 1);
    assert.deepEqual(nes.ppu.ntable1, [0, 1, 2, 3]);
  });

  it("loads save states without bank registers", function () {
    const nes = loadMapper(4);
    writeMmc3(nes, 6, 3);
    const state = nes.toJSON();
    delete state.mmap.bankRegs;
    nes.fromJSON(state);
    assert.deepEqual(prgBanks(nes), [3, 1, 14, 15]);
    nes.mmap.write(0x8000, 0x86); // must not map unknown CHR banks
    assert.deepEqual(chrBanks(nes), [0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("MMC3 scanline counter", function () {
  // Returns which of the next n clocks raise an IRQ, checking that
  // irqClocksUntilIrq() predicts each of them.
  function irqClocks(nes, n) {
    const clocks = [];
    for (let i = 1; i <= n; i++) {
      const predicted = nes.mmap.irqClocksUntilIrq() === 1;
      nes.cpu.clearIrq();
      nes.mmap.clockIrqCounter();
      const raised = nes.cpu.irqFlags !== 0;
      assert.equal(predicted, raised, `prediction for clock ${i}`);
      if (raised) clocks.push(i);
    }
    return clocks;
  }

  it("reloads from $C000, whatever is written to $C001", function () {
    const nes = loadMapper(4);
    nes.mmap.write(0xc000, 3);
    nes.mmap.write(0xc001, 0xff);
    nes.mmap.write(0xe001, 0);
    assert.deepEqual(irqClocks(nes, 12), [4, 8, 12]);
  });

  it("only uses a new latch value at the next reload", function () {
    const nes = loadMapper(4);
    nes.mmap.write(0xc000, 3);
    nes.mmap.write(0xc001, 0);
    nes.mmap.write(0xe001, 0);
    assert.deepEqual(irqClocks(nes, 2), []);
    nes.mmap.write(0xc000, 1);
    assert.deepEqual(irqClocks(nes, 6), [2, 4, 6]);
  });

  it("keeps counting while IRQs are disabled", function () {
    const nes = loadMapper(4);
    nes.mmap.write(0xc000, 3);
    nes.mmap.write(0xc001, 0);
    assert.deepEqual(irqClocks(nes, 2), []);
    nes.mmap.write(0xe001, 0);
    assert.deepEqual(irqClocks(nes, 2), [2]);
  });
});

describe("MMC3 variants", function () {
  it("TxSROM: decodes mirrors of its registers", function () {
    const nes = loadMapper(118);
    nes.mmap.write(0x8002, 0);
    nes.mmap.write(0x8003, 0x80);
    assert.deepEqual(nes.ppu.ntable1, [1, 1, 0, 0]);
    nes.mmap.write(0xa002, 1); // the mirroring register doesn't exist
    assert.deepEqual(nes.ppu.ntable1, [1, 1, 0, 0]);
    nes.mmap.write(0x9ffe, 0x80); // R2-R5 now control the nametables
    assert.deepEqual(nes.ppu.ntable1, [0, 0, 0, 0]);
  });

  it("TQROM: keeps CHR RAM contents when the CHR mode changes", function () {
    const nes = loadMapper(119);
    writeMmc3(nes, 2, 0x40); // CHR RAM bank 0 at $1000
    nes.ppu.vramAddress = 0x1000;
    nes.ppu.vramWrite(0xab);
    nes.mmap.write(0x8000, 0x82); // ... which moves to $0000
    assert.equal(nes.ppu.vramMem[0], 0xab);
    assert.equal(nes.mmap.canWriteChr(0), true);
    assert.equal(nes.mmap.canWriteChr(0x1000), false);
  });
});

it("Mapper 240 uses all 4 PRG bank bits", function () {
  const nes = loadMapper(240, { prg16k: 32 });
  nes.mmap.write(0x4020, 0x90);
  assert.deepEqual(prgBanks(nes), [36, 37, 38, 39]);
});
