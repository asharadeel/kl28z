# KL28Z Emulator: guidance for agents

A browser emulator for the NXP FRDM-KL28Z board (MKL28Z512VLL7, Cortex-M0+) plus the university lab shield. It runs the unmodified `.axf` that Keil uVision builds, so the owner can work on embedded-systems labs without the physical board.

## Layout

| Path | What it is |
|---|---|
| `KL28Z Emulator.html` | The deliverable. One self-contained page, generated. **Never edit it by hand.** |
| `src/core.js` | The machine: CPU, memory, interrupts, peripherals, ELF/HEX loader. No DOM code. Works in Node and in the browser. |
| `src/ui.html` | The page: board view, serial terminal, watch panel, run control. Loads `core.js` with a script tag. |
| `src/editor.js` | `CodeEditor`: the code editor component (folder tree, C colouring, line numbers, save). No dependencies and no knowledge of the emulator; the owner wants to reuse it elsewhere, so keep it that way. Its API is described at the top of the file. |
| `build.js` | Inlines `core.js` and `editor.js` into `ui.html` and writes `KL28Z Emulator.html`. |
| `test/run.js` | Headless runner (Node). Runs an `.axf` and prints LED changes, serial output and warnings. |
| `test/browser.js` | Drives the built page in headless Chrome over the DevTools protocol and saves a screenshot. |
| `test/cpu/diff.js` | Differential CPU test: random instruction sequences run here and on the Unicorn engine must agree. |
| `test/cpu/run.js` | Interrupt and fault scenarios (built with armclang). Prints the emulator trace; comparing against Arm's FVP model needs a licence that is not installed. |
| `test/periph/run.js` | Builds `test/periph/main.c` against NXP's SDK drivers from the Keil device pack and checks what the drivers read from the emulated hardware. |
| `ignore/` | These notes. |

## Commands

```bash
node build.js                                   # rebuild the page after any change in src/
node test/run.js <file.axf> <seconds> [script]  # headless run
node build.js --selftest <file.axf> "<js>" <out.html>   # page that loads a program by itself
node test/browser.js <out.html> <shot.png> <seconds> "<js>"
node test/periph/run.js                         # peripheral checks (needs Keil's armclang and the MKL28Z7 pack)
PYLIB=<folder with unicorn> node test/cpu/diff.js 60000 1   # CPU check (pip install unicorn)
```

Script syntax for `test/run.js` is a comma list of `time:action`:

```
"1.0:press B1,1.2:release B1,2:pot VR1 0.8,3:type faster\r\n"
```

Set `WATCH=name1,name2` to print global variables at the end.

The lab programs live in `D:\Projects\9 - Embedded Systems\My Labs\<lab folder>\Objects\LabN.axf`.

## How the core works

- **CPU**: `Emulator.step()` decodes one ARMv6-M Thumb instruction with a switch on the top five bits. Registers are an `Int32Array`; flags are separate fields `N Z C V`. `pc` is always the address of the next instruction and is kept unsigned.
- **Real-time events**: `emu.after(seconds, fn)` is for things that tick in real time whatever the CPU clock is (LPTMR, RTC, watchdog, sensors). `clockUpdate()` re-times them when the core clock changes. Schedule them a hair (1e-7 s) after the boundary they represent, or rounding can make an event fire before its own deadline and loop forever.
- **Sized writes**: a device may define `writeSized(off, v, size)` when the access width matters (CRC data, watchdog keys).
- **I2C**: `emu.i2c[n].bus` maps a 7-bit address to a slave object with `start(read)`, `write(byte)` (returns true for ACK), `read()` and `stop()`. The two sensors extend `I2cSensor`.
- **Sensors and inputs**: `emu.sense` holds what the board is experiencing (`ax ay az` in g, `mx my mz` in microtesla, `gx gy gz` in degrees/second, `light` 0..1, `touch` null or 0..1). `emu.setTilt(pitch, roll)` fills the acceleration and field.
- **Interrupts above 31** go through `Intmux` exactly as on the chip; a program that never enables INTMUX0 never sees them.
- **Time** is counted in CPU cycles (`emu.cycles`). Everything timed (SysTick, LPIT, TPM, UART frames, ADC conversions, button bounce) is an entry in one sorted event queue: `emu.schedule(atCycle, fn)` and `emu.cancel(ev)`. `run()` executes instructions up to the next event.
- **Interrupts**: peripherals call `emu.setIrq(n, level)` with a level. A rising edge latches `pend[]`; a line still high at exception return re-pends. `irqCheck` must be set whenever anything that could let an exception fire changes.
- **Faults**: `emu.fault(msg)` throws; `run()` catches it and enters HardFault. With `pauseOnFault` the machine then stops with `stopReason = 'hardfault'` so the page can show where it happened.
- **Peripherals** are small classes with `read(off)`, `write(off, v)` and `reset()`, mapped by 4 KB page in `emu.devices`. Access is always done as 32-bit; `ioRead`/`ioWrite` handle byte and halfword access.
- **Clocks**: `Scg` gives the core clock; `emu.funcClk(pcc, index)` gives a peripheral's function clock from its PCC entry. Any write that can change a clock goes through `emu.clockUpdate()`, which settles and reschedules the timers.
- **Board wiring** (which LED, button and pot is on which pin) is the `BOARD` table at the top of `core.js`. Both the page and the tests read it.
- **Page features outside the core** (`ui.html`): the Board picture / Simple mode switch (`showView`), the two SVG drawings with lettered labels (the `KEYS` table also fills the "What is what" legend; keep `ignore/README.md` and the root `README.md` in step with it), the linked folder (File System Access API, handle kept in IndexedDB, read-write permission), the program list and the code editor. The page only gives `CodeEditor` a `read` and a `write` function backed by the folder's file handles (`srcFiles`) and calls `editor.setFiles()` after each scan. Do not write the text `</script>` anywhere inside `core.js` or `editor.js`, not even in a comment: the files are inlined into the page and it would end the script there. The editor itself (tree, colouring, typing keys, save) was checked in headless Chrome with fake `read`/`write` functions. Linking a folder and saving cannot be driven by `test/browser.js` because the browser's folder picker needs a person; that path has not been exercised automatically.
- **Stored in the browser**: every `localStorage`/`sessionStorage` key starts with `kl28z` and the IndexedDB database is `kl28z`, because the page is served under `ashars.co.uk/kl28z` and shares storage with the owner's other pages. "Clear cache" removes only those. Never call `localStorage.clear()`.
- **Windows**: each panel is a `<section data-win="key">`; the `WINDOWS` table in `ui.html` fills the Config drop-down and `showWindow(key, on)` shows or hides one.
- **`window.kl28z`**: a small API for anything that can run script in the tab (browser automation, an extension, the console): `load(buffer, name)`, `run()`, `pause()`, `reset()`, `press(id)`, `release(id)`, `pot(id, 0..1)`, `type(text)`, `serial()`, `leds()`, `state()`, `window(key, show)`, `editor`. Outside the browser, use `node test/run.js`.
- **Version**: `build.js` stamps `1.n` into the page, where n is the commit count plus one (the commit the build goes into). So build, then commit source and built page together in one commit; a separate "rebuild" commit makes the number lag.
- **Download password**: the Download button compares a SHA-256 hash (`PASS_HASHES`, one per accepted password). It only deters casual visitors; the repository and the page are public.
- `emu.extAnalog[channel] = volts` feeds a voltage to any ADC channel (the page's spare sliders).
- **Warnings**: `emu.warnOnce(key, text)` reports things that would go wrong on the real board, such as using a port with its clock gate off. Write them for a student to read.

## Adding a peripheral

1. Find the base address, register layout and IRQ number in `RTE/Device/MKL28Z512VLL7/MKL28Z7.h` inside any lab folder. Reset values are in `MKL28Z7.xml` and reference driver code in `drivers/`, both under `%LOCALAPPDATA%ArmPacksNXPMKL28Z7_DFP	.0.1`.
2. Write a class in `core.js` beside the others and map its page in the `Emulator` constructor. Remove the page from `STUB_PAGES`.
3. If it has a timer, add it to `this.clocked` and give it `settle()` and `resched()`.
4. If it connects to something the user sees, add that to `BOARD` and to `ui.html`.
5. Add a check to `test/periph/main.c` that drives it through NXP's own driver, and run `node test/periph/run.js`.
6. Run every lab's `.axf` through `test/run.js` again, then `node build.js`.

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

Also verified:

- CPU instructions: 60000 random cases against the Unicorn engine, 0 mismatches (`test/cpu/diff.js`).
- Interrupts and faults: the trace from `test/cpu/run.js` (priorities, preemption, PendSV/SysTick ordering, PSP/MSP, PRIMASK, HardFault escalation, NMI) was read against the ARMv6-M rules by hand. It was not compared with a reference model.
- Peripherals: 20 checks through NXP's SDK drivers (`test/periph/run.js`): I2C to both sensors and a NAK, accelerometer and gyroscope values, touch slider, light sensor, DAC to ADC loopback, three CRC standards, LPTMR0, LPTMR1 through INTMUX0, RTC seconds and date rollover, watchdog refresh and reset.

Not verified: a side-by-side comparison with the physical board. The board was unplugged before that could be done.

Assumptions that came from memory or inference, not from a document or the hardware:

- SW2 = PTA4 and SW3 = PTE4 (the schematic shows the two buttons on those pins; which is called SW2 is from the NXP SDK naming).
- The light sensor reads a higher voltage in brighter light.
- LPTMR clock choice 0 is the 8 MHz slow IRC.
- The Arduino header table (`BOARD.header`) was rebuilt from the user guide and matches the lab shield wiring, but not every pin was confirmed.
- Shield LED polarity: the course driver code (`led.c`) says active low and the emulator follows it; the handout photo labels them active high. The page has a switch.
- The shield's LCD, rotary encoder and VR3 are drawn but not emulated: no lab so far uses them and their pins are not known.
- The gyroscope is on the schematic; whether it is fitted on every board is not known.
- Touch counts follow a physical formula with a 20 pF pad; real counts will differ in size, not in behaviour.

Known gaps:

- Not modelled: USB, FlexIO, comparators, SAI, EMVSIM, DMA, flash programming, I2C and SPI slave modes, LPTMR pulse counting, TSI hardware triggers, DAC buffer modes, low-power modes. Their registers hold what is written, starting from the reset values in NXP's SVD file.
- Simplified: LPSPI (transfers finish instantly, nothing is connected), TRNG (always ready), watchdog (no window mode, no unlock timing; it pauses while the CPU sleeps in WFI).
- The board picture in the page is a drawing with approximate part positions.
- PWM is represented by duty cycle, not by edges. TPM channel flags are raised once per counter period.
- Cycle counts per instruction are approximate.
- A port used with its clock gate off only produces a warning. The real chip is believed to HardFault; that has not been confirmed on hardware.
- A floating input reads 0, with a warning. On the board it reads noise.
- The pot ranges (about 1.69 V and 1.73 V at full travel) come from the constants `VR1_MAX` and `VR2_MAX` the owner measured in Lab 6.
