# KL28Z Emulator: agent notes

The full guidance is in `CLAUDE.md` in this folder. Read it before changing anything. The essentials:

- This is a browser emulator for the NXP FRDM-KL28Z board and its lab shield. It runs the `.axf` files Keil builds.
- `KL28Z Emulator.html` is generated. Edit `src/core.js` (the machine) or `src/ui.html` (the page), then run `node build.js`.
- `src/core.js` must stay free of DOM code so it can be tested in Node.
- Test with `node test/run.js <file.axf> <seconds> [script]`. The lab programs are in `D:\Projects\9 - Embedded Systems\My Labs\<lab folder>\Objects\`.
- After any change to the CPU or interrupt code, re-run Lab 7. It runs the RTX5 kernel and catches the most mistakes.
- Do not edit anything inside the lab folders. They are coursework repositories.
