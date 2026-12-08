// 4.35 Winter-Update: Schneefall, Schneedecke, Weihnachtsbaum, Laternensterne, Schneemänner,
// Geschenkejagd und Schneebälle. Nur aktiv im Winter (Einstellung „Winter“: Auto = Dezember–Februar).
import * as THREE from 'three';
import { G } from './state.js';
import { WEAPONS, WEAPON_ORDER } from './combat.js';
import { GeoBuilder, rgb } from './geo.js';
import { radialTexture } from './textures.js';
import { clamp, lerp, dist2, rand } from './utils.js';

export const SNOW = { value: 0.55 }; // Schneedecke in der Stadt (0..1)
export const SNOWWIN = { value: 0 };  // 1 = Winter: Berge sind verschneit

export function isWinter() {
  const m = G.settings.winter || 'auto';
  if (m === 'on') return true;
  if (m === 'off') return false;
  const mo = new Date().getMonth();
  return mo === 11 || mo <= 1;
}

// ------------------------------------------------------------ Schneedecke (Shader)
// Legt Schnee auf nach oben zeigende Flächen. Uniforms statt Defines -> kein Neu-Kompilieren beim Wetterwechsel.
const SNOW_FRAG = /* glsl */`
{
  float snNz = snN(vSnW.xz * 0.11) * 0.65 + snN(vSnW.xz * 0.93) * 0.35;
  float snAlt = smoothstep(150.0, 260.0, vSnW.y + snNz * 50.0) * snowWin;
  float snCov = max(snowAmt * snowK, snAlt);
  float snUp = smoothstep(0.45, 0.8, normalize(vSnN).y);
  float snS = snUp * smoothstep(0.0, 0.28, snCov * 1.3 - snNz * 0.9);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), snS);
  #ifdef STANDARD
    roughnessFactor = mix(roughnessFactor, 0.78, snS);
    metalnessFactor = mix(metalnessFactor, 0.0, snS);
  #endif
}
`;
export function addSnow(mat, k = 1) {
  if (!mat || mat.userData.snow) return;
  mat.userData.snow = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    sh.uniforms.snowAmt = SNOW; sh.uniforms.snowWin = SNOWWIN; sh.uniforms.snowK = { value: k };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnW; varying vec3 vSnN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 snw = vec4(transformed, 1.0); vec3 snn = objectNormal;
        #ifdef USE_INSTANCING
          snw = instanceMatrix * snw; snn = mat3(instanceMatrix) * snn;
        #endif
        snw = modelMatrix * snw; vSnW = snw.xyz; vSnN = mat3(modelMatrix) * snn; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
      uniform float snowAmt, snowWin, snowK; varying vec3 vSnW; varying vec3 vSnN;
      float snH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float snN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(snH(i), snH(i + vec2(1.0, 0.0)), f.x), mix(snH(i + vec2(0.0, 1.0)), snH(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('#include <emissivemap_fragment>', SNOW_FRAG + '\n#include <emissivemap_fragment>');
  };
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.customProgramCacheKey = () => prevKey() + '|snow' + k;
  mat.needsUpdate = true;
}

// ------------------------------------------------------------ Schneeflocken (komplett im Shader)
const FLAKE_VERT = /* glsl */`
uniform float uTime; uniform vec3 uCam; uniform float uScale;
attribute float aSize;
varying float vA;
void main() {
  const float BOX = 64.0, H = 36.0;
  vec3 s = position;
  float fall = fract(s.y + uTime * (0.032 + s.x * 0.018));
  vec3 p;
  p.x = uCam.x + mod(s.x * BOX + uTime * 0.9 - uCam.x, BOX) - BOX * 0.5 + sin(uTime * 0.8 + s.z * 40.0) * 0.45;
  p.z = uCam.z + mod(s.z * BOX + uTime * 0.35 - uCam.z, BOX) - BOX * 0.5 + cos(uTime * 0.6 + s.x * 30.0) * 0.45;
  p.y = uCam.y + 20.0 - fall * H;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = max(0.5, -mv.z);
  gl_PointSize = clamp(uScale * aSize / d, 1.0, 16.0);
  vA = smoothstep(0.0, 0.08, fall) * (1.0 - smoothstep(0.9, 1.0, fall)) * smoothstep(0.4, 2.5, d);
}`;
const FLAKE_FRAG = /* glsl */`
uniform float uAmt; uniform vec3 uCol;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.15, r) * vA * uAmt;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uCol, a);
}`;

// ------------------------------------------------------------ Geschenke (feste Verstecke)
// 14 in der Stadt (Bürgersteige an Laternen), 8 in den Orten des Umlands, Mirador & Gipfel – Reihenfolge nie ändern (Spielstände speichern die Nummern)
export const GIFT_POS = [
  [-589.9, -340], [577, 45.3], [-180, 370.1], [66, -370.1], [-610.1, 146], [260, 370.1], [-214, -50.1], [189.9, -14],
  [-254, -370.1], [370.1, -300], [-460, 370.1], [-29.9, 140], [-460, -109.9], [-370.1, 146],
  [-1133.9, -563.9], [1596.1, -573.9], [-1598.9, -2213.9], [256.9, -561.7], [166.1, -1788.9], [-498.9, -2403.9], [-1348.9, -1313.9], [711.1, -1373.9],
  [330, -2780], [1000, -2220],
];
const GIFT_COLS = [0xd62839, 0x1b9aaa, 0xf4d35e, 0x7b2cbf, 0x2a9d48, 0xff4fd8];

export class Winter {
  constructor(scene, world, env) {
    this.scene = scene; this.world = world; this.env = env;
    this.t = 0; this.balls = []; this.gifts = []; this.snowmen = []; this.flash = 0;
    G.winter = true; G.winterSnow = SNOW;
    SNOWWIN.value = 1;
    env.snowMode = true;
    env.raining = true; env.weatherT = 120 + Math.random() * 60; // Start mit leichtem Schneefall
    env.snow = 0.6;
    this.patchMaterials();
    this.buildFlakes();
    this.buildTree();
    this.buildLampStars();
    this.buildSnowmen();
    this.buildSanta();
    // Schneebälle im Waffenrad
    WEAPONS.snowball.hidden = false;
    if (!WEAPON_ORDER.includes('snowball')) WEAPON_ORDER.splice(WEAPON_ORDER.indexOf('boombox'), 0, 'snowball');
    G.blipFns = G.blipFns || [];
    G.blipFns.push((full) => {
      if (full || !G.player || !G.player.gifts) return [];
      const P = G.player, px = P.inCar ? P.vehicle.x : P.x, pz = P.inCar ? P.vehicle.z : P.z, out = [];
      for (const g of this.gifts) if (g.alive && dist2(g.x, g.z, px, pz) < 110 * 110) out.push({ x: g.x, z: g.z, col: '#ff4fd8', label: '🎁', r: 0.03, name: 'Geschenk' });
      return out;
    });
  }

  // alle statischen Welt-Materialien bekommen die Schneedecke (Straßen bleiben geräumt)
  patchMaterials() {
    const M = this.world.M || {};
    const skip = new Set([M.road, M.asph, M.poolw].filter(Boolean));
    const light = new Set([M.walk, M.concrete].filter(Boolean));
    const seen = new Set();
    this.scene.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m || seen.has(m)) continue;
        seen.add(m);
        if (skip.has(m) || m.transparent || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
        addSnow(m, light.has(m) ? 0.45 : 1);
      }
    });
  }

  buildFlakes() {
    const N = G.quality === 'low' ? 1500 : G.quality === 'medium' ? 2600 : 3600;
    const pos = new Float32Array(N * 3), size = new Float32Array(N);
    for (let i = 0; i < N * 3; i++) pos[i] = Math.random();
    for (let i = 0; i < N; i++) size[i] = 0.07 + Math.random() * 0.08;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.flakeU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uScale: { value: 700 }, uAmt: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.flakeU, vertexShader: FLAKE_VERT, fragmentShader: FLAKE_FRAG, transparent: true, depthWrite: false, fog: false });
    this.flakes = new THREE.Points(g, mat);
    this.flakes.frustumCulled = false; this.flakes.layers.set(1); this.flakes.renderOrder = 3;
    this.scene.add(this.flakes);
  }

  // Großer Weihnachtsbaum über dem Brunnen der Plaza Vieja
  buildTree() {
    const pl = this.world.pois.plaza; if (!pl) return;
    const y0 = this.world.groundHeight(pl.x, pl.z) + 0.75;
    const grp = new THREE.Group(); grp.position.set(pl.x, y0, pl.z);
    const tb = new GeoBuilder(true);
    tb.addGeometry(new THREE.CylinderGeometry(0.35, 0.5, 2, 8), new THREE.Matrix4().makeTranslation(0, 1, 0), rgb(0x4e3a2a));
    for (let k = 0; k < 5; k++) {
      const r = 4.6 - k * 0.82, h = 4.2 - k * 0.35, y = 1.4 + k * 2.55;
      const cone = new THREE.ConeGeometry(r, h, 18, 3, true);
      const p = cone.attributes.position, cl = [];
      for (let i = 0; i < p.count; i++) {
        const yy = p.getY(i), w = 1 + Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 9 + k) * 0.05;
        p.setX(i, p.getX(i) * w); p.setZ(i, p.getZ(i) * w);
        if (yy < -h / 2 + 0.01) p.setY(i, yy - 0.35);
        const v = 0.62 + 0.38 * ((yy + h / 2) / h);
        cl.push(...rgb(0x1f4d2b, v));
      }
      cone.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
      cone.computeVertexNormals();
      tb.addGeometry(cone, new THREE.Matrix4().makeTranslation(0, y + h / 2, 0));
    }
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    addSnow(treeMat, 0.8);
    const tree = new THREE.Mesh(tb.build(), treeMat);
    tree.castShadow = G.quality !== 'low';
    grp.add(tree);
    const top = 1.4 + 4 * 2.55 + (4.2 - 4 * 0.35);
    const rAt = (h) => Math.max(0.15, 4.4 * (1 - (h - 1.4) / (top - 1.4)));
    // Kugeln
    const balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.24, 1), new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0.6 }), 70);
    const m = new THREE.Matrix4(), c = new THREE.Color(), BC = [0xd62839, 0xf4d35e, 0x1b9aaa, 0xff4fd8, 0xe8e8f0];
    for (let i = 0; i < 70; i++) {
      const h = 2 + Math.random() * (top - 3), a = Math.random() * Math.PI * 2, r = rAt(h) * 0.92;
      m.makeTranslation(Math.cos(a) * r, h, Math.sin(a) * r); balls.setMatrixAt(i, m);
      balls.setColorAt(i, c.setHex(BC[i % BC.length]));
    }
    grp.add(balls);
    // Lichterkette (Spirale)
    const NL = 220;
    this.treeLights = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.075, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), NL);
    for (let i = 0; i < NL; i++) {
      const t = i / NL, h = 1.6 + t * (top - 2.2), a = t * Math.PI * 2 * 9, r = rAt(h) * 0.97 + 0.05;
      m.makeTranslation(Math.cos(a) * r, h, Math.sin(a) * r); this.treeLights.setMatrixAt(i, m);
      this.treeLights.setColorAt(i, c.setRGB(1, 0.78, 0.45));
    }
    grp.add(this.treeLights);
    // Stern
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.42 : 1; star[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    const sg = new THREE.ExtrudeGeometry(star, { depth: 0.18, bevelEnabled: false }).translate(0, 0, -0.09);
    this.starMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.25, 0.4) });
    this.treeStar = new THREE.Mesh(sg, this.starMat);
    this.treeStar.position.y = top + 0.7;
    grp.add(this.treeStar);
    this.scene.add(grp);
    this.tree = grp;
  }

  // Leuchtende Neon-Sterne an allen Straßenlaternen
  buildLampStars() {
    const W = this.world; if (!W.lamps || !W.lamps.length) return;
    const s = new THREE.Shape();
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.2 : 0.48; s[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    const geo = new THREE.ShapeGeometry(s).translate(0, 5.5, 0.16);
    this.lampStarMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, this.lampStarMat, W.lamps.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
    const SC = [[1.0, 0.8, 0.35], [1.0, 0.35, 0.8], [0.35, 0.9, 1.0], [0.95, 0.95, 1.0]];
    W.lamps.forEach((L, i) => {
      m.compose(p.set(L.x, L.y, L.z), q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, L.yaw), one);
      im.setMatrixAt(i, m);
      const k = SC[(Math.floor(L.x / 37) + Math.floor(L.z / 41)) & 3];
      im.setColorAt(i, c.setRGB(k[0], k[1], k[2]));
    });
    im.computeBoundingSphere();
    this.scene.add(im);
    W.lampDeco = im; // fällt mit der Laterne um (world.update)
  }

  // Schneemänner auf Plätzen, in Parks und am Strand – Autos fahren sie um
  buildSnowmen() {
    const W = this.world, b = new GeoBuilder(true);
    const white = rgb(0xf2f5fa), black = rgb(0x18181c);
    const sph = (r, y) => b.addGeometry(new THREE.IcosahedronGeometry(r, 2), new THREE.Matrix4().makeTranslation(0, y, 0), white);
    sph(0.62, 0.55); sph(0.45, 1.38); sph(0.32, 2.0);
    for (const [x, y] of [[-0.11, 2.07], [0.11, 2.07]]) b.addGeometry(new THREE.SphereGeometry(0.045, 6, 4), new THREE.Matrix4().makeTranslation(x, y, 0.28), black);
    for (const y of [1.25, 1.45, 1.65]) b.addGeometry(new THREE.SphereGeometry(0.05, 6, 4), new THREE.Matrix4().makeTranslation(0, y, 0.43), black);
    b.addGeometry(new THREE.ConeGeometry(0.06, 0.34, 8).rotateX(Math.PI / 2), new THREE.Matrix4().makeTranslation(0, 1.98, 0.45), rgb(0xff7a1a));
    b.addGeometry(new THREE.TorusGeometry(0.3, 0.07, 6, 14).rotateX(Math.PI / 2), new THREE.Matrix4().makeTranslation(0, 1.72, 0), rgb(0xd62839));
    b.addGeometry(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 14), new THREE.Matrix4().makeTranslation(0, 2.25, 0), black);
    b.addGeometry(new THREE.CylinderGeometry(0.22, 0.24, 0.36, 14), new THREE.Matrix4().makeTranslation(0, 2.45, 0), black);
    for (const s of [-1, 1]) b.addGeometry(new THREE.CylinderGeometry(0.025, 0.035, 0.75, 5).rotateZ(s * 1.0), new THREE.Matrix4().makeTranslation(s * 0.62, 1.55, 0), rgb(0x5a3d26));
    // Plätze: rund um den Baum, dazu freie Stellen aus der Welt (keine Hindernisse in der Nähe)
    const spots = [];
    const pl = W.pois.plaza;
    if (pl) for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + k * Math.PI / 2; spots.push([pl.x + Math.cos(a) * 10.5, pl.z + Math.sin(a) * 10.5]); }
    const cand = [[-80, 175], [-106, 172], [172, 172], [250, 235], [415, 300], [445, -120], [420, -340], [-320, 110], [-240, 340], [100, 378], [-30, 366], [234, 114], [-228, 12], [640, 70], [-160, -752], [40, -440]];
    const _b = [], _c = [];
    for (const [cx, cz] of cand) {
      if (spots.length >= 16) break;
      for (const [ox, oz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5], [3.5, 3.5]]) {
        const x = cx + ox, z = cz + oz, gy = W.groundHeight(x, z);
        if (gy < 0.05) continue;
        _b.length = 0; _c.length = 0; W.query(x, z, 1.6, _b, _c);
        if (_b.some((q) => x > q.x0 - 1.2 && x < q.x1 + 1.2 && z > q.z0 - 1.2 && z < q.z1 + 1.2) || _c.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 1.2)) continue;
        spots.push([x, z]); break;
      }
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    this.smIM = new THREE.InstancedMesh(b.build(), mat, spots.length);
    this.smIM.castShadow = G.quality !== 'low';
    spots.forEach(([x, z], i) => {
      const y = W.groundHeight(x, z), yaw = Math.random() * Math.PI * 2;
      const sm = { x, z, y, yaw, alive: true, t: 0 };
      sm.c = W.addCircle(x, z, 0.65, y + 2.6, 'snowman', { sm });
      sm.c.onHit = (v) => this.smashSnowman(sm, v);
      this.snowmen.push(sm);
      this.setSnowman(i);
    });
    this.smIM.computeBoundingSphere();
    this.scene.add(this.smIM);
  }
  setSnowman(i) {
    const s = this.snowmen[i], m = new THREE.Matrix4();
    if (s.alive) m.compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, s.yaw), new THREE.Vector3(1, 1, 1));
    else m.makeScale(0, 0, 0);
    this.smIM.setMatrixAt(i, m); this.smIM.instanceMatrix.needsUpdate = true;
  }
  smashSnowman(sm, v) {
    if (!sm.alive) return;
    sm.alive = false; sm.c.alive = false; sm.t = 0;
    this.setSnowman(this.snowmen.indexOf(sm));
    G.effects.dust(sm.x, sm.y + 1, sm.z, 18, [0.95, 0.97, 1]);
    G.effects.dust(sm.x, sm.y + 0.4, sm.z, 12, [0.95, 0.97, 1]);
    if (v && v.driver === 'player') { G.stats.snowmen = (G.stats.snowmen || 0) + 1; G.cam.shake(0.15); }
    G.audio.click();
  }

  // ---------------------------------------------------------- Fliegender Weihnachtsmann
  // Rentier als eine Geometrie (Flugpose: Beine nach vorn und hinten gestreckt)
  reindeerGeo(lead = false) {
    const b = new GeoBuilder(true), fur = rgb(0x7a5232), dark = rgb(0x4a3220), light = rgb(0xd8c3a5), horn = rgb(0xcfb48a);
    const M = (x, y, z, rx = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)).setPosition(x, y, z);
    b.addGeometry(new THREE.CapsuleGeometry(0.32, 1.0, 4, 8).rotateX(Math.PI / 2), M(0, 1.2, 0), fur);
    b.addGeometry(new THREE.CylinderGeometry(0.14, 0.2, 0.7, 7), M(0, 1.55, 0.62, 0.7), fur);
    b.addGeometry(new THREE.BoxGeometry(0.24, 0.26, 0.48), M(0, 1.86, 0.92, 0.25), fur);
    b.addGeometry(new THREE.BoxGeometry(0.2, 0.2, 0.08), M(0, 1.15, -0.72), light);
    for (const s of [-1, 1]) {
      b.addGeometry(new THREE.CylinderGeometry(0.035, 0.045, 0.6, 5), M(s * 0.12, 2.22, 0.85, -0.2, s * 0.35), horn);
      b.addGeometry(new THREE.CylinderGeometry(0.03, 0.035, 0.32, 5), M(s * 0.26, 2.42, 0.98, 0.9, s * 0.3), horn);
      b.addGeometry(new THREE.CylinderGeometry(0.03, 0.035, 0.28, 5), M(s * 0.3, 2.47, 0.78, -0.6, s * 0.6), horn);
      b.addGeometry(new THREE.CylinderGeometry(0.06, 0.05, 0.75, 6), M(s * 0.16, 0.95, 0.55, 1.1), dark);
      b.addGeometry(new THREE.CylinderGeometry(0.06, 0.05, 0.75, 6), M(s * 0.16, 0.95, -0.55, -1.1), dark);
    }
    b.addGeometry(new THREE.SphereGeometry(lead ? 0.1 : 0.06, 8, 6), M(0, 1.84, 1.18), lead ? [2.5, 0.15, 0.1] : rgb(0x1a1210));
    return b.build();
  }
  buildSanta() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
    // Schlitten mit Weihnachtsmann und Geschenkesack
    const b = new GeoBuilder(true), red = rgb(0xc8102e), gold = rgb(0xe8b84a), white = rgb(0xf4f4f4), skin = rgb(0xf1c27d);
    const M = (x, y, z, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
    b.box(-0.75, 0.45, -1.2, 0.75, 1.0, 1.1, { col: red });
    b.box(-0.75, 1.0, -1.2, 0.75, 1.7, -0.75, { col: red });
    b.box(-0.8, 0.95, -1.25, 0.8, 1.05, 1.15, { col: gold });
    b.box(-0.8, 1.65, -1.25, 0.8, 1.78, -0.7, { col: gold });
    b.addGeometry(new THREE.TorusGeometry(0.45, 0.06, 6, 14, Math.PI).rotateY(Math.PI / 2), M(0, 0.95, 1.1, 0, 0, 0), red);
    for (const s of [-1, 1]) {
      b.box(s * 0.62 - 0.05, 0.05, -1.4, s * 0.62 + 0.05, 0.13, 1.3, { col: gold });
      b.addGeometry(new THREE.TorusGeometry(0.35, 0.05, 6, 10, Math.PI / 2).rotateY(Math.PI / 2), M(s * 0.62, 0.45, 1.3, 0, 0, 0), gold);
      for (const z of [-0.8, 0.6]) b.box(s * 0.62 - 0.04, 0.13, z - 0.04, s * 0.62 + 0.04, 0.45, z + 0.04, { col: gold });
    }
    // Weihnachtsmann
    b.addGeometry(new THREE.CylinderGeometry(0.42, 0.5, 0.9, 10), M(0, 1.45, -0.35), red);
    b.addGeometry(new THREE.CylinderGeometry(0.51, 0.51, 0.12, 10), M(0, 1.2, -0.35), rgb(0x1a1a1a));
    b.addGeometry(new THREE.SphereGeometry(0.27, 10, 8), M(0, 2.1, -0.32), skin);
    b.addGeometry(new THREE.ConeGeometry(0.28, 0.5, 10), M(0, 1.83, -0.18, Math.PI + 0.25), white);
    b.addGeometry(new THREE.CylinderGeometry(0.3, 0.3, 0.12, 10), M(0, 2.3, -0.32), white);
    b.addGeometry(new THREE.ConeGeometry(0.27, 0.6, 10), M(0, 2.6, -0.42, -0.5), red);
    b.addGeometry(new THREE.SphereGeometry(0.1, 8, 6), M(0, 2.8, -0.68), white);
    for (const s of [-1, 1]) b.addGeometry(new THREE.CylinderGeometry(0.11, 0.1, 0.65, 7), M(s * 0.45, 1.6, 0.0, 1.1, 0, s * 0.2), red);
    // Sack
    b.addGeometry(new THREE.SphereGeometry(0.62, 10, 8).scale(1, 1.1, 0.9), M(0.05, 1.65, -0.95), rgb(0x8a5a32));
    for (const [x, y, z, c] of [[-0.3, 2.3, -0.9, 0x1b9aaa], [0.3, 2.25, -1.05, 0xf4d35e], [0.0, 2.45, -0.75, 0xff4fd8]]) b.box(x - 0.17, y - 0.17, z - 0.17, x + 0.17, y + 0.17, z + 0.17, { col: rgb(c) });
    g.add(new THREE.Mesh(b.build(), mat));
    // Rentiere (zwei Paare) mit Zügeln
    this.deer = [];
    const deerGeo = this.reindeerGeo(false), leadGeo = this.reindeerGeo(true);
    const pts = [];
    [[-0.55, 3.0], [0.55, 3.0], [-0.55, 5.2], [0.55, 5.2]].forEach(([x, z], i) => {
      const d = new THREE.Mesh(i >= 2 && x < 0 ? leadGeo : deerGeo, mat);
      d.position.set(x, 0.1, z); d.userData.ph = i * 1.3; g.add(d); this.deer.push(d);
      pts.push(new THREE.Vector3(x * 0.6, 1.25, 1.0), new THREE.Vector3(x, 1.4, z - 0.5));
    });
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xe8b84a })));
    // leuchtende Nase
    this.noseGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 64), color: 0xff3020, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.noseGlow.position.set(-0.55, 1.94, 6.38); this.noseGlow.scale.set(1.6, 1.6, 1); g.add(this.noseGlow);
    g.scale.setScalar(1.8);
    g.traverse((o) => { o.frustumCulled = false; });
    this.scene.add(g);
    this.santa = g;
    // Sternenstaub-Spur
    const TN = 90;
    this.trailPos = new Float32Array(TN * 3); this.trailCol = new Float32Array(TN * 3); this.trailI = 0; this.trailT = 0;
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3));
    this.trail = new THREE.Points(tg, new THREE.PointsMaterial({ size: 1.6, map: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    this.trail.frustumCulled = false;
    this.scene.add(this.trail);
    // Flugbahn: Kreis um einen Mittelpunkt (Titelbild/Missionen können ihn verschieben)
    this.sk = { a: Math.random() * Math.PI * 2, cx: 40, cz: 0, r: 520, y: 95, speed: 30, tcx: 40, tcz: 0, tr: 520, ty: 95 };
    this.bellT = 0;
  }
  // Schlitten über einen Ort kreisen lassen (null = wieder große Runde über der Stadt)
  santaOrbit(x, z, r = 60, y = 40, snap = false) {
    const S = this.sk;
    if (x == null) { S.tcx = 40; S.tcz = 0; S.tr = 520; S.ty = 95; } else { S.tcx = x; S.tcz = z; S.tr = r; S.ty = y; }
    if (snap) { S.cx = S.tcx; S.cz = S.tcz; S.r = S.tr; S.y = S.ty; }
  }
  updateSanta(dt) {
    const S = this.sk, g = this.santa; if (!g) return;
    const k = 1 - Math.exp(-dt * 0.35);
    S.cx += (S.tcx - S.cx) * k; S.cz += (S.tcz - S.cz) * k; S.r += (S.tr - S.r) * k; S.y += (S.ty - S.y) * k;
    S.a += (S.speed / Math.max(20, S.r)) * dt;
    const x = S.cx + Math.cos(S.a) * S.r, z = S.cz + Math.sin(S.a) * S.r, y = S.y + Math.sin(this.t * 0.4) * 4 + Math.sin(this.t * 1.7) * 0.6;
    g.position.set(x, y, z);
    g.rotation.set(0, Math.atan2(-Math.sin(S.a), Math.cos(S.a)), -0.18); // Flugrichtung (gegen den Uhrzeigersinn) + Schräglage
    for (const d of this.deer) d.position.y = 0.1 + Math.sin(this.t * 5 + d.userData.ph) * 0.18;
    this.noseGlow.material.opacity = 0.6 + 0.4 * Math.sin(this.t * 4);
    // Spur
    this.trailT -= dt;
    if (this.trailT <= 0) {
      this.trailT = 0.04;
      const i = this.trailI = (this.trailI + 1) % (this.trailPos.length / 3);
      const bx = x - Math.cos(g.rotation.y) * 0, back = new THREE.Vector3(0, 1.2, -2.4).applyEuler(g.rotation).multiplyScalar(1.8);
      this.trailPos[i * 3] = bx + back.x + (Math.random() - 0.5) * 0.8; this.trailPos[i * 3 + 1] = y + back.y + (Math.random() - 0.5) * 0.8; this.trailPos[i * 3 + 2] = z + back.z + (Math.random() - 0.5) * 0.8;
      this.trailCol[i * 3] = 1.0; this.trailCol[i * 3 + 1] = 0.85; this.trailCol[i * 3 + 2] = 0.4;
      this.trail.geometry.attributes.position.needsUpdate = true;
    }
    const f = Math.exp(-dt * 1.6);
    for (let i = 0; i < this.trailCol.length; i++) this.trailCol[i] *= f;
    this.trail.geometry.attributes.color.needsUpdate = true;
    // Schlittenglöckchen in der Nähe
    const cam = G.camera.position, dd = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    this.bellT -= dt;
    if (dd < 220 && this.bellT <= 0 && G.audio && G.audio.ready && !G.interior) { this.bellT = 0.16 + Math.random() * 0.12; this.bell(Math.min(1, 40 / dd)); }
  }
  bell(v) {
    const A = G.audio, ctx = A.ctx; if (!ctx) return;
    const t = ctx.currentTime, f = [2349, 2637, 2960][Math.floor(Math.random() * 3)];
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    g.connect(A.sfx);
    for (const m of [1, 2.76]) { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * m; o.connect(g); o.start(t); o.stop(t + 0.4); }
  }

  // ---------------------------------------------------------- Geschenke
  spawnGifts() {
    for (const g of this.gifts) if (g.g) G.scene.remove(g.g);
    const P = G.player; P.gifts = P.gifts || [];
    const got = new Set(P.gifts);
    this.gifts = GIFT_POS.map(([x, z], i) => ({ i, x, z, y: G.world.groundHeight(x, z), alive: !got.has(i), g: null, t: Math.random() * 6 }));
    if (!this.giftProto) {
      const grp = new THREE.Group();
      this.giftMats = GIFT_COLS.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));
      const rib = new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0x6a4a00, roughness: 0.3, metalness: 0.4 });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), this.giftMats[0]); grp.add(box);
      grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.52, 0.1), rib), new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 0.62), rib));
      for (const s of [-1, 1]) { const bow = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.035, 6, 12), rib); bow.position.set(s * 0.1, 0.3, 0); bow.rotation.y = Math.PI / 2; bow.rotation.x = s * 0.5; grp.add(bow); }
      this.giftProto = grp;
      this.giftGlow = new THREE.SpriteMaterial({ map: radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)', 64), color: 0xff7fe0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    }
  }
  updateGifts(dt) {
    const P = G.player, px = P.inCar ? P.vehicle.x : P.x, pz = P.inCar ? P.vehicle.z : P.z, py = P.inCar ? P.vehicle.y : P.y;
    for (const g of this.gifts) {
      if (!g.alive) continue;
      const d2 = dist2(g.x, g.z, px, pz), near = d2 < 170 * 170 && !G.interior;
      if (near && !g.g) {
        g.g = this.giftProto.clone();
        g.g.children[0].material = this.giftMats[g.i % this.giftMats.length];
        const glow = new THREE.Sprite(this.giftGlow); glow.scale.set(2, 2, 1); glow.position.y = 0.1; g.g.add(glow);
        g.g.position.set(g.x, g.y + 0.7, g.z);
        G.scene.add(g.g);
      } else if (!near && g.g) { G.scene.remove(g.g); g.g = null; }
      if (!g.g) continue;
      g.t += dt;
      g.g.rotation.y += dt * 1.6;
      g.g.position.y = g.y + 0.7 + Math.sin(g.t * 2.4) * 0.12;
      const reach = P.inCar ? 3 : 1.4;
      if (d2 < reach * reach && Math.abs(g.y - py) < 2.5 && P.state !== 'dead') this.collectGift(g);
    }
  }
  collectGift(g) {
    const P = G.player;
    g.alive = false; G.scene.remove(g.g); g.g = null;
    if (!P.gifts.includes(g.i)) P.gifts.push(g.i);
    const n = P.gifts.length, tot = GIFT_POS.length;
    P.addMoney(500);
    G.effects.sparks(g.x, g.y + 0.8, g.z, 14);
    G.hud.bigToast(`🎁 GESCHENK ${n}/${tot}`, n >= tot ? 'Alle gefunden! Bonus +$25.000' : '+$500');
    if (n >= tot) P.addMoney(25000);
    G.audio.pickup();
    G.save.write();
  }

  // ---------------------------------------------------------- Schneebälle
  throwBall(ox, oy, oz, vx, vy, vz) {
    if (!this.ballGeo) { this.ballGeo = new THREE.IcosahedronGeometry(0.11, 1); this.ballMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.9 }); }
    const mesh = new THREE.Mesh(this.ballGeo, this.ballMat); mesh.position.set(ox, oy, oz); G.scene.add(mesh);
    this.balls.push({ p: new THREE.Vector3(ox, oy, oz), v: new THREE.Vector3(vx, vy, vz), t: 0, mesh });
    if (this.balls.length > 24) this.popBall(0);
  }
  popBall(i) {
    const b = this.balls[i];
    G.scene.remove(b.mesh); this.balls.splice(i, 1);
    G.effects.dust(b.p.x, b.p.y, b.p.z, 6, [0.95, 0.97, 1]);
  }
  updateBalls(dt) {
    const W = G.world, _b = this._qb || (this._qb = []), _c = this._qc || (this._qc = []);
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.t += dt; b.v.y -= 14 * dt;
      b.p.addScaledVector(b.v, dt);
      b.mesh.position.copy(b.p);
      let hit = b.t > 4 || b.p.y <= W.groundHeight(b.p.x, b.p.z, b.p.y + 0.5) + 0.05;
      if (!hit) {
        _b.length = 0; _c.length = 0; W.query(b.p.x, b.p.z, 0.3, _b, _c);
        hit = _b.some((q) => b.p.x > q.x0 && b.p.x < q.x1 && b.p.z > q.z0 && b.p.z < q.z1 && b.p.y < q.y1 && b.p.y > q.y0);
      }
      if (!hit) for (const p of G.peds.list) {
        if (!p.alive) continue;
        const dx = p.x - b.p.x, dz = p.z - b.p.z, dy = b.p.y - p.y;
        if (dx * dx + dz * dz < 0.45 && dy > 0 && dy < 1.9) {
          const L = Math.hypot(b.v.x, b.v.z) || 1;
          G.peds.damage(p, 0, 'snow', b.v.x / L, b.v.z / L, 0); // nur erschrecken – kein Schaden, keine Fahndung
          G.stats.snowHits = (G.stats.snowHits || 0) + 1;
          hit = true; break;
        }
      }
      if (!hit) for (const v of G.vehicles) {
        if (!v.alive || v === (G.player.inCar && G.player.vehicle)) continue;
        if (dist2(v.x, v.z, b.p.x, b.p.z) < 4 && b.p.y > v.y && b.p.y < v.y + (v.height || 1.5)) { hit = true; break; }
      }
      if (hit) this.popBall(i);
    }
  }

  // ---------------------------------------------------------- pro Bild
  update(dt) {
    this.t += dt;
    const env = this.env, cam = G.camera;
    // Schneedecke wächst bei Schneefall, taut langsam wieder (nie ganz weg)
    if (env.snow > 0.3) SNOW.value = Math.min(1, SNOW.value + dt * env.snow / 90);
    else SNOW.value = Math.max(0.3, SNOW.value - dt / 600);
    // glatte Straßen (nur für den Spieler, Verkehr bleibt berechenbar)
    G.iceGrip = 1 - 0.1 * SNOW.value - 0.12 * env.snow;
    // Flocken
    const U = this.flakeU;
    U.uTime.value = this.t; U.uCam.value.copy(cam.position);
    U.uAmt.value = G.interior ? 0 : env.snow * 0.95;
    U.uScale.value = (G.renderer.domElement.height || 800) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    U.uCol.value.setScalar(lerp(1, 0.55, env.night));
    this.flakes.visible = U.uAmt.value > 0.01;
    // Lichter: tagsüber dezent, nachts hell (Bloom)
    const n = env.night;
    if (this.lampStarMat) this.lampStarMat.color.setScalar(lerp(0.75, 2.0, n));
    if (this.treeLights) {
      this.treeLights.material.color.setScalar(lerp(1.1, 2.6, n));
      this.twT = (this.twT || 0) - dt;
      if (this.twT <= 0) {
        this.twT = 0.22;
        const c = this._tc || (this._tc = new THREE.Color()), cnt = this.treeLights.count;
        for (let k = 0; k < 18; k++) {
          const i = Math.floor(Math.random() * cnt), on = Math.random() < 0.75;
          this.treeLights.setColorAt(i, on ? c.setRGB(1, 0.78, 0.45) : c.setRGB(0.25, 0.18, 0.1));
        }
        this.treeLights.instanceColor.needsUpdate = true;
      }
    }
    this.updateSanta(dt);
    if (this.treeStar) { this.treeStar.rotation.y += dt * 0.6; this.starMat.color.setRGB(lerp(1.3, 2.4, n), lerp(1.0, 1.9, n), lerp(0.35, 0.6, n)); }
    // umgefahrene Schneemänner bauen sich wieder auf (außer Sicht)
    for (let i = 0; i < this.snowmen.length; i++) {
      const s = this.snowmen[i];
      if (s.alive) continue;
      s.t += dt;
      if (s.t > 90 && dist2(s.x, s.z, cam.position.x, cam.position.z) > 120 * 120) { s.alive = true; s.c.alive = true; this.setSnowman(i); }
    }
    if (G.state === 'playing' && G.player) {
      if (this.gifts.length) this.updateGifts(dt);
      if (this.balls.length) this.updateBalls(dt);
      if (!this.welcomed && G.player.visible && !G.interior) {
        this.welcomed = true;
        const left = GIFT_POS.length - (G.player.gifts || []).length;
        setTimeout(() => G.hud.bigToast('❄️ WINTER IN PORT SOLERA', left > 0 ? `${left} Geschenke sind in der Stadt versteckt` : 'Frohe Feiertage!'), 1500);
      }
    }
  }
}
