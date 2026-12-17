# Rail Rush — AJ vs. the Peasant

A 3D endless-runner browser game. AJ sprints along three railway lanes while the Peasant chases him: dodge trains, jump barriers, roll under gates, run across train roofs and grab coins and power-ups. The game gets faster the longer you survive.

▶ **Play now:** [https://YOUR-USERNAME.github.io/rail-rush/
](https://taimoorxkhan2008.github.io/rail-rush/)
## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Change lane | ← → or A D | swipe left / right |
| Jump | ↑, W or Space | swipe up |
| Roll (and slam down from a jump) | ↓ or S | swipe down |
| Pause | P or Esc | ❚❚ button |

## Rules

- Jump over low obstacles; roll under high barriers (STOP barrier, gauge frame).
- Trains block a lane: switch lanes, or run up the yellow ramp train onto the roofs.
- Oncoming trains sound their horn — get out of their lane!
- Clipping the side of a train makes you stumble and the Peasant catches up. Stumble again while he's close, or hit anything head-on, and you're caught.
- Power-ups: Coin Magnet, Super Sneakers (very high jump), Double Score. Your best score and coins are saved.

## Play on your own PC

- **Windows:** double-click `START_GAME.bat`. A small black window opens (keep it open while playing) and the game opens in your browser.
- **Mac / Linux:** open a terminal in this folder, run `python3 -m http.server 8000`, then visit `http://localhost:8000`.

> Double-clicking `index.html` directly does not work: browsers block 3D games opened as a plain file.

Use Chrome or Edge. If the game feels slow, set **Graphics → Low** on the title screen.

## How it was made

- **Scene:** railway, trains, obstacles and buildings modelled in **Blender**, exported as glTF (Draco-compressed).
- **Characters & animations:** **Mixamo** (AJ and the Peasant; Fast Run, Jumping, Running Slide and more).
- **Audio:** original music tracks and sound effects.
- **Code:** JavaScript with **Three.js**, written with the help of Claude.

## Project structure

```
index.html            the game page
js/                   game code (config.js = speeds, jump height, music - safe to edit)
assets/map/           the Blender railway (.glb)
assets/characters/    AJ and the Peasant (Mixamo .fbx)
assets/audio/         sound effects and built-in music
animations/clips.json the Mixamo animation clips, bundled small for the web
music/                your own songs (track1.mp3, track2.mp3, ...)
vendor/three/         Three.js library
```
