# KL28Z Emulator: the simple version

This is a pretend KL28Z board that runs in your browser. Use it when you don't have the real board.

## How to use it

1. Build your lab in Keil like normal (F7).
2. Double-click `KL28Z Emulator.html`. It opens in Chrome or Edge.
3. Click **Open program…** and pick the `.axf` file from your lab's `Objects` folder, for example `Objects\Lab7.axf`. You can also drag the file onto the page.
4. It starts running straight away.

If you change your code, build again in Keil. The page notices the new file and restarts by itself (Chrome and Edge only).

## What's on the page

- **Board**: the RGB LED on the KL28Z.
- **Lab shield**: LEDs 1 to 5, buttons B1 to B5, and the two knobs VR1 and VR2 as sliders.
  - Click and hold a button to press it, or use keys 1 to 5 on your keyboard.
- **Serial terminal**: this replaces CoolTerm. Click inside it and type.
- **Watch variables**: type the name of a global variable (like `scaled`) to see its value live.
- **Processor**: where the program is right now. You can also pause it when it reaches a function.
- **Pins in use**: what each pin is set up as.
- **Messages**: warnings about mistakes that would break the real board, like forgetting to turn on a port's clock.

## Buttons at the top

- **Run / Pause**: start and stop.
- **Step**: run one instruction.
- **Reset**: same as the reset button on the board.
- **Speed**: slow it down to see what's happening, or speed it up to skip waiting.

## Things to know

- It runs your real compiled program, so if it works here it should work on the board.
- It has been tested with labs 1, 2, 3, 5, 6 and 7. It has not been compared side by side with the real board.
- It only knows the hardware those labs use: LEDs, buttons, timers, PWM, the ADC and the serial port. Things like I2C and SPI are not there.
- It pauses when the browser tab is in the background.
- Only global variables can be watched, not ones declared inside a function.

## If something looks wrong

Check the **Messages** box first. If a new lab uses hardware the emulator doesn't have, it will say so there.
