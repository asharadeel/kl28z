# KL28Z Web Emulator

A browser emulator for the NXP FRDM-KL28Z board (MKL28Z512VLL7, Arm Cortex-M0+) and a university lab shield. It runs the unmodified `.axf` file that Keil uVision builds, so embedded-systems labs can be worked on without the physical board.

> **This project is vibecoded.** The code, tests and documentation were written by an AI assistant (Claude) under my direction. I did not write or review it line by line. It has been tested against my own lab programs and against NXP's driver code, but it has never been compared side by side with a real board. Treat it as a study aid, not as a reference implementation.

## Use it

1. Open `KL28Z Emulator.html` in Chrome or Edge. It is one self-contained file and needs no install and no internet.
2. Click **Open program…** and pick the `.axf` from your Keil project's `Objects` folder, or drag it onto the page.
3. The program starts running. Rebuild in Keil and the page reloads it by itself.

**Link folder…** lets you pick the folder that holds all your labs once. Every built program in it is then listed in a drop-down, the page remembers the folder, and a green **Connected** light shows it is linked. **Unlink** forgets the folder again. The built-in **Code editor** shows that folder's `.c` and `.h` files as a folder tree on the left, colours the C code, and saves to the real files. You can edit several files and save them together (Ctrl+S) or discard the changes. The page cannot compile: after saving, build in Keil (F7).

## What is on the page

- **Board**, in two modes: **Board picture** (drawings of the board and the shield with live pins, clickable buttons, touch pad and sensors, and lettered labels with a key) and **Simple** (just the LEDs, buttons and knobs).
- **Lab shield**: five LEDs, five buttons, two potentiometers, plus spare voltage sliders for any other ADC channel.
- **Serial terminal** on LPUART0, watch variables, processor state, pin table, and messages about mistakes that would break the real board.

## What is emulated

- The CPU, interrupts, SysTick and clocks. RTX5 programs run because the kernel's own code runs unmodified.
- On the board: RGB LED, SW1 to SW3, light sensor, touch slider, FXOS8700CQ accelerometer/magnetometer and FXAS21002 gyroscope over I2C, USB serial port.
- Chip peripherals: PORT/GPIO, PCC, SCG, LPUART, LPIT, TPM, ADC, DAC, LPI2C, TSI, LPTMR, RTC, watchdog, CRC, INTMUX, and simplified LPSPI and TRNG.
- Not emulated: USB, FlexIO, comparators, audio, DMA, flash programming and low-power modes, and on the shield the LCD, rotary encoder and VR3.

A plain-language manual with a key to every lettered part is in [`ignore/README.md`](ignore/README.md).

## Develop

```bash
node build.js                                   # rebuild the page after changing src/
node test/run.js <file.axf> <seconds> [script]  # run a program without a browser
node test/periph/run.js                         # peripheral checks (needs Keil's armclang and the MKL28Z7 pack)
```

`src/core.js` is the machine, `src/ui.html` is the page, and `src/editor.js` is the code editor, a stand-alone component with no dependencies that can be copied into another project (how to use it is at the top of the file). Notes for contributors and AI agents, including what was and was not verified, are in [`ignore/`](ignore/).
