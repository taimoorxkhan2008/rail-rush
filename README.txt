RAIL RUSH - AJ vs. the Peasant
==============================

HOW TO PLAY
  Online:  open the game's GitHub Pages link in Chrome or Edge and click PLAY.
  On your PC (Windows):
  1. Double-click START_GAME.bat
     (a small black window opens - keep it open while you play)
  2. Your browser opens the game. Click PLAY.
  Note: double-clicking index.html directly does NOT work - browsers block 3D games opened as a plain file.

CONTROLS
  Left / Right  or  A / D        change lane
  Up / W / Space                 jump
  Down / S                       roll (also slams you down from a jump)
  P or Esc                       pause
  Touch screens: swipe left / right / up / down

RULES
  - AJ runs along the three railway lanes; the Peasant chases him.
  - Jump over low obstacles (closure boards, buffer stops, sleeper stacks, equipment boxes, red/white barriers).
  - Roll under high barriers (STOP barrier, low-clearance gauge frame).
  - Trains block a lane: change lane, or run up the yellow RAMP TRAIN onto the train roofs.
  - Oncoming trains sound their horn - get out of their lane!
  - Bumping into the side of a train or the edge of the track = stumble: the Peasant catches up.
    Stumble again while he is close and you are caught. Running into anything head-on = caught.
  - Collect coins. Power-ups: Coin Magnet, Super Sneakers (very high jump), Double Score.
  - The game gets faster the longer you survive. Best score and coins are saved.

FILES
  assets/characters   AJ.fbx and Peasant_Man.fbx (your Mixamo characters + extracted Peasant textures)
  assets/map          Subway_Railway_Environment.glb (your Blender railway, Draco-compressed for the web)
  music               PUT YOUR OWN SONGS HERE: track1.mp3, track2.mp3, track3.mp3 ...
                      (one is picked at random every run and looped; empty = built-in music)
  assets/audio        built-in music (3 tracks, one picked at random each run) and sound effects
  animations          clips.json = the Mixamo clips the game uses (Fast Run, Jumping, Running Slide,
                      Fighting Idle, Reaction, Knocked Down, Punching), bundled small for the web
  js/config.js        speeds, jump height, music list etc. - safe to edit

The game works offline with START_GAME.bat. It needs a modern browser (Chrome or Edge).
