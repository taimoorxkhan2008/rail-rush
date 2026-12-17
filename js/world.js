// Loads the Blender railway map, turns its trains/obstacles into spawnable templates,
// merges the static scenery into frustum-culled chunks, and loops it endlessly.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from './config.js';

// trains / obstacles taken out of the scenery and re-used by the spawner
export const TEMPLATE_DEFS = [
  { key: 'metro', type: 'train', nodes: ['Train_Metro_CarA_MainBody', 'Train_Metro_CarB_MainBody'], canMove: true, lights: true },
  { key: 'commuter', type: 'train', nodes: ['Train_Commuter_Car1_Body', 'Train_Commuter_Car2_Body'], canMove: true, lights: true },
  { key: 'freight', type: 'train', nodes: ['Train_Freight_Locomotive_Body', 'Train_Freight_ContainerFlat_Body', 'Train_Freight_BallastHopper_Body'] },
  { key: 'tanker', type: 'train', nodes: ['Train_Freight_TankWagon_01_Body', 'Train_Freight_TankWagon_02_Body'] },
  { key: 'carrier', type: 'train', nodes: ['Train_Freight_CarCarrier_Body'] },
  { key: 'ramp', type: 'ramp', nodes: ['Train_RampTrain_RampWagon', 'Train_RampTrain_Boxcar_01', 'Train_RampTrain_RoofBridgePlate', 'Train_RampTrain_Boxcar_02'] },
  { key: 'closure', type: 'jump', nodes: ['Obstacle_Jump_ClosureBoard_01'] },
  { key: 'buffer', type: 'jump', nodes: ['Obstacle_Jump_BufferStop_01'] },
  { key: 'sleepers', type: 'jump', nodes: ['Obstacle_Jump_SleeperStack_01'] },
  { key: 'toolbox', type: 'jump', nodes: ['Obstacle_Jump_EquipmentBox_01'] },
  { key: 'redwhite', type: 'jump', nodes: ['Barrier_RedWhite_01'] },
  { key: 'tallbar', type: 'slide', nodes: ['Obstacle_Slide_TallBarrier_01', 'Obstacle_Slide_TallBarrier_StopText_01'] },
  { key: 'gauge', type: 'slide', nodes: ['Obstacle_Slide_GaugeFrame_01', 'Obstacle_Slide_GaugeFrame_ClearanceText_01'] },
];
// anything with these name prefixes is removed from the static scenery (it would sit in the running lanes)
const DYNAMIC_PREFIX = ['Train_', 'Vehicle_', 'Obstacle_', 'Barrier_', 'Cone_Safety', 'Maintenance_TrackTrolley', 'Barricade_'];
const LANE_PROP_PREFIX = ['Prop_', 'Sign_Warning', 'Street_'];
// stretches with low overhead clearance (road bridge, tunnel) where no train/ramp is parked, so roof-runners never hit the ceiling
export const LOW_CLEARANCE_ZONES = [[-82, -48], [-43, -32]];

export class World {
  constructor(scene, renderer, onProgress) {
    this.scene = scene; this.renderer = renderer; this.onProgress = onProgress;
    this.templates = {}; this.copies = []; this.fromMap = false;
  }

  async load() {
    let gltf = null;
    try {
      const draco = new DRACOLoader().setDecoderPath('vendor/three/addons/libs/draco/gltf/');
      gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(CONFIG.mapFile, e => e.total && this.onProgress?.(e.loaded / e.total));
    } catch (e) { console.warn('Map not found, using fallback scenery', e); }
    if (gltf) { this.fromMap = true; this.buildFromMap(gltf.scene); }
    else this.buildFallback();
    return this;
  }

  // -------------------------------------------------------------- map path
  buildFromMap(root) {
    root.updateMatrixWorld(true);
    // 1) templates
    const byName = {}; root.traverse(o => { if (o.name) byName[o.name] = byName[o.name] || o; });
    for (const def of TEMPLATE_DEFS) {
      const g = new THREE.Group(); g.name = 'TPL_' + def.key;
      for (const n of def.nodes) {
        const src = byName[n]; if (!src) continue;
        const c = src.clone(true); src.matrixWorld.decompose(c.position, c.quaternion, c.scale); g.add(c);
      }
      if (g.children.length) this.addTemplate(def, g);
    }
    // 2) strip dynamic objects from the scenery
    const kill = [];
    root.traverse(o => {
      if (o === root || !o.name) return;
      if (DYNAMIC_PREFIX.some(p => o.name.startsWith(p))) { kill.push(o); return; }
      if (LANE_PROP_PREFIX.some(p => o.name.startsWith(p))) {
        const b = new THREE.Box3().setFromObject(o); const cx = (b.min.x + b.max.x) / 2;
        if (Math.abs(cx) < 6.6 && b.max.y < 6) kill.push(o);
      }
    });
    for (const o of kill) o.parent && o.parent.remove(o);
    // overhead wires/brackets would cut through the heads of runners on train roofs: keep the masts, drop the wire mesh
    root.traverse(o => { if (/^OHLE_Catenary_Wires/.test(o.name)) o.visible = false; });
    root.updateMatrixWorld(true);
    // 3) merge into z-chunks per material
    const box = new THREE.Box3().setFromObject(root);
    this.minZ = box.min.z; this.maxZ = box.max.z; this.length = this.maxZ - this.minZ;
    // track extent: use the rails only (buildings may stick out)
    const rails = []; root.traverse(o => { if (/^Rail_Track_/.test(o.name)) rails.push(new THREE.Box3().setFromObject(o)); });
    if (rails.length) { this.minZ = Math.min(...rails.map(b => b.min.z)); this.maxZ = Math.max(...rails.map(b => b.max.z)); this.length = this.maxZ - this.minZ; }
    this.staticChunks = this.mergeChunks(root, 40);
    this.makeCopies();
  }

  mergeChunks(root, chunk) {
    const buckets = new Map();
    root.traverse(o => {
      if (!o.isMesh || !o.visible) return;
      let vis = true; o.traverseAncestors(a => { if (a.visible === false) vis = false; }); if (!vis) return;
      const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.index) { const n = g.attributes.position.count; const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); }
      g.computeBoundingBox(); const cz = (g.boundingBox.min.z + g.boundingBox.max.z) / 2;
      const size = g.boundingBox.max.z - g.boundingBox.min.z;
      const ci = size > chunk * 1.5 ? 'big' : Math.floor(cz / chunk);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const mat = mats[0]; const key = mat.uuid + '|' + ci;
      if (!buckets.has(key)) buckets.set(key, { mat, geos: [] });
      buckets.get(key).geos.push(g);
    });
    const group = new THREE.Group(); group.name = 'StaticScenery';
    for (const { mat, geos } of buckets.values()) {
      let merged = null;
      try { merged = mergeGeometries(geos, false); } catch (e) { merged = null; }
      const parts = merged ? [merged] : geos;
      for (const p of parts) {
        p.computeBoundingSphere();
        const m = new THREE.Mesh(p, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m);
        if (mat.transparent) m.renderOrder = 2;
      }
      if (merged) geos.forEach(g => g.dispose());
    }
    return group;
  }

  makeCopies() {
    for (let i = 0; i < 3; i++) {
      const c = i === 0 ? this.staticChunks : this.staticChunks.clone(); c.matrixAutoUpdate = true;
      this.scene.add(c); this.copies.push({ obj: c, index: i - 1 });
    }
    this.placeCopies(0);
  }

  // keeps copies at index k-1, k, k+1 around the player's current copy
  placeCopies(k) {
    const want = [k - 1, k, k + 1];
    const free = this.copies.filter(c => !want.includes(c.index));
    for (const w of want) if (!this.copies.find(c => c.index === w)) { const c = free.pop(); c.index = w; }
    for (const c of this.copies) { c.obj.position.z = -c.index * this.length; c.obj.updateMatrixWorld(true); }
  }

  update(playerZ) {
    if (!this.copies.length || !(this.length > 0) || !Number.isFinite(playerZ)) return;   // map still loading
    const k = Math.floor((this.maxZ - playerZ) / this.length);
    if (k !== this.lastK) { this.placeCopies(k); this.lastK = k; }
  }

  // -------------------------------------------------------------- templates
  addTemplate(def, group) {
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const cx = (box.min.x + box.max.x) / 2, front = box.max.z;
    for (const c of group.children) { c.position.x -= cx; c.position.z -= front; }
    group.updateMatrixWorld(true);
    const len = box.max.z - box.min.z;
    group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    // surface profile: what a runner would stand on, sampled every 0.2 m
    const step = 0.2, n = Math.ceil(len / step) + 1, prof = new Float32Array(n);
    const ray = new THREE.Raycaster(); const down = new THREE.Vector3(0, -1, 0);
    const meshes = []; group.traverse(o => { if (o.isMesh) meshes.push(o); });
    if (def.type !== 'slide') {
      for (let i = 0; i < n; i++) {
        let h = 0;
        for (const x of [-0.5, 0, 0.5]) {
          ray.set(new THREE.Vector3(x, 30, -Math.min(Math.max(i * step, 0.01), Math.max(len - 0.01, 0.01))), down); ray.far = 40;
          const hit = ray.intersectObjects(meshes, false)[0]; if (hit && hit.point.y > h) h = hit.point.y;
        }
        prof[i] = h > CONFIG.groundY + 0.15 ? h : 0;
      }
      // dilate so thin boards / gaps between cars are never skipped by a fast runner
      const dil = Float32Array.from(prof);
      for (let i = 0; i < n; i++) for (let j = -1; j <= 1; j++) { const v = prof[i + j]; if (v !== undefined && v > dil[i]) dil[i] = v; }
      // keep gaps between coupled cars walkable: fill holes shorter than 2.5 m on roofs
      for (let i = 0; i < n; i++) if (dil[i] < 1.5) {
        let a = i - 1, b = i + 1; while (b < n && dil[b] < 1.5 && b - i < 14) b++;
        if (a >= 0 && b < n && dil[a] > 2.5 && dil[b] > 2.5) for (let k = i; k < b; k++) dil[k] = Math.min(dil[a], dil[b]);
      }
      prof.set(dil);
    }
    let clear = 99;
    if (def.type === 'slide') {
      ray.set(new THREE.Vector3(0, CONFIG.groundY + 0.1, -len / 2), new THREE.Vector3(0, 1, 0)); ray.far = 6;
      for (const z of [-0.05, -len / 2, -len + 0.05]) {
        ray.ray.origin.set(0, CONFIG.groundY + 0.1, z);
        const hit = ray.intersectObjects(meshes, false)[0]; if (hit) clear = Math.min(clear, hit.point.y);
      }
      if (clear > 5) clear = 1.65;
    }
    const roofs = [...prof].filter(v => v > 2.5); const roof = roofs.length ? Math.max(...roofs) : 0;
    this.templates[def.key] = { ...def, group, len, prof, step, clear, roof, height: box.max.y };
  }

  instance(key) {
    const t = this.templates[key]; const g = t.group.clone(true); g.name = key;
    return g;
  }

  // -------------------------------------------------------------- fallback scenery (when the GLB is missing)
  buildFallback() {
    const L = 360; this.minZ = -L / 2; this.maxZ = L / 2; this.length = L;
    const g = new THREE.Group();
    const M = (c, r = 0.8, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
    const ground = new THREE.Mesh(new THREE.BoxGeometry(80, 0.2, L), M(0x4a4846)); ground.position.y = -0.1; g.add(ground);
    const ballast = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, L), M(0x6d665e, 1)); ballast.position.y = 0.15; g.add(ballast);
    const sleeperGeo = new THREE.BoxGeometry(2.6, 0.2, 0.26), railGeo = new THREE.BoxGeometry(0.07, 0.17, L);
    const sleepers = new THREE.InstancedMesh(sleeperGeo, M(0x8d8a84), 3 * Math.floor(L / 0.65)); let k = 0; const mtx = new THREE.Matrix4();
    for (const x of CONFIG.lanes) {
      for (let z = -L / 2; z < L / 2; z += 0.65) { mtx.makeTranslation(x, 0.3, z); sleepers.setMatrixAt(k++, mtx); }
      for (const s of [-0.75, 0.75]) { const r = new THREE.Mesh(railGeo, M(0x9a9590, 0.35, 1)); r.position.set(x + s, 0.48, 0); g.add(r); }
    }
    g.add(sleepers);
    const rnd = (a, b) => a + Math.random() * (b - a);
    for (let z = -L / 2; z < L / 2; z += rnd(10, 18)) for (const side of [-1, 1]) {
      const w = rnd(8, 14), h = rnd(6, 26), d = rnd(9, 16);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(new THREE.Color().setHSL(rnd(0, 0.12), 0.25, rnd(0.3, 0.6))));
      b.position.set(side * (14 + w / 2), h / 2, z + d / 2); g.add(b);
    }
    g.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
    this.staticChunks = g; this.makeCopies();
    // primitive templates
    const box = (w, h, d, c, x = 0, y = 0, z = 0, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat || M(c)); m.position.set(x, y + h / 2, z - d / 2); return m; };
    const train = (len, color) => { const t = new THREE.Group(); t.add(box(2.9, 3.0, len, color, 0, 1.2, 0)); t.add(box(2.6, 0.6, len - 2, 0x222222, 0, 0.6, -1)); t.add(box(2.4, 0.08, len - 1, 0x777777, 0, 4.2, -0.5)); return t; };
    const defs = [
      ['metro', 'train', () => train(19.5, 0xdddddd), true], ['commuter', 'train', () => train(19.5, 0x8a2030), true],
      ['freight', 'train', () => train(30, 0xc0601a)], ['tanker', 'train', () => train(26, 0x333333)],
      ['ramp', 'ramp', () => { const t = new THREE.Group(); const s = new THREE.Shape(); s.moveTo(0, 0.45); s.lineTo(12, 4.25); s.lineTo(12, 0.45);
        const w = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 2.8, bevelEnabled: false }), M(0xd8a020)); w.rotation.y = Math.PI / 2; w.position.set(-1.4, 0, 0); t.add(w);
        const c = train(32, 0x2a4a7a); c.position.z = -12; t.add(c); return t; }],
      ['closure', 'jump', () => { const t = new THREE.Group(); t.add(box(2.4, 1.05, 0.1, 0xcc2222, 0, 0.55)); return t; }],
      ['toolbox', 'jump', () => { const t = new THREE.Group(); t.add(box(2.3, 0.95, 1.1, 0xe0a010, 0, 0.6)); return t; }],
      ['tallbar', 'slide', () => { const t = new THREE.Group(); t.add(box(2.7, 1.5, 0.1, 0xcc2222, 0, 1.7)); for (const x of [-1.4, 1.4]) t.add(box(0.12, 3.2, 0.12, 0xeeeeee, x, 0)); return t; }],
    ];
    for (const [key, type, make, canMove] of defs) this.addTemplate({ key, type, nodes: [], canMove, lights: canMove }, make());
  }
}
