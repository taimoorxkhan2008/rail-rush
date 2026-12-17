// ---------------------------------------------------------------------------
//  RAIL RUSH — game configuration (edit freely)
// ---------------------------------------------------------------------------
export const CONFIG = {
  title: 'RAIL RUSH',
  subtitle: 'AJ vs. the Peasant',

  // Map exported from Blender (copied automatically from the Desktop by START_GAME.bat)
  mapFile: 'assets/map/Subway_Railway_Environment.glb',

  // Characters (Mixamo FBX)
  player: { file: 'assets/characters/AJ.fbx', height: 1.62 },
  chaser: {
    file: 'assets/characters/Peasant_Man.fbx', height: 1.78,
    textures: { map: 'assets/characters/Peasant_Man_diffuse.jpg', normalMap: 'assets/characters/Peasant_Man_normal.jpg', specularMap: 'assets/characters/Peasant_Man_specular.jpg' },
  },

  // Background music: one track is picked at random for every run and looped.
  // Add your own .ogg/.mp3 files to assets/audio and list them here.
  music: ['assets/audio/music_rail_rush.ogg', 'assets/audio/music_station_chase.ogg', 'assets/audio/music_sunline_groove.ogg'],

  // Animation clips. The game first loads animations/clips.json (a small bundle made from the
  // Mixamo files below). To use different clips: delete animations/clips.json, put the .fbx files
  // in the animations folder and change the file names here.
  animationFiles: {
    run: 'Fast Run.fbx',          // AJ and the Peasant both run with Fast Run
    jump: 'Jumping.fbx',
    roll: 'Running Slide.fbx',
    idle: 'Fighting Idle.fbx',
    stumble: 'Reaction.fbx',
    fall: 'Knocked Down.fbx',
    catch: 'Punching.fbx',
  },
  // Used only if animationFiles is removed: clips are then matched by file-name keywords.
  animationKeywords: {
    run: ['run', 'sprint', 'jog'],
    jump: ['jump', 'leap'],
    roll: ['roll', 'slide', 'dive'],
    idle: ['idle', 'stand', 'breath'],
    stumble: ['stumble', 'trip', 'hit', 'react'],
    fall: ['death', 'dying', 'fall', 'knock', 'die'],
    catch: ['catch', 'grab', 'punch', 'tackle', 'arrest'],
    chaserRun: ['chase', 'angry', 'peasant', 'old'],
  },

  lanes: [-4, 0, 4],      // lane centres on the railway (metres)
  groundY: 0.40,          // running surface (top of the sleepers)
  speedStart: 12,         // m/s
  speedMax: 27,
  speedRamp: 0.11,        // m/s gained per second
  gravity: 33,
  jumpHeight: 1.5,
  sneakerJumpHeight: 3.3,
  rollTime: 0.62,
  laneSwitchTime: 0.16,
  powerupTime: 11,
  stepUp: 0.55,           // max height difference you can run onto without crashing
};
