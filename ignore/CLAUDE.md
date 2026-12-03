# KL28Z Emulator: guidance for agents

A browser emulator for the NXP FRDM-KL28Z board (MKL28Z512VLL7, Cortex-M0+) plus the university lab shield. It runs the unmodified `.axf` that Keil uVision builds, so the owner can work on embedded-systems labs without the physical board.

## Layout

| Path | What it is |
|---|---|
| `KL28Z Emulator.html` | The deliverable. One self-contained page, generated. **Never edit it by hand.** |
| `src/core.js` | The machine: CPU, memory, interrupts, peripherals, ELF/HEX loader. No DOM code. Works in Node and in the browser. |
| `src/ui.html` | The page: board view, serial terminal, watch panel, run control. Loads `core.js` with a script tag. |
| `build.js` | Inlines `core.js` into `ui.html` and writes `KL28Z Emulator.html`. |
| `test/run.js` | Headless runner (Node). Runs an `.axf` and prints LED changes, serial output and warnings. |
| `test/browser.js` | Drives the built page in headless Chrome over the DevTools protocol and saves a screenshot. |
| `ignore/` | These notes. |

## Commands

```bash
node build.js                                   # rebuild the page after any change in src/
node test/run.js <file.axf> <seconds> [script]  # headless run
node build.js --selftest <file.axf> "<js>" <out.html>   # page that loads a program by itself
node test/browser.js <out.html> <shot.png> <seconds> "<js>"
```

Script syntax for `test/run.js` is a comma list of `time:action`:

```
"1.0:press B1,1.2:release B1,2:pot VR1 0.8,3:type faster\r\n"
```

Set `WATCH=name1,name2` to print global variables at the end.

The lab programs live in `D:\Projects\9 - Embedded Systems\My Labs\<lab folder>\Objects\LabN.axf`.

## How the core works

- **CPU**: `Emulator.step()` decodes one ARMv6-M Thumb instruction with a switch on the top five bits. Registers are an `Int32Array`; flags are separate fields `N Z C V`. `pc` is always the address of the next instruction and is kept unsigned.
- **Time** is counted in CPU cycles (`emu.cycles`). Everything timed (SysTick, LPIT, TPM, UART frames, ADC conversions, button bounce) is an entry in one sorted event queue: `emu.schedule(atCycle, fn)` and `emu.cancel(ev)`. `run()` executes instructions up to the next event.
- **Interrupts**: peripherals call `emu.setIrq(n, level)` with a level. A rising edge latches `pend[]`; a line still high at exception return re-pends. `irqCheck` must be set whenever anything that could let an exception fire changes.
- **Faults**: `emu.fault(msg)` throws; `run()` catches it and enters HardFault. With `pauseOnFault` the machine then stops with `stopReason = 'hardfault'` so the page can show where it happened.
- **Peripherals** are small classes with `read(off)`, `write(off, v)` and `reset()`, mapped by 4 KB page in `emu.devices`. Access is always done as 32-bit; `ioRead`/`ioWrite` handle byte and halfword access.
- **Clocks**: `Scg` gives the core clock; `emu.funcClk(pcc, index)` gives a peripheral's function clock from its PCC entry. Any write that can change a clock goes through `emu.clockUpdate()`, which settles and reschedules the timers.
- **Board wiring** (which LED, button and pot is on which pin) is the `BOARD` table at the top of `core.js`. Both the page and the tests read it.
- **Warnings**: `emu.warnOnce(key, text)` reports things that would go wrong on the real board, such as using a port with its clock gate off. Write them for a student to read.

## Adding a peripheral

1. Find the base address, register layout and IRQ number in `RTE/Device/MKL28Z512VLL7/MKL28Z7.h` inside any lab folder.
2. Write a class in `core.js` beside the others and map its page in the `Emulator` constructor. Remove the page from `STUB_PAGES`.
3. If it has a timer, add it to `this.clocked` and give it `settle()` and `resched()`.
4. If it connects to something the user sees, add that to `BOARD` and to `ui.html`.
5. Run every lab's `.axf` through `test/run.js` again, then `node build.js`.

## Rules

- Edit `src/`, then run `node build.js`. The built page must stay a single file with no network requests.
- Keep `core.js` free of DOM code so it stays testable in Node.
- Do not edit files inside the lab folders. They are coursework repositories.
- When behaviour is uncertain, prefer what the real chip does and say so in a warning. Do not invent register behaviour silently.
- After any CPU or interrupt change, re-run Lab 7. It runs the RTX5 kernel and is the strictest test of exceptions and stack switching.

## What was verified, and what was not

Verified by running the owner's compiled labs headless and in headless Chrome (December 2026):

| Lab | Result |
|---|---|
| 1, 2 | RGB LED sequence, SysTick-timed, correct periods |
| 3 | Shield LEDs chase, B1 reverses direction, B5 interrupt taken |
| 5 | TPM0 PWM colour cycle, LPIT rate changes on B1 |
| 6 | ADC reads both pots, `vr1`, `vr2` and `scaled` correct, flash times follow the pots |
| 7 | RTX threads and message queue, serial prompt, `faster` / `slower`, "not recognised" |

Not verified: a side-by-side comparison with the physical board. The board was unplugged before that could be done.

Known gaps:

- Not modelled: I2C, SPI, DAC, comparators, USB, RTC, LPTMR, DMA, INTMUX, low-power modes. The watchdog never fires.
- PWM is represented by duty cycle, not by edges. TPM channel flags are raised once per counter period.
- Cycle counts per instruction are approximate.
- A port used with its clock gate off only produces a warning. The real chip is believed to HardFault; that has not been confirmed on hardware.
- A floating input reads 0, with a warning. On the board it reads noise.
- The pot ranges (about 1.69 V and 1.73 V at full travel) come from the constants `VR1_MAX` and `VR2_MAX` the owner measured in Lab 6.
