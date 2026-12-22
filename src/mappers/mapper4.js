import Mapper0 from "./mapper0.js";

// MMC3 / TxROM (TSROM, TLSROM, TQROM, etc.)
// Used by games like Super Mario Bros. 2, Super Mario Bros. 3, Kirby's Adventure.
// Fine-grained bank switching: two 8 KB switchable PRG-ROM banks, two 2 KB + four
// 1 KB CHR banks. Provides a scanline-counting IRQ for split-screen effects and
// software-switchable H/V nametable mirroring.
// See https://www.nesdev.org/wiki/MMC3
class Mapper4 extends Mapper0 {
  static mapperName = "MMC3";

  constructor(nes) {
    super(nes);
    // $8000: which bank register the next $8001 write goes to, and the
    // layout of the PRG and CHR banks.
    this.command = 0;
    this.prgAddressSelect = 0;
    this.chrAddressSelect = 0;
    // The bank registers, R0-R7: two 2 KB CHR banks, four 1 KB CHR banks and
    // two 8 KB PRG banks. The initial values match loadROM(). null means
    // unknown, after loading a save state from a version that didn't save
    // them.
    this.bankRegs = [0, 2, 4, 5, 6, 7, 0, 1];
    // Scanline counter (see clockIrqCounter()).
    this.irqCounter = 0;
    this.irqLatchValue = 0;
    this.irqReload = false;
    this.irqEnable = 0;
  }

  write(address, value) {
    // Writes to addresses other than MMC registers are handled by NoMapper.
    if (address < 0x8000) {
      super.write(address, value);
      return;
    }

    switch (address & 0xe001) {
      case 0x8000: {
        // Bank select. Bit 6 swaps the PRG banks at $8000 and $C000, and
        // bit 7 swaps the two halves of the pattern tables. Both take effect
        // immediately, using the banks already in the registers.
        const prgSelect = (value >> 6) & 1;
        const chrSelect = (value >> 7) & 1;
        const prgChanged = prgSelect !== this.prgAddressSelect;
        const chrChanged = chrSelect !== this.chrAddressSelect;
        this.command = value & 7;
        this.prgAddressSelect = prgSelect;
        this.chrAddressSelect = chrSelect;
        if (prgChanged) {
          this._mapFixedPrgBank();
          this._mapBank(6);
        }
        if (chrChanged) {
          for (let reg = 0; reg < 6; reg++) this._mapBank(reg);
        }
        break;
      }

      case 0x8001:
        // Page number for command
        this.executeCommand(this.command, value);
        break;

      case 0xa000:
        // Mirroring select. Cartridges with their own RAM for four
        // nametables (e.g. Gauntlet) aren't affected by it.
        if (this.nes.rom.fourScreen) break;
        if ((value & 1) !== 0) {
          this.nes.ppu.setMirroring(this.nes.rom.HORIZONTAL_MIRRORING);
        } else {
          this.nes.ppu.setMirroring(this.nes.rom.VERTICAL_MIRRORING);
        }
        break;

      case 0xa001:
        // SaveRAM Toggle
        // TODO
        //nes.getRom().setSaveState((value&1)!=0);
        break;

      case 0xc000:
        // IRQ latch: the value the counter gets reloaded with.
        this.irqLatchValue = value;
        break;

      case 0xc001:
        // IRQ reload: reload the counter from the latch the next time it's
        // clocked. (The value written doesn't matter.)
        this.irqCounter = 0;
        this.irqReload = true;
        break;

      case 0xe000:
        // IRQ Control Reg 0: disable IRQs, and acknowledge (release the CPU's
        // IRQ line for) any IRQ that is pending.
        // See https://www.nesdev.org/wiki/MMC3#IRQ_disable_($E000-$FFFE,_even)
        this.irqEnable = 0;
        this.nes.cpu.clearIrq();
        break;

      case 0xe001:
        // IRQ Control Reg 1 (enable)
        this.irqEnable = 1;
        break;

      // No default needed: the 0xE001 mask maps every address >= $8000
      // to one of the eight cases above.
    }
  }

  // Set bank register R0-R7.
  executeCommand(cmd, arg) {
    this.bankRegs[cmd] = arg;
    this._mapBank(cmd);
  }

  // Map the bank selected by register R0-R7 into the CPU's or PPU's memory.
  // See https://www.nesdev.org/wiki/MMC3#Bank_select_($8000-$9FFE,_even)
  _mapBank(reg) {
    const bank = this.bankRegs[reg];
    if (bank === null) return;

    if (reg === 6) {
      // 8 KB PRG bank at $8000, or $C000 if swapped.
      this.load8kRomBank(bank, this.prgAddressSelect === 0 ? 0x8000 : 0xc000);
    } else if (reg === 7) {
      this.load8kRomBank(bank, 0xa000);
    } else if (reg < 2) {
      // 2 KB CHR banks, normally in the first pattern table. The bank number
      // is in units of 1 KB, with the low bit ignored.
      const base =
        (this.chrAddressSelect === 0 ? 0x0000 : 0x1000) + reg * 0x800;
      this.loadChrBank(bank & ~1, base);
      this.loadChrBank(bank | 1, base + 0x400);
    } else {
      // 1 KB CHR banks, normally in the second pattern table.
      const base = this.chrAddressSelect === 0 ? 0x1000 : 0x0000;
      this.loadChrBank(bank, base + (reg - 2) * 0x400);
    }
  }

  // The second-to-last PRG bank is always mapped, at whichever of $8000 and
  // $C000 isn't switchable.
  _mapFixedPrgBank() {
    this.load8kRomBank(
      (this.nes.rom.romCount - 1) * 2,
      this.prgAddressSelect === 0 ? 0xc000 : 0x8000,
    );
  }

  // Map a 1 KB CHR bank. MMC3 variants that wire up the bank number's bits
  // differently override this.
  loadChrBank(bank, address) {
    this.load1kVromBank(bank, address);
  }

  loadROM() {
    if (!this.nes.rom.valid) {
      throw new Error("MMC3: Invalid ROM! Unable to load.");
    }

    // Load hardwired PRG banks (0xC000 and 0xE000):
    this.load8kRomBank((this.nes.rom.romCount - 1) * 2, 0xc000);
    this.load8kRomBank((this.nes.rom.romCount - 1) * 2 + 1, 0xe000);

    // Load swappable PRG banks (0x8000 and 0xA000):
    this.load8kRomBank(0, 0x8000);
    this.load8kRomBank(1, 0xa000);

    // Load CHR-ROM:
    this.loadCHRROM();

    // Load Battery RAM (if present):
    this.loadBatteryRam();

    // Do Reset-Interrupt:
    this.nes.cpu.requestIrq(this.nes.cpu.IRQ_RESET);
  }

  // See Mapper0.irqClocksUntilIrq().
  irqClocksUntilIrq() {
    if (this.irqEnable !== 1) return Infinity;
    if (this.irqCounter === 0 || this.irqReload) {
      // The next clock reloads the counter, which then counts down to 0.
      return this.irqLatchValue + 1;
    }
    return this.irqCounter;
  }

  // The counter is reloaded from the latch when it's 0 (or a reload was
  // requested), and otherwise counts down. An IRQ is raised if that leaves it
  // at 0. It keeps counting while IRQs are disabled.
  // See https://www.nesdev.org/wiki/MMC3#IRQ_Specifics
  clockIrqCounter() {
    if (this.irqCounter === 0 || this.irqReload) {
      this.irqCounter = this.irqLatchValue;
      this.irqReload = false;
    } else {
      this.irqCounter--;
    }
    if (this.irqCounter === 0 && this.irqEnable === 1) {
      this.nes.cpu.requestIrq(this.nes.cpu.IRQ_NORMAL);
    }
  }

  toJSON() {
    let s = super.toJSON();
    s.command = this.command;
    s.prgAddressSelect = this.prgAddressSelect;
    s.chrAddressSelect = this.chrAddressSelect;
    s.bankRegs = this.bankRegs.slice();
    s.irqCounter = this.irqCounter;
    s.irqLatchValue = this.irqLatchValue;
    s.irqEnable = this.irqEnable;
    s.irqReload = this.irqReload;
    return s;
  }

  fromJSON(s) {
    super.fromJSON(s);
    this.command = s.command;
    this.prgAddressSelect = s.prgAddressSelect;
    this.chrAddressSelect = s.chrAddressSelect;
    this.bankRegs = s.bankRegs ? s.bankRegs.slice() : new Array(8).fill(null);
    this.irqCounter = s.irqCounter;
    this.irqLatchValue = s.irqLatchValue;
    this.irqEnable = s.irqEnable;
    this.irqReload = s.irqReload === true;
  }
}

export default Mapper4;
