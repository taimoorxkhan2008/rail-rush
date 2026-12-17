// Character animation for Mixamo rigs.
//  - Procedural locomotion with two-bone leg IK: the planted foot moves backwards at exactly the
//    running speed, so feet stick to the track (no skating) and the runner visibly pushes the ground.
//  - Optional Mixamo FBX clips (from /animations) are used when present, time-scaled to the run speed.
import * as THREE from 'three';

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3();
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
const BONES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'LeftToe_End', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase', 'RightToe_End', 'HeadTop_End',
  ...['Left', 'Right'].flatMap(s => [...FINGERS.flatMap(f => [1, 2, 3].map(i => `${s}Hand${f}${i}`)), `${s}HandThumb1`, `${s}HandThumb2`])];

export function normalizeTrackName(n) { return n.replace(/^mixamorig\d*[:_]?/i, 'mixamorig'); }
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = t => t * t * (3 - 2 * t);
const TAU = Math.PI * 2;
// key-framed swing path for the ankle: [t, z (fraction of half-stride), y (fraction of lift)]
const SWING = [[0, -1, 0], [0.18, -1.05, 0.55], [0.38, -0.65, 1.0], [0.6, 0.25, 0.85], [0.82, 1.08, 0.35], [1, 1, 0]];
function swingAt(t) {
  for (let i = 1; i < SWING.length; i++) if (t <= SWING[i][0]) {
    const [t0, z0, y0] = SWING[i - 1], [t1, z1, y1] = SWING[i]; const k = smooth((t - t0) / (t1 - t0));
    return [lerp(z0, z1, k), lerp(y0, y1, k)];
  }
  return [1, 0];
}

export class Animator {
  constructor(model, clips = {}, opts = {}) {
    this.model = model; this.opts = { cadence: 1, lift: 1, lean: 0, armAmp: 1, heavy: false, ...opts };
    this.bones = {}; this.rest = {}; this.parentRest = {};
    const all = []; model.traverse(o => { if (o.isBone) all.push(o); });
    for (const key of BONES) { const b = all.find(o => o.name.replace(/^mixamorig\d*[:_]?/i, '') === key); if (b) this.bones[key] = b; }
    model.updateMatrixWorld(true);
    const rootInv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const [k, b] of Object.entries(this.bones)) {
      this.rest[k] = b.quaternion.clone();
      const pq = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      this.parentRest[k] = rootInv.clone().multiply(pq);
    }
    // rest-pose measurements in model space (model units)
    const inv = model.matrixWorld.clone().invert();
    const P = k => this.bones[k] ? this.bones[k].getWorldPosition(new THREE.Vector3()).applyMatrix4(inv) : null;
    this.leftSign = Math.sign(P('LeftArm').x - P('RightArm').x) || 1;
    let ground = Infinity; for (const b of all) ground = Math.min(ground, b.getWorldPosition(_v).applyMatrix4(inv).y);
    this.ground = ground; this.unit = 1 / model.scale.y;          // model units per metre
    this.legs = {};
    for (const s of ['Left', 'Right']) {
      const hip = P(s + 'UpLeg'), knee = P(s + 'Leg'), ankle = P(s + 'Foot');
      const Lt = hip.distanceTo(knee), Ls = knee.distanceTo(ankle);
      const thigh0 = Math.atan2(knee.z - hip.z, -(knee.y - hip.y)), shin0 = Math.atan2(ankle.z - knee.z, -(ankle.y - knee.y));
      const toe = P(s + 'ToeBase') || ankle;
      this.legs[s] = { hip, Lt, Ls, thigh0, knee0: thigh0 - shin0, ankleH: ankle.y - ground, ankleZ: ankle.z, footLen: Math.hypot(toe.z - ankle.z, toe.y - ankle.y) };
    }
    this.hipH = (this.legs.Left.hip.y - ground) / this.unit;          // metres
    this.baseY = model.position.y; this.baseZ = model.position.z;
    this.u = 0; this.contactFlags = [false, false]; this.onContact = null;
    // clips
    this.mixer = new THREE.AnimationMixer(model); this.actions = {}; this.current = null; this.hipsRestPos = this.bones.Hips?.position.clone();
    for (const [role, clip] of Object.entries(clips)) if (clip) this.actions[role] = this.mixer.clipAction(this.prepareClip(clip, role));
  }

  prepareClip(clip, role) {
    clip = clip.clone(); const tracks = [];
    const keepY = ['roll', 'fall', 'catch', 'stumble'].includes(role);
    for (const tr of clip.tracks) {
      tr.name = normalizeTrackName(tr.name);
      const node = tr.name.slice(0, tr.name.lastIndexOf('.')), prop = tr.name.slice(tr.name.lastIndexOf('.') + 1);
      if (prop === 'scale') continue;
      if (prop === 'position') {
        if (!/Hips$/.test(node) || !this.hipsRestPos) continue;
        const v = tr.values, y0 = v[1];
        for (let i = 0; i < v.length; i += 3) { v[i] = this.hipsRestPos.x; v[i + 2] = this.hipsRestPos.z; v[i + 1] = this.hipsRestPos.y + (keepY ? v[i + 1] - y0 : 0); }
      }
      // running clips: remove any constant turn baked into the hips so the runner faces straight down the track
      if ((role === 'run' || role === 'chaserRun') && prop === 'quaternion' && /Hips$/.test(node)) {
        const q = new THREE.Quaternion(), f = new THREE.Vector3(); let sx = 0, sz = 0;
        for (let i = 0; i < tr.values.length; i += 4) { q.fromArray(tr.values, i); f.set(0, 0, 1).applyQuaternion(q); sx += f.x; sz += f.z; }
        const fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(sx, sz));
        for (let i = 0; i < tr.values.length; i += 4) { q.fromArray(tr.values, i); q.premultiply(fix); q.toArray(tr.values, i); }
      }
      tracks.push(tr);
    }
    clip.tracks = tracks; return clip;
  }
  hasClip(role) { return !!this.actions[role]; }
  play(role, { once = false, fade = 0.15, timeScale = 1 } = {}) {
    const a = this.actions[role]; if (!a) return false;
    a.timeScale = timeScale;
    if (this.current === a) return true;
    a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once; a.enabled = true; a.setEffectiveWeight(1);
    if (this.current) a.crossFadeFrom(this.current, fade, false); else a.fadeIn(fade);
    a.play(); this.current = a; return true;
  }

  // R expressed in model space, applied on top of the rest pose (P^-1 R P * rest)
  rot(key, x = 0, y = 0, z = 0, order = 'XYZ') {
    const b = this.bones[key]; if (!b) return;
    _e.set(x, y, z, order); _q.setFromEuler(_e); const P = this.parentRest[key];
    _q2.copy(P).invert().multiply(_q).multiply(P); b.quaternion.copy(_q2).multiply(this.rest[key]);
  }
  resetPose() {
    for (const [k, b] of Object.entries(this.bones)) b.quaternion.copy(this.rest[k]);
    if (this.hipsRestPos) this.bones.Hips.position.copy(this.hipsRestPos);
    this.model.position.y = this.baseY; this.model.position.z = this.baseZ; this.model.rotation.set(0, 0, 0);
  }

  // two-bone IK for one leg in the sagittal plane. z,y: ankle target in model units. footPitch: + = toes down
  legIK(side, z, y, footPitch = 0) {
    const L = this.legs[side]; const dz = z - L.hip.z, dy = y - L.hip.y;
    let D = Math.hypot(dz, dy); D = clamp(D, Math.abs(L.Lt - L.Ls) + 1e-3, (L.Lt + L.Ls) * 0.999);
    const a = Math.atan2(dz, -dy);
    const b = Math.acos(clamp((L.Lt * L.Lt + D * D - L.Ls * L.Ls) / (2 * L.Lt * D), -1, 1));
    const thigh = a + b, knee = Math.PI - Math.acos(clamp((L.Lt * L.Lt + L.Ls * L.Ls - D * D) / (2 * L.Lt * L.Ls), -1, 1));
    const dT = thigh - L.thigh0, dK = knee - L.knee0;
    this.rot(side + 'UpLeg', -dT, 0, 0); this.rot(side + 'Leg', dK, 0, 0); this.rot(side + 'Foot', footPitch - (dK - dT), 0, 0);
  }
  arms(sl, sr, lowerL, lowerR, elbowL, elbowR, outL = 0.1, outR = 0.1, crossL = 0, crossR = 0) {
    const S = this.leftSign;
    this.rot('LeftArm', sl, 0, -S * lowerL + S * outL, 'XZY'); this.rot('RightArm', sr, 0, S * lowerR - S * outR, 'XZY');
    this.rot('LeftForeArm', 0, -S * elbowL, S * crossL); this.rot('RightForeArm', 0, S * elbowR, -S * crossR);
  }
  fists(c = 1) {
    const S = this.leftSign;
    for (const f of FINGERS) for (const i of [1, 2, 3]) { this.rot(`LeftHand${f}${i}`, 0, 0, -S * 0.75 * c); this.rot(`RightHand${f}${i}`, 0, 0, S * 0.75 * c); }
    this.rot('LeftHandThumb2', 0, -S * 0.5 * c, 0); this.rot('RightHandThumb2', 0, S * 0.5 * c, 0);
  }
  footY(m) { return this.ground + m * this.unit; }

  // ------------------------------------------------------------------ locomotion
  run(dt, speed, { reach = false, lean = 0, landT = 0 } = {}) {
    const o = this.opts, U = this.unit;
    const c = clamp(2.3 + speed * 0.07, 2.6, 4.2) * o.cadence;               // strides per second (one stride = two steps)
    this.u = (this.u + dt * c) % 1;
    const base = -0.06;                                                       // runners keep their knees soft
    // how far a planted foot can travel (leg length + hip height limit it)
    const L = this.legs.Left, vert = (this.hipH + base) * U - L.ankleH;
    const legReach = Math.sqrt(Math.max(0, ((L.Lt + L.Ls) * 0.985) ** 2 - vert * vert)) / U;
    // stance fraction shrinks with speed so the planted foot moves back at ground speed (no skating)
    const st = clamp(Math.min(o.heavy ? 0.36 : 0.33, 2 * legReach * c / Math.max(0.1, speed)), 0.2, 0.4);
    const half = Math.min(speed * st / c / 2, legReach * 1.12);
    const lift = (0.3 + speed * 0.011) * o.lift;
    // pelvis: dips while a foot is loaded, rises in flight, squashes after a landing
    const uu = this.u % 0.5, inSt = uu < st;
    let bob = base + (inSt ? -0.06 * Math.sin(Math.PI * uu / st) : 0.035 * Math.sin(Math.PI * (uu - st) / (0.5 - st)));
    bob -= 0.11 * smooth(clamp(landT / 0.16, 0, 1));
    this.resetPose(); this.model.position.y = this.baseY + bob;
    const sides = [['Left', this.u], ['Right', (this.u + 0.5) % 1]];
    sides.forEach(([s, ul], i) => {
      let z, y, pitch;
      if (ul < st) {                       // stance: planted foot sweeps backwards at ground speed
        const f = ul / st; z = half - 2 * half * f; pitch = 0.6 * smooth(clamp((f - 0.5) / 0.5, 0, 1));
        y = this.legs[s].footLen * Math.sin(pitch) / U;            // heel lifts, toes stay on the track (push-off)
        if (!this.contactFlags[i]) { this.contactFlags[i] = true; this.onContact && this.onContact(s, z); }
      } else {
        this.contactFlags[i] = false;
        const t = (ul - st) / (1 - st); const [zz, yy] = swingAt(t); z = zz * half; y = yy * lift;
        pitch = t < 0.55 ? 0.7 * (1 - t / 0.55) + 0.15 : lerp(0.15, -0.2, (t - 0.55) / 0.45);
      }
      this.legIK(s, this.legs[s].ankleZ + z * U, this.footY(0) + this.legs[s].ankleH + (y - bob) * U, pitch);
    });
    const ph = TAU * this.u, sw = Math.cos(ph);          // left foot is in front at u = 0
    const leanF = 0.17 + clamp(speed - 10, 0, 15) * 0.006 + o.lean + lean;
    this.rot('Hips', 0.04, 0.16 * sw, 0);
    this.rot('Spine', leanF * 0.55, -0.12 * sw, 0); this.rot('Spine1', leanF * 0.3, -0.08 * sw, 0); this.rot('Spine2', 0.04, -0.04 * sw, 0);
    this.rot('Neck', -leanF * 0.45, 0.06 * sw, 0); this.rot('Head', -leanF * 0.3, 0.05 * sw, 0);
    const amp = 0.62 * o.armAmp;
    const aL = amp * sw, aR = -amp * sw;                 // left arm swings back when the left foot is forward
    const eL = 1.45 - 0.35 * Math.max(0, -sw), eR = 1.45 - 0.35 * Math.max(0, sw);
    this.arms(aL, aR, 1.32, 1.32, eL, eR, 0.12, 0.12, 0.25, 0.25);
    if (reach) { this.rot('RightArm', -1.35 + 0.15 * sw, 0, this.leftSign * 1.05, 'XZY'); this.rot('RightForeArm', 0, this.leftSign * 0.25, 0); }
    this.fists(1);
  }

  jump(p, airDur) {             // p 0..1 through the air
    this.resetPose();
    const up = smooth(clamp(p / 0.3, 0, 1)), down = smooth(clamp((p - 0.6) / 0.4, 0, 1));
    const tuck = up * (1 - down);
    this.legIK('Left', this.legs.Left.ankleZ + (0.28 * tuck + 0.12 * down) * this.unit, this.footY(0) + this.legs.Left.ankleH + (0.55 * tuck + 0.12 * down) * this.unit, 0.4 * tuck);
    this.legIK('Right', this.legs.Right.ankleZ + (-0.22 * tuck + 0.02 * down) * this.unit, this.footY(0) + this.legs.Right.ankleH + (0.38 * tuck + 0.06 * down) * this.unit, 0.7 * tuck);
    this.rot('Spine', 0.18 * tuck + 0.08, 0, 0); this.rot('Spine1', 0.08 * tuck, 0, 0); this.rot('Neck', -0.18 * tuck, 0, 0);
    this.arms(-1.25 * tuck + 0.2 * down, 0.55 * tuck - 0.3 * down, 1.2 - 0.6 * tuck, 1.25, 0.9, 1.3, 0.35 * tuck, 0.25);
    this.fists(0.7);
  }

  slide(p) {                     // feet-first slide under barriers; p 0..1
    this.resetPose();
    const k = smooth(clamp(p / 0.14, 0, 1)) * (1 - smooth(clamp((p - 0.86) / 0.14, 0, 1)));
    this.rot('Hips', -1.22 * k, 0.1 * k, 0);                       // lie back, feet first
    this.rot('Spine', 0.16 * k, 0, 0); this.rot('Spine1', 0.12 * k, 0, 0); this.rot('Neck', 0.55 * k, 0, 0); this.rot('Head', 0.3 * k, 0, 0);
    this.rot('LeftUpLeg', -0.28 * k, 0, 0); this.rot('LeftLeg', 0.1 * k, 0, 0); this.rot('LeftFoot', -0.35 * k, 0, 0);       // lead leg straight
    this.rot('RightUpLeg', 0.1 * k, 0, this.leftSign * 0.22 * k); this.rot('RightLeg', 2.35 * k, 0, 0); this.rot('RightFoot', 0.4 * k, 0, 0); // trailing leg tucked
    this.arms(0.75 * k, 0.95 * k, 1.35 - 0.35 * k, 1.35 - 0.2 * k, 0.3 + 0.4 * k, 0.2, 0.5 * k, 0.55 * k);                // hands trail for balance
    this.fists(0.6);
    this.model.position.y = this.baseY - Math.max(0, this.hipH - 0.3) * k;
    this.model.position.z = this.baseZ + 0.25 * k;
  }

  stumble(p) {
    this.run(0.016, 6, { lean: -0.5 * Math.sin(Math.min(1, p) * Math.PI) });
    const w = Math.sin(Math.min(1, p) * Math.PI);
    this.arms(-1.3 * w, -0.9 * w, 0.8, 0.5, 0.5, 0.7, 0.4, 0.5);
  }
  fall(p) {
    this.resetPose(); const w = smooth(clamp(p * 2.2, 0, 1));
    this.rot('Hips', -0.25 * w, 0, 0); this.rot('Spine', -0.35 * w, 0, 0); this.rot('Neck', -0.3 * w, 0, 0);
    this.arms(-1.7 * w, -1.5 * w, 0.4, 0.4, 0.3, 0.3, 0.6, 0.6);
    this.legIK('Left', this.legs.Left.ankleZ + 0.3 * w * this.unit, this.footY(0) + this.legs.Left.ankleH + 0.25 * w * this.unit, 0.2);
    this.legIK('Right', this.legs.Right.ankleZ, this.footY(0) + this.legs.Right.ankleH, 0);
    this.model.position.y = this.baseY - 0.05 * w;
  }
  catch(p) {
    this.resetPose(); const w = smooth(clamp(p * 2, 0, 1));
    this.rot('Spine', 0.3 * w, 0, 0); this.rot('Neck', -0.2 * w, 0, 0);
    this.arms(-1.3 * w, -1.3 * w, 0.35, 0.35, 0.35 * w, 0.35 * w, 0.05, 0.05);
    this.legIK('Left', this.legs.Left.ankleZ + 0.35 * w * this.unit, this.footY(0) + this.legs.Left.ankleH, 0);
    this.legIK('Right', this.legs.Right.ankleZ - 0.15 * w * this.unit, this.footY(0) + this.legs.Right.ankleH, 0.3 * w);
    this.model.position.y = this.baseY - 0.06 * w;
  }
  idle(t, angry = false) {
    this.resetPose(); const b = Math.sin(t * 1.9), sway = Math.sin(t * 0.55);
    this.model.position.y = this.baseY - 0.012 - 0.006 * b;
    this.legIK('Left', this.legs.Left.ankleZ, this.footY(0) + this.legs.Left.ankleH, 0);
    this.legIK('Right', this.legs.Right.ankleZ, this.footY(0) + this.legs.Right.ankleH, 0);
    this.rot('Hips', 0, 0.05 * sway, 0.02 * sway); this.rot('Spine', 0.03 * b, -0.04 * sway, 0); this.rot('Head', 0.04 * Math.sin(t * 0.7), 0.2 * Math.sin(t * 0.37), 0);
    this.arms(0.05 * b, 0.05 * b, 1.3, 1.3, 0.25, 0.25, 0.06, 0.06);
    if (angry) { const s = Math.sin(t * 9); this.rot('RightArm', -0.6, 0, this.leftSign * 0.9, 'XZY'); this.rot('RightForeArm', 0, this.leftSign * (1.4 + 0.25 * s), 0); this.fists(1); }
    else this.fists(0.25);
  }

  // drive: clip when available, procedural otherwise
  update(dt, s) {
    const role = s.clip || s.state;
    if (this.actions[role]) {
      this.resetPose();
      const ts = role === 'run' || role === 'chaserRun' ? clamp(s.speed / 9, 0.9, 2.2) : 1;
      this.play(role, { once: ['jump', 'roll', 'stumble', 'fall', 'catch'].includes(role), timeScale: ts });
      this.mixer.update(dt);
      if (role === 'roll') this.model.position.y = this.baseY;
      return;
    }
    if (this.current) { this.current.stop(); this.current = null; }
    switch (s.state) {
      case 'run': this.run(dt, s.speed, s); break;
      case 'jump': this.jump(s.p); break;
      case 'roll': this.slide(s.p); break;
      case 'stumble': this.stumble(s.p); break;
      case 'fall': this.fall(s.p); break;
      case 'catch': this.catch(s.p); break;
      default: this.idle(s.t, s.angry);
    }
  }
}
