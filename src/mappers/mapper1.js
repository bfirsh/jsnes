import Mapper0 from "./mapper0.js";

// MMC1 / SxROM (SKROM, SLROM, SNROM, etc.)
// Used by games like The Legend of Zelda, Metroid, Mega Man 2, Final Fantasy.
// Writes use a 5-bit serial shift register (5 consecutive writes to load a value).
// Provides switchable 16 KB PRG-ROM banks, 4 KB or 8 KB CHR banks,
// and software-controlled nametable mirroring.
// See https://www.nesdev.org/wiki/MMC1
class Mapper1 extends Mapper0 {
  static mapperName = "MMC1";

  constructor(nes) {
    super(nes);

    // 5-bit buffer:
    this.regBuffer = 0;
    this.regBufferCounter = 0;

    // Register 0:
    this.mirroring = 0;
    this.oneScreenMirroring = 0;
    this.prgSwitchingArea = 1;
    this.prgSwitchingSize = 1;
    this.vromSwitchingSize = 0;

    // Register 1:
    this.romSelectionReg0 = 0;

    // Register 2:
    this.romSelectionReg1 = 0;

    // Register 3:
    this.romBankSelect = 0;
    this.romBankSelectValid = true;

    // CHR bank registers. null means unknown, after loading a save state
    // from a version that didn't save them.
    this.chrBank0 = 0;
    this.chrBank1 = 0;

    // The banks _mapPrg() last mapped (-1 = unknown).
    this.mappedPrgLow = -1;
    this.mappedPrgHigh = -1;

    // CPU cycle of the last register write (see write()).
    this.lastWriteCycle = -2;
  }

  write(address, value) {
    // Writes to addresses other than MMC registers are handled by NoMapper.
    if (address < 0x8000) {
      super.write(address, value);
      return;
    }

    // Read-modify-write instructions such as INC write twice, on consecutive
    // cycles (first the old value, then the new one). The serial port only
    // sees the first of those writes, except that a reset always works. Some
    // games (e.g. Bill & Ted's Excellent Adventure) rely on this.
    const cycle = this.nes.cpu.cycles;
    const isConsecutive = cycle - this.lastWriteCycle === 1;
    this.lastWriteCycle = cycle;

    if ((value & 128) !== 0) {
      // Reset the shift register. Whatever the address, this also selects
      // PRG mode 3 (last bank fixed at $C000).
      this.regBufferCounter = 0;
      this.regBuffer = 0;
      if (this.prgSwitchingArea !== 1 || this.prgSwitchingSize !== 1) {
        this.prgSwitchingArea = 1;
        this.prgSwitchingSize = 1;
        this._syncPrg();
      }
    } else if (!isConsecutive) {
      // Shift in one bit, least significant first.
      this.regBuffer |= (value & 1) << this.regBufferCounter;
      this.regBufferCounter++;

      if (this.regBufferCounter === 5) {
        // Use the buffered value:
        this.setReg(this.getRegNumber(address), this.regBuffer);

        // Reset buffer:
        this.regBuffer = 0;
        this.regBufferCounter = 0;
      }
    }
  }

  setReg(reg, value) {
    const rom = this.nes.rom;

    switch (reg) {
      case 0:
        // Control register: CPPMM
        //   MM: mirroring, PP: PRG bank mode, C: CHR bank mode
        // (setMirroring() does nothing if the mirroring hasn't changed.)
        this.mirroring = value & 3;
        this.nes.ppu.setMirroring(
          [
            rom.SINGLESCREEN_MIRRORING, // 0: only the first nametable
            rom.SINGLESCREEN_MIRRORING2, // 1: only the second nametable
            rom.VERTICAL_MIRRORING,
            rom.HORIZONTAL_MIRRORING,
          ][this.mirroring],
        );

        this.prgSwitchingArea = (value >> 2) & 1;
        this.prgSwitchingSize = (value >> 3) & 1;
        this.vromSwitchingSize = (value >> 4) & 1;

        // The bank registers stay the same, but the new modes can map them
        // differently.
        this._syncPrg();
        this._syncChr();
        break;

      case 1:
        // CHR bank 0. On boards with more than 256 KB of PRG-ROM, bit 4 is
        // (also) an extra PRG-ROM address bit.
        this.chrBank0 = value;
        this.romSelectionReg0 = (value >> 4) & 1;
        this._syncChr();
        if (this.usesSuromPrgBanking()) {
          this._syncPrg();
        }
        break;

      case 2:
        // CHR bank 1 (only used in 4 KB CHR mode).
        this.chrBank1 = value;
        this.romSelectionReg1 = (value >> 4) & 1;
        this._syncChr();
        break;

      default:
        // PRG bank
        this.romBankSelect = value & 0xf;
        this.romBankSelectValid = true;
        this._syncPrg();
        break;
    }
  }

  // Map the PRG-ROM banks selected by the registers.
  _syncPrg() {
    if (!this.romBankSelectValid) return;

    // `selected` is a 16 KB bank number. `first` and `last` are the banks
    // that modes 2 and 3 fix in place.
    let selected, first, last;
    if (this.usesSuromPrgBanking()) {
      // SUROM uses CHR-RAM, so CHR bank 0 bit 4 is available as the outer
      // PRG-ROM address bit. Each outer page contains sixteen 16 KB banks.
      first = this.romSelectionReg0 << 4;
      last = first + 15;
      selected = first + this.romBankSelect;
    } else {
      let base = 0;
      if (this.nes.rom.romCount >= 32) {
        base =
          this.vromSwitchingSize === 0
            ? this.romSelectionReg0 << 5
            : (this.romSelectionReg0 | (this.romSelectionReg1 << 1)) << 4;
      }
      first = 0;
      last = this.nes.rom.romCount - 1;
      selected = base + this.romBankSelect;
    }

    if (this.prgSwitchingSize === 0) {
      // Modes 0 and 1 switch 32 KB at once, ignoring the bank's low bit.
      this._mapPrg(selected & ~1, selected | 1);
    } else if (this.prgSwitchingArea === 0) {
      // Mode 2 fixes the first bank at $8000 and switches $C000.
      this._mapPrg(first, selected);
    } else {
      // Mode 3 fixes the last bank at $C000 and switches $8000.
      this._mapPrg(selected, last);
    }
  }

  // Map 16 KB PRG-ROM banks at $8000 and $C000, skipping the (slow) copy for
  // ones that are already there.
  _mapPrg(low, high) {
    if (low !== this.mappedPrgLow) {
      this.loadRomBank(low, 0x8000);
      this.mappedPrgLow = low;
    }
    if (high !== this.mappedPrgHigh) {
      this.loadRomBank(high, 0xc000);
      this.mappedPrgHigh = high;
    }
  }

  // Map the CHR-ROM banks selected by the registers. (Does nothing with
  // CHR-RAM: loadVromBank() ignores cartridges without CHR-ROM.)
  _syncChr() {
    if (this.vromSwitchingSize === 0) {
      // 8 KB mode: CHR bank 0 selects a pair of 4 KB banks, ignoring the
      // low bit.
      if (this.chrBank0 !== null) {
        this.loadVromBank(this.chrBank0 & ~1, 0x0000);
        this.loadVromBank(this.chrBank0 | 1, 0x1000);
      }
    } else {
      if (this.chrBank0 !== null) this.loadVromBank(this.chrBank0, 0x0000);
      if (this.chrBank1 !== null) this.loadVromBank(this.chrBank1, 0x1000);
    }
  }

  isSurom() {
    return this.nes.rom.romCount === 32 && this.nes.rom.vromCount === 0;
  }

  usesSuromPrgBanking() {
    return this.isSurom() && this.vromSwitchingSize === 0;
  }

  // Returns the register number from the address written to:
  getRegNumber(address) {
    if (address >= 0x8000 && address <= 0x9fff) {
      return 0;
    } else if (address >= 0xa000 && address <= 0xbfff) {
      return 1;
    } else if (address >= 0xc000 && address <= 0xdfff) {
      return 2;
    } else {
      return 3;
    }
  }

  loadROM() {
    if (!this.nes.rom.valid) {
      throw new Error("MMC1: Invalid ROM! Unable to load.");
    }

    // Load PRG-ROM:
    this.loadRomBank(0, 0x8000); //   First ROM bank..
    this.loadRomBank(this.nes.rom.romCount - 1, 0xc000); // ..and last ROM bank.

    // Load CHR-ROM:
    this.loadCHRROM();

    // Load Battery RAM (if present):
    this.loadBatteryRam();

    // Do Reset-Interrupt:
    this.nes.cpu.requestIrq(this.nes.cpu.IRQ_RESET);
  }

  toJSON() {
    let s = super.toJSON();
    s.mirroring = this.mirroring;
    s.oneScreenMirroring = this.oneScreenMirroring;
    s.prgSwitchingArea = this.prgSwitchingArea;
    s.prgSwitchingSize = this.prgSwitchingSize;
    s.vromSwitchingSize = this.vromSwitchingSize;
    s.romSelectionReg0 = this.romSelectionReg0;
    s.romSelectionReg1 = this.romSelectionReg1;
    s.romBankSelect = this.romBankSelect;
    s.romBankSelectValid = this.romBankSelectValid;
    s.chrBank0 = this.chrBank0;
    s.chrBank1 = this.chrBank1;
    s.regBuffer = this.regBuffer;
    s.regBufferCounter = this.regBufferCounter;
    return s;
  }

  fromJSON(s) {
    super.fromJSON(s);
    this.mirroring = s.mirroring;
    this.oneScreenMirroring = s.oneScreenMirroring;
    this.prgSwitchingArea = s.prgSwitchingArea;
    this.prgSwitchingSize = s.prgSwitchingSize;
    this.vromSwitchingSize = s.vromSwitchingSize;
    this.romSelectionReg0 = s.romSelectionReg0;
    this.romSelectionReg1 = s.romSelectionReg1;
    this.romBankSelect = s.romBankSelect;
    // Older states contain romBankSelect but never updated it after register
    // writes. Preserve their restored CPU windows until register 3 is written.
    this.romBankSelectValid = s.romBankSelectValid === true;
    this.chrBank0 = s.chrBank0 ?? null;
    this.chrBank1 = s.chrBank1 ?? null;
    this.mappedPrgLow = -1;
    this.mappedPrgHigh = -1;
    this.regBuffer = s.regBuffer;
    this.regBufferCounter = s.regBufferCounter;
  }
}

export default Mapper1;
