# Context: how this project got here

A record of the conversation that produced the emulator (3 December 2026), so a later session can pick up without the chat. `CLAUDE.md` describes how the code works; this file records what was asked, what was decided and why, and what is still open.

## Who and why

The owner is an embedded-systems student using Keil uVision with an NXP FRDM-KL28Z board and a university lab shield (module ECS642U). They will not always have the board, so they asked for an emulator that runs their labs in a browser. The board was plugged in at the start of the session and unplugged before any comparison with it could be made.

The lab folders are in `D:\Projects\9 - Embedded Systems\My Labs` (labs 1, 2, 3, 5, 6, 7). They are coursework repositories and must not be edited.

## What was asked, in order

1. Does an online KL28Z emulator exist, or can one be made? One was made.
2. Make it a web app that works for every lab in the labs folder.
3. Put it in a folder the owner named (first `D:\Projects\KL28Z EMULATOR`; they corrected an earlier guess at the location).
4. Add an `ignore` folder with guidance for agents (`CLAUDE.md`, `AGENTS.md`) and a very simple human guide (`README.md`).
5. "Is it just HTML or programmed? Make sure it works well and has everything the board has." Led to the CPU and peripheral tests and to modelling the rest of the board.
6. Add an image of the board as an advanced view.
7. Move the project into a GitHub folder and commit in several commits. The owner later moved it again themselves, to `D:\Projects\1 - Github\kl28z-web-e`, and added the GitHub remote `asharadeel/kl28z-web-e`.
8. Make the commits by the owner only, spread over more commits.
9. Two modes (picture and the older simple one), easier to understand, cleaner and more professional "boxy" styling.
10. Can local files be run easily by syncing a folder or repo? Then: a web IDE that saves to local files, with a "Connected" green light, if not complicated.
11. Commits under the owner's GitHub identity. The page and README credit the owner as the author.
12. Sliders "like VR1 and VR2 for continuous values".
13. Use the lab handout photo as the reference for the drawings, and add a lettered key to the manual linking parts to the diagram.
14. What is needed to run it, and is it just one HTML file? (Answers are in the root `README.md`.)
15. Keep this context in the `ignore` folder.

## Decisions and the reasons

- **Single HTML file.** `KL28Z Emulator.html` is generated from `src/` by `build.js` and needs no install, server or internet. The owner wanted something that just opens.
- **Runs the real `.axf`.** The emulator executes the compiled program instruction by instruction, so the labs need no changes.
- **Arm's FVP reference model was not used.** It is installed with Keil but needs a licence that is not present. That was left alone on purpose; the CPU was checked against the Unicorn engine instead.
- **Peripherals are checked through NXP's own SDK drivers** from the Keil device pack (`test/periph`), since no board was available.
- **Commit identity.** Commits use the same name and email as the owner's lab repositories. No co-author lines. History was rebuilt as 25 small commits. The repository had no remote when the history was rebuilt, so nothing was overwritten elsewhere.
- **No compiler in the browser.** The code editor saves source files to disk; building still happens in Keil (F7), after which the page reloads the new `.axf` by itself. An in-browser compiler was judged too complicated for what was asked.
- **Linked folder instead of repo sync.** The page cannot compile and repositories normally hold source, not the built `.axf`, so "sync a repo" became "link the local folder" (File System Access API, Chrome and Edge only).
- **Shield LED polarity.** The course driver (`led.c`) says active low; the handout photo labels the LEDs active high. Active low was kept as the default, with a tick-box on the page to flip it.
- **Spare sliders.** The request for more continuous sliders was ambiguous. Two spare voltage sources that can be attached to any ADC channel were added. The owner has not confirmed that this is what they meant.
- **Drawings.** Both boards are original SVG drawings laid out after the handout photo (red FRDM board, green shield), not copies of the photo. Part positions are approximate.

## State at the end of the session

- All work is committed on `main` in `D:\Projects\1 - Github\kl28z-web-e`.
- Labs 1, 3, 5, 6 and 7 run headless with no warnings on the final build. Lab 2 passed earlier but was not re-run after the last changes.
- CPU test: 60000 random cases against Unicorn, 0 mismatches. Peripheral test: 20 checks pass.
- The full list of what was verified, the assumptions made from memory, and the known gaps is in `CLAUDE.md`.

## Not done, or not checked

- **Folder linking and editor saving have never been exercised.** The browser's folder picker needs a person, so the automated page test cannot reach it. The owner was asked to try it once.
- No comparison with the physical board.
- The shield's LCD, rotary encoder and VR3 are drawn but not emulated; their pins are unknown. If a later lab uses them, that lab's header files will give the wiring.
- Interrupt and fault behaviour was checked by reading the trace against the ARMv6-M rules, not against a reference model.
- Pushing is left to the owner; no push was made from this session.

## Practical notes for the next session

- Edit `src/`, run `node build.js`, and never edit the built page by hand.
- When writing files that contain backslashes or regular expressions, avoid shell heredocs: they mangled escapes twice in this session. Write the file with a file tool and run it.
- Timed events must be scheduled a hair after the boundary they represent (see `CLAUDE.md`); an event landing exactly on its boundary caused an endless loop once.
- The Unicorn and PDF-reading Python packages used for testing were installed in a temporary folder and will be gone. `pip install unicorn` restores the CPU test.
- The owner writes short, informal messages. Reply in plain words and say clearly what was and was not tested.
