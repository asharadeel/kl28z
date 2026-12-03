# KL28Z Emulator: the simple version

This is a pretend KL28Z board that runs in your browser. Use it when you don't have the real board.

## How to use it

1. Build your lab in Keil like normal (F7).
2. Double-click `KL28Z Emulator.html`. It opens in Chrome or Edge.
3. Click **Open program…** and pick the `.axf` file from your lab's `Objects` folder, for example `Objects\Lab7.axf`. You can also drag the file onto the page.
4. It starts running straight away.

If you change your code, build again in Keil. The page notices the new file and restarts by itself (Chrome and Edge only).

## What's on the page

- **Board**: a picture of the KL28Z with everything that is on it:
  - the RGB LED, which lights up like the real one
  - buttons SW2 and SW3 (keys 6 and 7), and SW1 which resets
  - a **Light** slider for the light sensor
  - a **Touch slider** you press and drag
  - **Tilt** and **Spin** sliders, which the motion sensors (accelerometer and gyroscope) pick up
  - dots along the edges showing which header pins are high or low
  - untick "board picture" if you want the small simple view instead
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
- It has the parts on the board and most of the chip: LEDs, buttons, timers, PWM, ADC, DAC, serial, I2C sensors, touch, clock (RTC) and the watchdog. USB and a few rarely used parts are not there.
- Careful with SW2: on the real board it is also the "NMI" pin until your code sets it up as a normal button, and the emulator copies that.
- If your program leaves the watchdog on and never feeds it, the board restarts about once a second. Same here.
- It pauses when the browser tab is in the background.
- Only global variables can be watched, not ones declared inside a function.

## If something looks wrong

Check the **Messages** box first. If a new lab uses hardware the emulator doesn't have, it will say so there.
