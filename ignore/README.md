# KL28Z Emulator: the simple version

This is a pretend KL28Z board that runs in your browser. Use it when you don't have the real board.

## How to use it

1. Build your lab in Keil like normal (F7).
2. Double-click `KL28Z Emulator.html`. It opens in Chrome or Edge.
3. Click **Open program** and pick the `.axf` file from your lab's `Objects` folder, for example `Objects\Lab7.axf`. You can also drag the file onto the page.
4. It starts running straight away.

If you change your code, build again in Keil. The page notices the new file and restarts by itself (Chrome and Edge only).

### The easier way: link your labs folder

1. Click **Open folder** and pick the folder that holds all your labs. Say yes when the browser asks for permission.
2. A green **Connected** light comes on, and a list at the top shows every lab you have built. Pick one to run it.
3. Next time you open the page, click **Reconnect**. The browser asks for permission again each visit.

## The two views

The **Board** box has a switch at the top:

- **Board picture** shows drawings of the board and the shield, like the photo in the lab handout. You can click the buttons on the drawings.
- **Simple** shows only the LEDs, buttons and knobs, with no drawings.

## What is what

The white letters on the drawings mean:

**On the FRDM-KL28Z (the red board)**

| Letter | Part | What it does here |
|---|---|---|
| A | 3-colour (RGB) LED | Lights up like the real one. Red is PTE29, green PTC4, blue PTE31. |
| B | Touch pad | Press and drag on it, or use the **Touch slider** bar underneath. |
| C | Reset button (SW1) | Restarts your program. |
| D | USB to PC | This is the **Serial terminal** box on the page. It replaces CoolTerm. |
| E | Debug system | On the real board this downloads your program. Here you open the `.axf` instead. |
| F | Target microcontroller | The chip your code runs on. It shows the clock speed. |
| G | Accelerometer and other sensors | Move the **Tilt** and **Spin** sliders and your code reads the change over I2C. The **Light** slider is the light sensor. |
| H | Buttons SW2 and SW3 | Click them, or press keys 6 and 7. |
| J | Headers | The dots show which pins are high (green), low (black) or PWM (orange). |

**On the lab shield (the green board)**

| Letter | Part | What it does here |
|---|---|---|
| K | LCD character display | Not emulated. |
| L | Headers | Where the shield plugs into the board. |
| M | Red LEDs 1 to 5 | Light up when your code turns them on. |
| N | Buttons B1 to B5 | Click and hold, or press keys 1 to 5. B5 has hardware debounce. |
| P | Variable resistors VR1 and VR2 | Use the **VR1** and **VR2** sliders under the drawing. The knobs turn to match. |
| Q | Rotary encoder | Not emulated. |
| R | Variable resistor VR3 | Not emulated. |

Under the VR sliders there are two **spare** sliders. Pick an ADC channel for one and it feeds that channel any voltage from 0 to 3.3 V.

## The other boxes

- **Serial terminal**: click inside it and type.
- **Watch variables**: type the name of a global variable (like `scaled`) to see its value live.
- **Processor**: where the program is right now. You can also pause it when it reaches a function.
- **Pins in use**: what each pin is set up as.
- **Messages**: warnings about mistakes that would break the real board, like forgetting to turn on a port's clock.
- **Controls** are in the column on the left of the page.
- **Config → Windows** (left column, under Run): tick or untick a window to show or hide it, like the View menu in Keil. The page remembers your choice. The serial terminal is the last window, at the bottom.
- **Version**: the number under the title (for example 1.49) goes up with every change. If a downloaded copy shows a lower number than the website, download it again.
- **Download HTML file** (bottom left, only on the website): saves the whole emulator as one file you can open without the internet. It asks for a password the first time.
- **Clear cache** (bottom left): makes the page forget the linked folder, your settings, the watch lists and the download password. Files on your computer are not touched.
- **Unlink**: the button under Open folder makes the page forget the folder. Nothing on your computer is deleted.
- **Code editor**: once a folder is linked, its `.c` and `.h` files are listed on the left as folders you can open and close. Click a file to open it. The code is coloured (keywords, types, numbers, text, comments) and has line numbers. You can move between files without saving: changed files get a red dot in the list. **Save changes** (or Ctrl+S) saves all of them together, and **Discard changes** throws them all away after asking you to confirm. Tab and Shift+Tab indent the selected lines, Ctrl+/ turns lines into comments and back, and the **Files** button hides the list. It saves to the real file on your computer. Then press F7 in Keil to build. The page cannot build by itself. When the build finishes, the emulator restarts with the new program.

## Buttons at the top

- **Run / Pause**: start and stop.
- **Step**: run one instruction.
- **Reset**: same as the reset button on the board.
- **Speed**: slow it down to see what's happening, or speed it up to skip waiting.

## Things to know

- It runs your real compiled program, so if it works here it should work on the board.
- It has been tested with labs 1, 2, 3, 5, 6 and 7. It has not been compared side by side with the real board.
- Careful with SW2: on the real board it is also the "NMI" pin until your code sets it up as a normal button, and the emulator copies that.
- If your program leaves the watchdog on and never feeds it, the board restarts about once a second. Same here.
- The lab code treats the shield LEDs as lit when the pin is low. If yours work the other way, tick **LEDs light on a high pin**.
- USB, the LCD, the rotary encoder and VR3 are not there.
- It pauses when the browser tab is in the background.
- Only global variables can be watched, not ones declared inside a function.

## If something looks wrong

Check the **Messages** box first. If a lab uses hardware the emulator doesn't have, it says so there.
