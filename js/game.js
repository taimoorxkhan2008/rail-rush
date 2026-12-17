import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG } from './config.js';
import { Animator } from './animator.js';
import { AudioManager } from './audio.js';
import { World, LOW_CLEARANCE_ZONES } from './world.js';

// ============================================================================ settings / storage
const store = {
  get(k, d) { try { const v = localStorage.getItem('railrush_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('railrush_' + k, JSON.stringify(v)); } catch { /* storage off */ } },
};
const settings = store.get('settings', { music: 0.8, sfx: 0.9, quality: 'medium' });
const $ = id => document.getElementById(id);
const lanes = CONFIG.lanes;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth01 = t => t * t * (3 - 2 * t);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// ============================================================================ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('game').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const SKY = new THREE.Color(0xbcd3e6);
scene.background = SKY; scene.fog = new THREE.Fog(SKY, 70, 260);
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 600);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

// sky dome with a soft vertical gradient
{
  const g = new THREE.SphereGeometry(500, 32, 16);
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: {},
    vertexShader: 'varying vec3 vp; void main(){ vp = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying vec3 vp; void main(){ float h = clamp(vp.y,0.0,1.0); vec3 top=vec3(0.32,0.55,0.86); vec3 hor=vec3(0.74,0.83,0.91); gl_FragColor = vec4(mix(hor, top, pow(h,0.6)), 1.0); }' });
  const sky = new THREE.Mesh(g, m); sky.name = 'Sky'; sky.renderOrder = -1; scene.add(sky); scene.userData.sky = sky;
}
const hemi = new THREE.HemisphereLight(0xe3ecff, 0x5b4c3c, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.7); sun.position.set(-30, 60, 25); scene.add(sun); scene.add(sun.target);
sun.shadow.camera.left = -22; sun.shadow.camera.right = 22; sun.shadow.camera.top = 30; sun.shadow.camera.bottom = -30;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 160; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;

let basePR = 1, curPR = 1;
function applyQuality() {
  const q = settings.quality;
  basePR = q === 'low' ? Math.min(devicePixelRatio, 1) * 0.8 : q === 'high' ? Math.min(devicePixelRatio, 1.75) : Math.min(devicePixelRatio, 1.25);
  curPR = basePR; renderer.setPixelRatio(curPR);
  renderer.shadowMap.enabled = q !== 'low'; sun.castShadow = q !== 'low';
  const s = q === 'high' ? 2048 : 1024; if (sun.shadow.map && sun.shadow.mapSize.x !== s) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  sun.shadow.mapSize.set(s, s);
  scene.fog.far = q === 'low' ? 180 : 260; camera.far = q === 'low' ? 220 : 600; camera.updateProjectionMatrix();
  scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => m.needsUpdate = true); });
}
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h); camera.aspect = w / h; baseFov = w < h ? 78 : 62; camera.fov = baseFov; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);

// ============================================================================ loading
const audio = new AudioManager(settings);
const SFX = ['coin', 'jump', 'land', 'roll', 'swipe', 'stumble', 'crash', 'whistle', 'whistle_short', 'powerup', 'horn', 'step1', 'step2', 'gameover', 'click', 'ambient', 'bonus'];
const loadingSteps = { map: 0, chars: 0, anims: 0, audio: 0 };
function setProgress(k, v, label) {
  loadingSteps[k] = v; const tot = (loadingSteps.map * 0.55 + loadingSteps.chars * 0.25 + loadingSteps.anims * 0.1 + loadingSteps.audio * 0.1);
  $('loadbar').style.width = Math.round(tot * 100) + '%'; if (label) $('loadtext').textContent = label;
}

async function loadCharacter(cfg, clips, style = {}) {
  const model = await new FBXLoader().loadAsync(cfg.file);
  model.updateMatrixWorld(true);
  let top = -Infinity, bottom = Infinity;
  model.traverse(o => { if (o.isBone) { const p = o.getWorldPosition(new THREE.Vector3()); top = Math.max(top, p.y); bottom = Math.min(bottom, p.y); } });
  const tex = cfg.textures ? await loadTextures(cfg.textures) : null;
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    const mats = [].concat(o.material).map(m => {
      const n = new THREE.MeshStandardMaterial({
        name: m.name, map: tex?.map || m.map || null, normalMap: tex?.normalMap || m.normalMap || null,
        roughness: 0.72, metalness: 0.0, transparent: m.transparent, opacity: m.opacity, alphaTest: m.map && m.transparent ? 0.35 : 0,
        side: THREE.FrontSide,
      });
      if (n.map) n.map.colorSpace = THREE.SRGBColorSpace;
      if (!n.map) n.color.copy(m.color);
      return n;
    });
    o.material = Array.isArray(o.material) ? mats : mats[0];
  });
  const s = cfg.height / ((top - bottom) * 1.06);
  const root = new THREE.Group(); model.scale.setScalar(s); model.position.y = -bottom * s; root.add(model);
  model.rotation.y = 0; root.rotation.y = Math.PI;   // Mixamo characters face +Z; the run goes towards -Z
  root.userData.animator = new Animator(model, clips, style);
  return root;
}
async function loadTextures(t) {
  const L = new THREE.TextureLoader(); const out = {};
  await Promise.all(Object.entries(t).map(async ([k, url]) => { try { out[k] = await L.loadAsync(url); out[k].flipY = true; } catch { /* missing texture */ } }));
  return out;
}

async function loadAnimationClips() {
  // 1) pre-built bundle (works everywhere, including GitHub Pages)
  try {
    const r = await fetch('animations/clips.json');
    if (r.ok) {
      const j = await r.json(); const clips = {}, roles = {};
      for (const [role, cj] of Object.entries(j.clips || {})) { clips[role] = THREE.AnimationClip.parse(cj); roles[role] = (j.generatedFrom || {})[role] || role; }
      setProgress('anims', 1);
      return { clips, files: Object.values(roles), roles };
    }
  } catch { /* no bundle: fall back to FBX files */ }
  // 2) FBX files named in config.js (or found by keyword)
  let files = [];
  const roles = {}; const kw = CONFIG.animationKeywords;
  if (CONFIG.animationFiles) Object.assign(roles, CONFIG.animationFiles);
  else {
    for (const url of ['api/animations', 'animations/animations.json']) {
      try { const r = await fetch(url); if (r.ok) { const j = await r.json(); files = (j.files || j).filter(f => /\.fbx$/i.test(f)); if (files.length) break; } } catch { /* none */ }
    }
    const order = ['chaserRun', 'catch', 'run', 'jump', 'roll', 'stumble', 'fall', 'idle'];
    for (const f of files) {
      const n = f.toLowerCase();
      for (const role of order) {
        if (roles[role]) continue;
        if (role === 'run' && kw.chaserRun.some(k => n.includes(k))) continue;
        if (role === 'chaserRun' && !(kw.chaserRun.some(k => n.includes(k)) && kw.run.some(k => n.includes(k)))) continue;
        if (role !== 'chaserRun' && kw[role].some(k => n.includes(k))) { roles[role] = f; break; }
        if (role === 'chaserRun') { roles[role] = f; break; }
      }
    }
  }
  const clips = {}; const L = new FBXLoader(); const entries = Object.entries(roles); let done = 0;
  for (const [role, f] of entries) {
    try {
      const o = await L.loadAsync('animations/' + encodeURIComponent(f).replace(/%2F/g, '/'));
      // Mixamo files can hold an empty "Take 001" next to the real clip: use the longest one
      const clip = o.animations.reduce((a, c) => (!a || c.duration > a.duration ? c : a), null);
      if (clip && clip.duration > 0) clips[role] = clip;
    } catch (e) { console.warn('anim failed', f, e); }
    setProgress('anims', ++done / entries.length, `Loading animation: ${f}`);
  }
  setProgress('anims', 1);
  return { clips, files: Object.values(roles), roles };
}

// ============================================================================ game objects
let world, player, chaser, P, C;
const state = { mode: 'loading', time: 0, dist: 0, score: 0, coins: 0, speed: CONFIG.speedStart, mult: 1, best: store.get('best', 0), totalCoins: store.get('coins', 0) };
const obstacles = []; const powerups = [];
let nextRowZ = 0; let laneEnd = [0, 0, 0]; let rng = Math.random;

// coins (instanced)
const COIN_MAX = 500;
const coinMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.33, 0.33, 0.07, 28).rotateX(Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0xffc533, metalness: 1, roughness: 0.22, emissive: 0x6a4300, emissiveIntensity: 0.5 }), COIN_MAX);
coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); coinMesh.frustumCulled = false; coinMesh.castShadow = false; scene.add(coinMesh);
const coins = []; const freeSlots = [...Array(COIN_MAX).keys()].reverse(); const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _qq = new THREE.Quaternion(), _eu = new THREE.Euler();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
for (let i = 0; i < COIN_MAX; i++) coinMesh.setMatrixAt(i, hidden);
function addCoin(x, y, z) { if (!freeSlots.length) return; coins.push({ slot: freeSlots.pop(), x, y, z, alive: true, pull: false }); }

// power-up pickups: emoji icon in a glowing ring
const PU_TYPES = { magnet: { icon: '🧲', color: 0xff4040, label: 'Coin Magnet' }, sneakers: { icon: '👟', color: 0x3cff6a, label: 'Super Sneakers' }, x2: { icon: '2×', color: 0x48a8ff, label: 'Double Score' } };
const iconTex = {};
function makeIcon(type) {
  if (iconTex[type]) return iconTex[type];
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#' + PU_TYPES[type].color.toString(16).padStart(6, '0'); g.beginPath(); g.arc(64, 64, 58, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 64, 48, 0, 7); g.fill();
  g.font = type === 'x2' ? 'bold 58px Arial' : '64px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1b3d7a'; g.fillText(PU_TYPES[type].icon, 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return (iconTex[type] = t);
}
function addPowerup(type, x, y, z) {
  const g = new THREE.Group();
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeIcon(type), depthWrite: false })); spr.scale.setScalar(1.0); g.add(spr);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.05, 8, 40), new THREE.MeshBasicMaterial({ color: PU_TYPES[type].color, transparent: true, opacity: 0.85 })); g.add(ring);
  g.position.set(x, y, z); scene.add(g); powerups.push({ type, obj: g, ring, x, y, z });
}
const active = { magnet: 0, sneakers: 0, x2: 0 };

// ============================================================================ obstacles / spawner
function laneOf(x) { let best = 0; for (let i = 1; i < 3; i++) if (Math.abs(lanes[i] - x) < Math.abs(lanes[best] - x)) best = i; return best; }

function spawn(key, lane, z, speed = 0) {
  const t = world.templates[key]; if (!t) return null;
  const obj = world.instance(key); obj.position.set(lanes[lane], 0, z); scene.add(obj);
  const o = { key, t, obj, lane, z, len: t.len, type: t.type, speed, horned: false };
  obstacles.push(o);
  if (t.type === 'train' || t.type === 'ramp') laneEnd[lane] = Math.min(laneEnd[lane], z - t.len);
  return o;
}
function heightOf(o, z) {   // surface height of an obstacle at world z (0 if not under the runner)
  const d = o.z - z; if (d < -0.3 || d > o.len + 0.3) return 0;
  return o.t.prof[clamp(Math.floor(d / o.t.step), 0, o.t.prof.length - 1)] || 0;
}
function groundAt(lane, z) {
  let h = CONFIG.groundY;
  for (const o of obstacles) if (o.lane === lane && o.type !== 'slide') { const v = heightOf(o, z); if (v > h) h = v; }
  return h;
}
function slideBlock(lane, z) {
  for (const o of obstacles) if (o.lane === lane && o.type === 'slide' && z <= o.z + 0.25 && z >= o.z - o.len - 0.25) return o;
  return null;
}
const keysOf = type => Object.values(world.templates).filter(t => t.type === type).map(t => t.key);

function coinLine(lane, z0, z1, yFn) { for (let z = z0; z > z1; z -= 2.3) addCoin(lanes[lane], (yFn ? yFn(z) : CONFIG.groundY) + 0.85, z); }
function coinArc(lane, zc) {   // follows a normal jump over an obstacle at zc
  const h = CONFIG.jumpHeight; for (let i = -3; i <= 3; i++) addCoin(lanes[lane], CONFIG.groundY + 0.85 + h * (1 - (i / 3.6) ** 2), zc - 0.4 + i * 1.6);
}

function spawnRow() {
  const z = nextRowZ; const diff = clamp(state.dist / 2600, 0, 1);
  const gap = 15 + state.speed * 0.95;
  const free = [0, 1, 2].filter(l => laneEnd[l] > z + 4);
  const J = keysOf('jump'), S = keysOf('slide'), T = keysOf('train'), R = keysOf('ramp');
  const pick = a => a[Math.floor(rng() * a.length)];
  const smallObstacle = (l, zz) => { const isJump = rng() < 0.55 || !S.length; const k = isJump ? pick(J) : pick(S); if (!k) return; spawn(k, l, zz); if (isJump && rng() < 0.6) coinArc(l, zz); };
  const w = { coins: 0.6, obst1: 3, obst2: 0.8 + 2 * diff, trains1: 2.2, trains2: 1 + 1.5 * diff, ramp: R.length ? 1.6 : 0, moving: state.dist > 450 ? 0.6 + 1.6 * diff : 0, power: 0.35 };
  if (free.length < 3) { w.trains2 = 0; w.ramp *= 0.3; w.moving = 0; }
  const tot = Object.values(w).reduce((a, b) => a + b, 0); let r = rng() * tot; let kind = 'coins';
  for (const [k, v] of Object.entries(w)) { if ((r -= v) <= 0) { kind = k; break; } }
  let span = 6;
  if (['trains1', 'trains2', 'ramp', 'moving'].includes(kind) && world.fromMap && lowZone(z - 50, z + 2)) kind = 'obst1';
  const lanesShuf = [0, 1, 2].sort(() => rng() - 0.5);
  if (kind === 'coins' || !free.length) {
    const l = free.length ? pick(free) : 1; coinLine(l, z, z - 20); span = 20;
  } else if (kind === 'power') {
    const l = pick(free); const types = Object.keys(PU_TYPES); addPowerup(pick(types), lanes[l], CONFIG.groundY + 1.2, z);
    coinLine(l, z - 4, z - 18); span = 18;
  } else if (kind === 'obst1' || kind === 'obst2') {
    const n = kind === 'obst1' ? 1 : 2; const ls = lanesShuf.filter(l => free.includes(l)).slice(0, n);
    for (const l of ls) smallObstacle(l, z);
    const other = [0, 1, 2].filter(l => !ls.includes(l) && free.includes(l));
    if (other.length) coinLine(pick(other), z + 6, z - 12);
  } else if (kind === 'trains1' || kind === 'trains2') {
    const n = kind === 'trains1' ? 1 : 2; const ls = lanesShuf.filter(l => free.includes(l)).slice(0, n);
    let maxLen = 0;
    for (const l of ls) { const o = spawn(pick(T), l, z - rng() * 5); if (o) maxLen = Math.max(maxLen, o.len + (z - o.z)); }
    const rest = [0, 1, 2].filter(l => !ls.includes(l) && free.includes(l));
    for (const l of rest) { if (rng() < 0.5 + diff * 0.3) smallObstacle(l, z - maxLen * (0.3 + rng() * 0.4)); else coinLine(l, z, z - maxLen); }
    span = maxLen;
  } else if (kind === 'ramp') {
    const rl = pick(free); const ramp = spawn(pick(R), rl, z); span = ramp.len;
    coinLine(rl, z - 1, z - ramp.len + 1, zz => Math.max(CONFIG.groundY, heightOf(ramp, zz)));
    for (const l of [0, 1, 2].filter(l => l !== rl && free.includes(l))) {
      if (rng() < 0.75) { const o = spawn(pick(T), l, z - 8 - rng() * 6); if (o) span = Math.max(span, z - o.z + o.len); }
    }
  } else if (kind === 'moving') {
    // oncoming train in a lane that is clear all the way to the runner
    const cand = free.filter(l => !obstacles.some(o => o.lane === l && o.z - o.len < P.position.z + 5 && o.z > z - 30));
    if (cand.length) {
      const l = pick(cand); const mk = keysOf('train').filter(k => world.templates[k].canMove); const k = pick(mk.length ? mk : T);
      const o = spawn(k, l, z, 7 + diff * 6); laneEnd[l] = -1e9; o.reserve = true;
      const others = [0, 1, 2].filter(q => q !== l && free.includes(q)); if (others.length) coinLine(pick(others), z + 10, z - 10);
      span = 10;
    } else { smallObstacle(pick(free), z); }
  }
  nextRowZ = z - span - gap;
}

function lowZone(z1, z2) {   // does [z1,z2] overlap a low-clearance stretch in any copy of the map?
  const L = world.length;
  for (const [a, b] of LOW_CLEARANCE_ZONES) { const c = Math.round(((a + b) / 2 - (z1 + z2) / 2) / L);
    for (const k of [c - 1, c, c + 1]) { const A = a - k * L, B = b - k * L; if (z1 < B && z2 > A) return true; } }
  return false;
}
function resetLaneEnds() { laneEnd = [P.position.z - 10, P.position.z - 10, P.position.z - 10].map(v => v); }

// ============================================================================ player / chaser state
const pl = { lane: 1, x: lanes[1], fromX: lanes[1], switchT: 1, y: CONFIG.groundY, vy: 0, air: false, airT: 0, airDur: 0.6, roll: 0, phase: 0, stumbleT: 0, closeT: 0, deadT: 0, lastStep: 0, landT: 0, launch: 0, slideDust: 0 };
const ch = { x: lanes[1], y: CONFIG.groundY, dist: 2.3, phase: 0.6, catchT: 0 };

function startRun() {
  for (const o of obstacles) scene.remove(o.obj); obstacles.length = 0;
  for (const p of powerups) scene.remove(p.obj); powerups.length = 0;
  for (const c of coins) coinMesh.setMatrixAt(c.slot, hidden), freeSlots.push(c.slot); coins.length = 0;
  Object.assign(state, { mode: 'run', time: 0, dist: 0, score: 0, coins: 0, speed: CONFIG.speedStart, mult: 1 });
  Object.keys(active).forEach(k => active[k] = 0);
  Object.assign(pl, { lane: 1, x: lanes[1], fromX: lanes[1], switchT: 1, y: CONFIG.groundY, vy: 0, air: false, roll: 0, stumbleT: 0, closeT: 4.5, deadT: 0, landT: 0, launch: 0 });
  camera.userData.startZ = null; clearDust();
  P.position.set(lanes[1], CONFIG.groundY, world.maxZ - 10); P.rotation.set(0, Math.PI, 0);
  Object.assign(ch, { x: lanes[1], y: CONFIG.groundY, dist: 2.4, catchT: 0 }); C.visible = true;
  resetLaneEnds(); nextRowZ = P.position.z - 40;
  while (nextRowZ > P.position.z - 220) spawnRow();
  world.update(P.position.z); audio.startMusic(); audio.play('whistle', { volume: 0.7 });
  showScreen(null); $('hud').classList.remove('hidden'); toast('RUN! The Peasant is right behind you!');
}

function gameOver(reason) {
  if (state.mode !== 'run') return;
  state.mode = 'dead'; pl.deadT = 0; ch.catchT = 0;
  audio.play(reason === 'crash' ? 'crash' : 'stumble', { volume: 0.9 }); setTimeout(() => audio.play('whistle', { volume: 0.8 }), 450);
  audio.stopMusic(1.2);
  state.totalCoins += state.coins; store.set('coins', state.totalCoins);
  const newBest = Math.floor(state.score) > state.best; if (newBest) { state.best = Math.floor(state.score); store.set('best', state.best); }
  setTimeout(() => {
    audio.play('gameover', { volume: 0.7 });
    $('go-score').textContent = Math.floor(state.score).toLocaleString(); $('go-coins').textContent = state.coins;
    $('go-dist').textContent = Math.floor(state.dist) + ' m'; $('go-best').textContent = state.best.toLocaleString();
    $('go-new').classList.toggle('hidden', !newBest); $('go-reason').textContent = reason === 'crash' ? 'You crashed — the Peasant caught you!' : 'Tripped twice — the Peasant caught you!';
    showScreen('gameover'); $('hud').classList.add('hidden');
  }, 2300);
}

function stumble() {
  audio.play('stumble'); pl.stumbleT = 0.4; shake = 0.35;
  if (pl.closeT > 0) { gameOver('caught'); return; }
  pl.closeT = 7.5; toast('Careful! He is catching up!');
}

// ============================================================================ input
const input = { queue: [] };
function act(a) { if (state.mode === 'run') input.queue.push(a); }
addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (['arrowleft', 'a'].includes(k)) act('left'); else if (['arrowright', 'd'].includes(k)) act('right');
  else if (['arrowup', 'w', ' '].includes(k)) act('jump'); else if (['arrowdown', 's'].includes(k)) act('roll');
  else if (['p', 'escape'].includes(k)) togglePause();
  else if (k === 'enter' && (state.mode === 'title' || state.mode === 'over')) $('btn-play').click();
  if (k.startsWith('arrow') || k === ' ') e.preventDefault();
});
let touch0 = null;
const canvasEl = renderer.domElement;
canvasEl.addEventListener('pointerdown', e => { touch0 = { x: e.clientX, y: e.clientY, t: performance.now(), used: false }; });
canvasEl.addEventListener('pointermove', e => {
  if (!touch0 || touch0.used) return; const dx = e.clientX - touch0.x, dy = e.clientY - touch0.y; const th = Math.min(innerWidth, innerHeight) * 0.06;
  if (Math.abs(dx) > th || Math.abs(dy) > th) { touch0.used = true; if (Math.abs(dx) > Math.abs(dy)) act(dx > 0 ? 'right' : 'left'); else act(dy > 0 ? 'roll' : 'jump'); }
});
addEventListener('pointerup', () => { touch0 = null; });

function doActions() {
  while (input.queue.length) {
    const a = input.queue.shift();
    if (a === 'left' || a === 'right') {
      const t = pl.lane + (a === 'left' ? -1 : 1);
      if (t < 0 || t > 2) { stumble(); continue; }
      const gT = groundAt(t, P.position.z), feet = pl.y;
      const blocked = gT > feet + CONFIG.stepUp || (slideBlock(t, P.position.z) && !pl.roll) || obstacles.some(o => o.lane === t && o.speed && o.z >= P.position.z - 1 && o.z - o.len <= P.position.z + 1);
      if (blocked) { stumble(); continue; }
      pl.fromX = pl.x; pl.lane = t; pl.switchT = 0; audio.play('swipe', { volume: 0.55, rate: 0.95 + Math.random() * 0.1 });
    } else if (a === 'jump') {
      if (!pl.air) {
        const h = active.sneakers > 0 ? CONFIG.sneakerJumpHeight : CONFIG.jumpHeight;
        pl.vy = Math.sqrt(2 * CONFIG.gravity * h); pl.air = true; pl.airT = 0; pl.airDur = 2 * pl.vy / CONFIG.gravity; pl.roll = 0;
        audio.play('jump', { volume: 0.7 });
      }
    } else if (a === 'roll') {
      if (pl.air) pl.vy = Math.min(pl.vy, -26);           // slam down like in the classic runners
      pl.roll = CONFIG.rollTime; audio.play('roll', { volume: 0.7 });
    }
  }
}

// ============================================================================ main update
let shake = 0;
function updateRun(dt) {
  state.time += dt; pl.launch = Math.min(1, pl.launch + dt / 1.1);
  state.speed = Math.min(CONFIG.speedMax, CONFIG.speedStart + CONFIG.speedRamp * state.time) * (0.12 + 0.88 * smooth01(pl.launch));
  const v = state.speed; const z0 = P.position.z;
  doActions();
  // lateral
  pl.switchT = Math.min(1, pl.switchT + dt / CONFIG.laneSwitchTime);
  const e = 1 - (1 - pl.switchT) ** 3; pl.x = pl.fromX + (lanes[pl.lane] - pl.fromX) * e;
  // forward
  const z = z0 - v * dt; const lane = laneOf(pl.x);
  // frontal collision, swept in 0.15 m steps so nothing is skipped at high speed / low frame rate
  for (let s = z0; s >= z - 0.001; s -= 0.15) {
    const ahead = groundAt(lane, s - 0.3);
    if (ahead > pl.y + CONFIG.stepUp && !(pl.air && pl.vy > 0 && ahead < pl.y + CONFIG.stepUp + 0.4)) { P.position.z = s; gameOver('crash'); return; }
    const sb = slideBlock(lane, s);
    if (sb) { const top = pl.y + (pl.roll > 0 ? 0.85 : 1.6); if (top > sb.t.clear && pl.y < sb.t.clear + 1.2) { P.position.z = s; gameOver('crash'); return; } }
  }
  P.position.z = z; state.dist += v * dt;
  // vertical
  const g = groundAt(lane, z);
  if (pl.air) {
    pl.vy -= CONFIG.gravity * dt; pl.y += pl.vy * dt; pl.airT += dt;
    if (pl.y <= g && pl.vy <= 0) { const hard = pl.vy < -14; pl.y = g; pl.air = false; pl.vy = 0; pl.landT = hard ? 0.22 : 0.16; audio.play('land', { volume: 0.5 }); dustBurst(pl.x, g, z, hard ? 10 : 6, 1.2); camKick += hard ? 0.12 : 0.07; }
  } else if (g < pl.y - 0.08) { pl.air = true; pl.vy = 0; pl.airT = pl.airDur * 0.5; }
  else pl.y = g;
  pl.landT = Math.max(0, pl.landT - dt);
  if (pl.roll > 0 && !pl.air && (pl.slideDust -= dt) <= 0) { pl.slideDust = 0.035; dustBurst(pl.x + (Math.random() - 0.5) * 0.4, pl.y, z - 0.6, 1, 0.7); }
  pl.roll = Math.max(0, pl.roll - dt); pl.stumbleT = Math.max(0, pl.stumbleT - dt); pl.closeT = Math.max(0, pl.closeT - dt);
  P.position.x = pl.x; P.position.y = pl.y;
  const dodge = lanes[pl.lane] - pl.x; P.rotation.z = -dodge * 0.05; P.rotation.y = Math.PI - dodge * 0.07; // lean + turn into lane changes
  // footsteps
  // power-ups
  for (const k in active) if (active[k] > 0) active[k] = Math.max(0, active[k] - dt);
  state.mult = active.x2 > 0 ? 2 : 1;
  state.score += v * dt * 0.5 * state.mult;
  // coins
  const py = pl.y + 0.9;
  for (const c of coins) {
    if (!c.alive) continue;
    const dx = c.x - pl.x, dz = c.z - z, dy = c.y - py;
    if (active.magnet > 0 && Math.abs(dz) < 14 && dz < 3) c.pull = true;
    if (c.pull) { c.x = damp(c.x, pl.x, 12, dt); c.y = damp(c.y, py, 12, dt); c.z = damp(c.z, z, 12, dt); }
    if (Math.abs(dx) < 0.85 && Math.abs(dz) < 1.1 && Math.abs(dy) < 1.15) {
      c.alive = false; state.coins++; state.score += 10 * state.mult; audio.play('coin', { volume: 0.45, rate: 1 + (state.coins % 8) * 0.012 });
    }
  }
  for (const p of powerups) {
    if (p.got) continue; const dx = p.x - pl.x, dz = p.z - z, dy = p.y - py;
    if (Math.abs(dx) < 1 && Math.abs(dz) < 1.2 && Math.abs(dy) < 1.6) {
      p.got = true; scene.remove(p.obj); active[p.type] = CONFIG.powerupTime; audio.play('powerup', { volume: 0.8 }); toast(PU_TYPES[p.type].label + '!');
    }
  }
  // moving trains + horn
  for (const o of obstacles) if (o.speed) {
    o.z += o.speed * dt; o.obj.position.z = o.z;
    if (!o.horned && o.z > z - 90 && o.z < z) { o.horned = true; audio.play('horn', { volume: 0.55 }); }
  }
  // spawn ahead / clean behind
  while (nextRowZ > z - 230) spawnRow();
  for (let i = obstacles.length - 1; i >= 0; i--) { const o = obstacles[i]; if (o.z - o.len > z + 25) { scene.remove(o.obj); obstacles.splice(i, 1); } }
  for (let i = coins.length - 1; i >= 0; i--) { const c = coins[i]; if (!c.alive || c.z > z + 12) { coinMesh.setMatrixAt(c.slot, hidden); freeSlots.push(c.slot); coins.splice(i, 1); } }
  for (let i = powerups.length - 1; i >= 0; i--) { const p = powerups[i]; if (p.got || p.z > z + 12) { scene.remove(p.obj); powerups.splice(i, 1); } }
  for (let l = 0; l < 3; l++) if (laneEnd[l] < -1e8) laneEnd[l] = Math.min(z - 5, ...obstacles.filter(o => o.lane === l).map(o => o.z - o.len));
  // chaser distance
  const target = pl.closeT > 0 ? 3.1 : 34; ch.dist = damp(ch.dist, target, pl.closeT > 0 ? 1.5 : 0.35, dt);
  rebaseIfNeeded();
}

function rebaseIfNeeded() {
  const L = world.length; if (P.position.z > world.minZ - L) return;
  const s = L; P.position.z += s; nextRowZ += s; laneEnd = laneEnd.map(v => v + s);
  for (const o of obstacles) { o.z += s; o.obj.position.z = o.z; }
  for (const c of coins) c.z += s; for (const p of powerups) { p.z += s; p.obj.position.z = p.z; }
  world.lastK = null; world.update(P.position.z); camera.position.z += s;
  for (const d of dust) d.z += s; if (camera.userData.look) camera.userData.look.z += s;
}

function updateChaser(dt) {
  const side = state.mode === 'run' ? (pl.x > 0 ? -1.15 : 1.15) : 0;   // run beside/behind, never blocking the camera
  ch.x = damp(ch.x, pl.x + side, 4, dt);
  const cz = P.position.z + ch.dist; const gl = laneOf(ch.x);
  const g = state.mode === 'run' ? Math.min(groundAt(gl, cz), pl.y + 0.2) : pl.y;
  ch.y = damp(ch.y, g, 10, dt);
  C.position.set(ch.x, ch.y, cz);
  C.visible = ch.dist < 26 || state.mode !== 'run';
}

// ============================================================================ animation driving
function animate(dt) {
  const A = P.userData.animator, B = C.userData.animator; const t = performance.now() / 1000;
  const v = state.speed;
  if (!A.onContact) {
    A.onContact = (side) => {
      if (state.mode !== 'run') return;
      audio.play(side === 'Left' ? 'step1' : 'step2', { volume: 0.2 + Math.min(0.12, v * 0.004), rate: 0.9 + Math.random() * 0.2 });
      dustBurst(pl.x + (side === 'Left' ? 0.12 : -0.12), pl.y, P.position.z, 2, 0.55 + v * 0.02); camKick += 0.022 + v * 0.0008; stepSide = side === 'Left' ? 1 : -1;
    };
    B.onContact = (side) => { if (C.visible && ch.dist < 9) dustBurst(ch.x, ch.y, C.position.z, 1, 0.5); };
  }
  if (state.mode === 'run') {
    if (pl.roll > 0) A.update(dt, { state: 'roll', p: 1 - pl.roll / CONFIG.rollTime, speed: v });
    else if (pl.air) A.update(dt, { state: 'jump', p: clamp(pl.airT / pl.airDur, 0, 1), speed: v });
    else if (pl.stumbleT > 0) A.update(dt, { state: 'stumble', p: 1 - pl.stumbleT / 0.4, speed: v });
    else A.update(dt, { state: 'run', speed: v, landT: pl.landT });
    B.update(dt, { state: 'run', clip: B.hasClip('chaserRun') ? 'chaserRun' : 'run', speed: v, reach: ch.dist < 5 });
  } else if (state.mode === 'dead') {
    pl.deadT += dt; A.update(dt, { state: 'fall', p: pl.deadT });
    if (pl.deadT < 0.35) { P.position.z += 1.8 * dt; P.position.y = Math.max(pl.y, P.position.y); }
    ch.dist = damp(ch.dist, 0.85, 3, dt);
    if (ch.dist > 1.2) B.update(dt, { state: 'run', clip: B.hasClip('chaserRun') ? 'chaserRun' : 'run', speed: 6, reach: true });
    else { ch.catchT += dt; B.update(dt, { state: 'catch', p: ch.catchT }); }
  } else {
    A.update(dt, { state: 'idle', t }); B.update(dt, { state: 'idle', t: t + 1.7, angry: true });
  }
}

// ============================================================================ dust (world-anchored: stays where the foot hit the ground)
const DUST_MAX = 90;
const dustTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const dust = [];
for (let i = 0; i < DUST_MAX; i++) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dustTex, color: 0xb9a587, transparent: true, depthWrite: false, opacity: 0 }));
  sp.visible = false; scene.add(sp); dust.push({ sp, life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s0: 0.3 });
}
let dustIdx = 0;
function dustBurst(x, y, z, n, size = 0.6) {
  for (let i = 0; i < n; i++) {
    const d = dust[dustIdx = (dustIdx + 1) % DUST_MAX];
    Object.assign(d, { x: x + (Math.random() - 0.5) * 0.3, y: y + 0.05, z: z + (Math.random() - 0.2) * 0.4, vx: (Math.random() - 0.5) * 1.4, vy: 0.4 + Math.random() * 0.7, vz: 0.6 + Math.random() * 1.2,
      life: 0, max: 0.45 + Math.random() * 0.35, s0: size * (0.6 + Math.random() * 0.5) });
    d.sp.visible = true;
  }
}
function clearDust() { for (const d of dust) { d.sp.visible = false; d.life = d.max = 1; } }
function updateDust(dt) {
  for (const d of dust) {
    if (!d.sp.visible) continue; d.life += dt; const k = d.life / d.max;
    if (k >= 1) { d.sp.visible = false; continue; }
    d.vx *= 1 - 2.5 * dt; d.vy *= 1 - 2 * dt; d.vz *= 1 - 2.5 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    d.sp.position.set(d.x, d.y, d.z); d.sp.scale.setScalar(d.s0 * (0.6 + 1.6 * k)); d.sp.material.opacity = 0.42 * (1 - k) * Math.min(1, k * 8);
  }
}

// ============================================================================ camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let camKick = 0, camBob = 0, camBobV = 0, stepSide = 1, camSway = 0, baseFov = 62;
function updateCamera(dt) {
  const px = P.position.x, pz = P.position.z, py = pl.y;
  if (state.mode === 'title' || state.mode === 'loading') {
    const a = performance.now() / 6000;
    camPos.set(px + Math.sin(a) * 2.6, CONFIG.groundY + 1.7, pz - 5.2); camLook.set(px, CONFIG.groundY + 1.05, pz + 1.2);
    camera.position.lerp(camPos, 1 - Math.exp(-3 * dt));
  } else {
    // step-driven bob: a damped spring kicked at every foot contact, plus a little side sway
    camBobV += (-camBob * 160 - camBobV * 16) * dt - camKick * 22; camKick = 0; camBob += camBobV * dt;
    camSway = damp(camSway, stepSide * 0.05 * Math.min(1, state.speed / 14), 6, dt);
    const camY = Math.max(py, CONFIG.groundY) * 0.8 + 3.45 + (state.mode === 'run' ? camBob : 0);
    const run = state.mode === 'run';
    // during the start the camera holds still while AJ sprints away from it, then it chases him
    const follow = run ? 3 + 22 * Math.min(1, Math.max(0, (state.time - 0.45) / 1.1)) ** 2 : 3;
    camPos.set(px * 0.7 + (run ? camSway : 0), camY, pz + 5.6 + (run ? Math.min(1.2, (state.speed - CONFIG.speedStart) * 0.06) : 0));
    camLook.set(px * 0.85, py * 0.6 + 1.05, pz - 10);
    if (state.mode === 'dead') { camPos.set(px + 2.2, py + 2.4, pz + 4.6); camLook.set(px, py + 0.9, pz); }
    camera.position.x = damp(camera.position.x, camPos.x, 9, dt);
    camera.position.y = damp(camera.position.y, camPos.y, 7, dt);
    camera.position.z = damp(camera.position.z, camPos.z, state.mode === 'dead' ? 3 : follow, dt);
    if (run && camera.position.z < pz + 3.2) camera.position.z = pz + 3.2;
  }
  const lk = camera.userData.look || camLook.clone(); lk.lerp(camLook, 1 - Math.exp(-8 * dt)); camera.userData.look = lk;
  camera.lookAt(lk);
  if (state.mode === 'run') camera.rotateZ(-camSway * 0.12 + (lanes[pl.lane] - pl.x) * 0.006);
  // a wider field of view the faster you go sells the speed without moving the world
  const fov = baseFov + (state.mode === 'run' ? clamp((state.speed - 10) * 0.42, 0, 7) : 0);
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = damp(camera.fov, fov, 3, dt); camera.updateProjectionMatrix(); }
  if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 0.4; camera.position.y += (Math.random() - 0.5) * shake * 0.4; shake = Math.max(0, shake - dt); }
  sun.position.set(px - 30, 60, pz + 25); sun.target.position.set(px, 0, pz - 6);
  scene.userData.sky.position.copy(camera.position);
}

// ============================================================================ coins/power-up visuals
function updateCoinVisuals(t) {
  _eu.set(0, t * 3.2, 0); _qq.setFromEuler(_eu);
  for (const c of coins) { if (!c.alive) continue; _p.set(c.x, c.y + Math.sin(t * 3 + c.z) * 0.05, c.z); _m.compose(_p, _qq, _s); coinMesh.setMatrixAt(c.slot, _m); }
  coinMesh.instanceMatrix.needsUpdate = true;
  for (const p of powerups) { p.obj.position.y = p.y + Math.sin(t * 2.5) * 0.12; p.ring.rotation.y = t * 2.4; }
}

// ============================================================================ UI
function showScreen(id) { for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id); if (id === 'gameover') state.mode = 'over'; }
let toastT;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 1900); }
function updateHUD() {
  $('score').textContent = Math.floor(state.score).toLocaleString(); $('coins').textContent = state.coins;
  $('mult').textContent = '×' + state.mult; $('mult').classList.toggle('hot', state.mult > 1);
  const pu = $('powerups'); let html = '';
  for (const [k, v] of Object.entries(active)) if (v > 0) html += `<div class="pu"><span>${PU_TYPES[k].icon}</span><div class="bar"><i style="width:${(v / CONFIG.powerupTime) * 100}%"></i></div></div>`;
  if (pu.innerHTML !== html) pu.innerHTML = html;
  $('danger').classList.toggle('show', pl.closeT > 0 && state.mode === 'run');
}
let paused = false;
function togglePause() {
  if (state.mode !== 'run' && !paused) return;
  paused = !paused; showScreen(paused ? 'pause' : null);
  if (paused) audio.suspend(); else { audio.resume(); last = performance.now(); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && state.mode === 'run' && !paused) togglePause(); });

function bindUI() {
  const click = () => audio.play('click', { volume: 0.6 });
  $('btn-play').onclick = async () => { click(); await audio.ctx.resume(); startRun(); };
  $('btn-again').onclick = async () => { click(); startRun(); };
  $('btn-menu').onclick = () => { click(); toTitle(); };
  $('btn-resume').onclick = () => { click(); togglePause(); };
  $('btn-quit').onclick = () => { click(); paused = false; audio.resume(); audio.stopMusic(); toTitle(); };
  $('btn-pause').onclick = () => togglePause();
  for (const id of ['vol-music', 'vol-sfx']) {
    const el = $(id); el.value = settings[id === 'vol-music' ? 'music' : 'sfx'] * 100;
    el.oninput = () => { settings[id === 'vol-music' ? 'music' : 'sfx'] = el.value / 100; audio.applyVolumes(); store.set('settings', settings); };
  }
  const q = $('quality'); q.value = settings.quality; q.onchange = () => { settings.quality = q.value; store.set('settings', settings); applyQuality(); };
}
function toTitle() {
  state.mode = 'title'; showScreen('title'); $('hud').classList.add('hidden');
  P.position.set(lanes[1], CONFIG.groundY, world.maxZ - 10); P.rotation.set(0, Math.PI, 0); pl.y = CONFIG.groundY; pl.x = lanes[1];
  Object.assign(ch, { x: lanes[1], dist: 2.6 }); for (const o of obstacles) scene.remove(o.obj); obstacles.length = 0;
  world.lastK = null; world.update(P.position.z);
  $('best').textContent = state.best.toLocaleString(); $('total-coins').textContent = state.totalCoins.toLocaleString();
}

// ============================================================================ loop
let last = performance.now(), dtS = 1 / 60, perfAcc = 0, perfN = 0;
function frame(now) {
  const raw = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
  // smoothed timestep: removes the micro-stutter caused by uneven browser frame timing
  dtS += (raw - dtS) * 0.18; const dt = Math.min(0.05, Math.abs(raw - dtS) < 0.012 ? dtS : raw);
  if (paused || !world) { if (world) renderer.render(scene, camera); return; }
  if (state.mode === 'run') { const n = dt > 0.026 ? 2 : 1; for (let i = 0; i < n && state.mode === 'run'; i++) updateRun(dt / n); }
  if (P) { updateChaser(dt); animate(dt); updateCamera(dt); world.update(P.position.z); }
  updateDust(dt); updateCoinVisuals(now / 1000);
  if (state.mode === 'run') updateHUD();
  renderer.render(scene, camera);
  // adaptive resolution: keep the game smooth on slower PCs
  perfAcc += raw; perfN++;
  if (perfAcc > 1.5) {
    const ms = perfAcc / perfN * 1000; perfAcc = 0; perfN = 0;
    if (ms > 21 && curPR > basePR * 0.55) { curPR = Math.max(basePR * 0.55, curPR * 0.85); renderer.setPixelRatio(curPR); }
    else if (ms < 15 && curPR < basePR) { curPR = Math.min(basePR, curPR * 1.1); renderer.setPixelRatio(curPR); }
  }
  window.__stats = { fps: Math.round(1 / Math.max(dtS, 1e-3)), pr: +curPR.toFixed(2), calls: renderer.info.render.calls, tris: renderer.info.render.triangles, mode: state.mode, z: P?.position.z, score: state.score, coins: state.coins, obstacles: obstacles.length, coinsAlive: coins.length, alive: state.mode, dist: state.dist, speed: state.speed };
}

// ============================================================================ boot
async function boot() {
  resize(); applyQuality(); bindUI();
  setProgress('audio', 0, 'Loading sounds…');
  const audioP = audio.loadAll(SFX, CONFIG.music).then(() => audio.findUserTracks()).then(() => setProgress('audio', 1));
  setProgress('anims', 0, 'Looking for animations…');
  const animP = loadAnimationClips();
  world = new World(scene, renderer, f => setProgress('map', f, `Loading railway map… ${Math.round(f * 100)}%`));
  const worldP = world.load().then(w => { setProgress('map', 1, 'Building the map…'); return w; });
  const { clips, files, roles } = await animP;
  setProgress('chars', 0.1, 'Loading AJ and the Peasant…');
  const [p, c] = await Promise.all([
    loadCharacter(CONFIG.player, { run: clips.run, jump: clips.jump, roll: clips.roll, idle: clips.idle, stumble: clips.stumble, fall: clips.fall }),
    loadCharacter(CONFIG.chaser, { run: clips.run, chaserRun: clips.chaserRun, catch: clips.catch, idle: clips.idle }, { heavy: true, cadence: 0.94, armAmp: 1.15, lean: 0.05 }),
  ]);
  P = p; C = c; P.name = 'AJ'; C.name = 'Peasant'; scene.add(P); scene.add(C); setProgress('chars', 1);
  await Promise.all([worldP, audioP]);
  applyQuality();
  const info = [];
  if (!world.fromMap) info.push('Railway map not found — using simple scenery. Run START_GAME.bat so it copies Subway_Railway_Environment.glb from your Desktop.');
  info.push(audio.userTracks?.length ? `Music folder: ${audio.userTracks.length} track(s)` : 'Music: built-in tracks (add track1.mp3, track2.mp3… to the music folder)');
  info.push(Object.keys(roles).length ? `Animations: ${Object.entries(roles).map(([r, f]) => r + ' → ' + f).join(', ')}` : 'No animation clips found — using built-in animations.');
  $('assetinfo').textContent = info.join('  ·  ');
  window.__boot = { fromMap: world.fromMap, templates: Object.fromEntries(Object.entries(world.templates).map(([k, t]) => [k, { type: t.type, len: +t.len.toFixed(2), roof: +t.roof.toFixed(2), clear: t.clear, maxProf: +Math.max(...t.prof).toFixed(2) }])), mapLen: world.length, minZ: world.minZ, maxZ: world.maxZ, animFiles: files, roles };
  $('loading').classList.add('hidden');
  toTitle(); camera.position.set(P.position.x, 2, P.position.z - 6);
}
renderer.setAnimationLoop(frame);
boot().catch(e => { console.error(e); $('loadtext').textContent = 'Error: ' + e.message; window.__bootError = String(e.stack || e); });

// test hooks (used by the automated tester; harmless in play)
window.__game = { act, startRun, state, pl, obstacles, coins, active, spawn, groundAt, step: dt => { updateRun(dt); updateChaser(dt); }, animate, dustBurst, get C() { return C; }, camera, clear: () => { for (const o of obstacles) scene.remove(o.obj); obstacles.length = 0; nextRowZ = -1e9; }, get world() { return world; }, get P() { return P; } };
