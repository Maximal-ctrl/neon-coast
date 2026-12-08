// 4.36 Weihnachtsaufträge von Papá Noel (nur im Winter): vier Aufträge rund um die Plaza Vieja
import * as THREE from 'three';
import { G } from './state.js';
import { dist2 } from './utils.js';
import { TALK3, PHONE3 } from './missions3.js';

const c = (h) => new THREE.Color(h);
const LOOK_NOEL = () => ({ skin: c(0xf1c27d), shoes: c(0x111111), hat: c(0xd62839), bald: false, shirt: c(0xd62839), sleeve: c(0xd62839), pants: c(0xd62839), legs: c(0x1a1a1a), hair: c(0xf2f2f2), scale: 1.06 });

export const CONTACTS_XMAS = {
  noel: { name: 'Papá Noel', role: 'Weihnachtsmann · Plaza Vieja', poi: 'g_noel', col: '#ff4d4d', auto: true },
};
TALK3.Noel = '#ff4d4d';
TALK3.Dieb = '#ff3b5c';
PHONE3.push({ id: 'noel', need: 'noel', name: 'Papá Noel', role: 'Plaza Vieja', col: '#ff4d4d', lines: ['Ho, ho, ho! Hast du schon alle Geschenke in der Stadt gefunden?', 'Die Rentiere lieben den Schnee auf dem Monte Negro.'] });

export function registerXmasPois(W) {
  const pl = W.pois.plaza;
  if (pl) W.pois.g_noel = { x: pl.x + 7.6, z: pl.z + 0.5 };
}

const P = () => G.player;
const pos = () => { const p = P(); return p.inCar ? p.vehicle : p; };
function* meet(m) {
  const p = P(), g = m.giverPos('noel');
  const n = m.npc(g.x + Math.sin(p.yaw) * 1.8, g.z + Math.cos(p.yaw) * 1.8, LOOK_NOEL(), 0);
  n.yaw = Math.atan2(p.x - n.x, p.z - n.z);
  return n;
}
const trySpawn = (px, pz, minD, maxD, key, mode) => { for (let k = 0; k < 60; k++) { const v = G.traffic.spawnCar(px, pz, minD, maxD, key, mode); if (v) return v; } return null; };
const carDown = (v) => !v || !v.alive || v.onFire || v.sinking || !v.driver || !v.driver.isPed;

const MS = [];
const add = (d) => MS.push({ winter: true, contact: 'noel', sub: 'Papá Noel', label: '🎅', ...d });

// 1) Geschenke ausfahren
add({ id: 'x1', title: 'Geschenke-Express', req: [], reward: 3000, desc: 'Der Schlitten ist kaputt – fahr fünf Geschenke durch die Altstadt aus.',
  *run(m) {
    const n = yield* meet(m);
    yield* m.talk([['Noel', 'Ho, ho, ho! Du kommst wie gerufen.'], ['Noel', 'Mein Schlitten hat bei der Landung auf der Plaza eine Kufe verloren, und heute Abend warten fünf Familien auf ihre Geschenke.'], ['Leo', 'Und ich soll Rentier spielen?'], ['Noel', 'Du sollst Auto fahren! Fünf Adressen, vier Minuten. Und bitte nicht über die Schneemänner.']], n, n);
    yield* m.getInCar();
    const stops = [[-460, -109.9], [-370.1, 146], [-610.1, 146], [-460, 370.1], [-214, -50.1]];
    m.timerLeft = 240;
    m.failIf(() => !P().inCar && P().state !== 'cutscene', 'Du hast das Auto verlassen.');
    for (let i = 0; i < stops.length; i++) {
      const [x, z] = stops[i];
      yield* m.goTo(x, z, `Bring das <b>Geschenk ${i + 1}/5</b> zur markierten Adresse (anhalten).`, { r: 7, car: true, stop: true, color: 0xff4fd8 });
      G.audio.checkpoint(); G.effects.sparks(x, G.world.groundHeight(x, z) + 1, z, 12);
      G.hud.toast(`🎁 Geschenk zugestellt (${i + 1}/5)`);
      if (G.winterFx) G.winterFx.bell(1);
    }
    m.timerLeft = null; G.hud.timer(null);
    G.hud.bigToast('ALLE GESCHENKE ZUGESTELLT', 'Papá Noel ist begeistert');
  } });

// 2) Der Geschenkedieb
add({ id: 'x2', title: 'Der Geschenkedieb', req: ['x1'], reward: 4000, desc: 'Jemand hat den Geschenkesack geklaut – stopp den Fluchtwagen.',
  *run(m) {
    const n = yield* meet(m);
    yield* m.talk([['Noel', 'Eine Katastrophe! Während ich mit den Kindern Fotos gemacht habe, hat jemand meinen Geschenkesack geklaut!'], ['Noel', 'Er ist mit einem Auto Richtung Hafen gerast. Hol den Sack zurück – sonst gibt es dieses Jahr nur Kohle.']], n, n);
    yield* m.getInCar();
    const p = pos();
    const v = trySpawn(p.x, p.z, 90, 220, 'brutus', 'flee');
    if (!v) { m.fail('Der Dieb ist schon über alle Berge. Versuch es gleich noch einmal.'); return; }
    m.track(v);
    v.persistent = true; v.missionTarget = true; v.ai.keepFlee = true; v.ai.scared = 9999; v.ai.cruise = 22; v.health = v.maxHealth = 1100;
    const mk = m.marker(0, 0, 0xff3b5c, { follow: v, arrow: true, blipCol: '#ff3b5c' });
    m.objective('Stoppe den <b>Geschenkedieb</b>!');
    m.timerLeft = 200;
    m.failIf(() => !carDown(v) && dist2(v.x, v.z, pos().x, pos().z) > 650 * 650, 'Der Dieb ist entkommen.');
    yield* m.until(() => { if (v.alive && v.health < v.maxHealth * 0.4 && v.driver && v.driver.isPed) G.peds.ejectDriver(v); return carDown(v); });
    m.timerLeft = null; G.hud.timer(null);
    m.removeMarker(mk);
    const sx = v.x + 2, sz = v.z;
    const sack = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8).scale(1, 1.15, 0.9), new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.9 }));
    sack.position.set(sx, G.world.groundHeight(sx, sz) + 0.6, sz); G.scene.add(sack);
    m.track({ group: sack, remove() { G.scene.remove(sack); } });
    m.fails = [];
    yield* m.goTo(sx, sz, 'Steig aus und schnapp dir den <b>Geschenkesack</b>.', { r: 2, foot: true, color: 0xff4fd8 });
    G.scene.remove(sack); G.audio.pickup();
    yield* m.goTo(m.giverPos('noel').x, m.giverPos('noel').z, 'Bring den Sack zurück zu <b>Papá Noel</b> auf der Plaza Vieja.', { r: 3, foot: true, color: 0xff4d4d });
  } });

// 3) Schneeballschlacht
add({ id: 'x3', title: 'Schneeballschlacht', req: ['x1'], reward: 2500, desc: 'Bring Stimmung auf die Plaza: 8 Treffer in 90 Sekunden.',
  *run(m) {
    const n = yield* meet(m);
    yield* m.talk([['Noel', 'Die Leute in Port Solera sind viel zu ernst. Es ist Weihnachten!'], ['Noel', 'Hier, nimm ein paar Schneebälle. Acht Treffer in neunzig Sekunden – aber nur Spaß, niemand wird verletzt.']], n, n);
    const Pl = P();
    Pl.weapon = 'snowball'; G.hud.weapon();
    G.hud.hint(G.isTouch ? 'Tippe auf <b>FEUER</b>, um Schneebälle zu werfen.' : '<b>Linke Maustaste</b>: Schneeball werfen.', 6);
    const h0 = G.stats.snowHits || 0;
    m.timerLeft = 90;
    yield* m.until(() => { const k = (G.stats.snowHits || 0) - h0; m.objective(`Triff Passanten mit Schneebällen: <b>${Math.min(8, k)}</b> / 8`); return k >= 8; });
    m.timerLeft = null; G.hud.timer(null);
    G.hud.bigToast('VOLLTREFFER', 'Die Plaza lacht wieder');
  } });

// 4) Rentiere einfangen und Abflug des Schlittens
add({ id: 'x4', title: 'Rentiere in Not', req: ['x2', 'x3'], reward: 7500, desc: 'Drei Rentiere sind in die Hügel ausgebüxt – bring sie zurück.',
  *run(m) {
    const n = yield* meet(m);
    yield* m.talk([['Noel', 'Der Schlitten ist repariert, der Sack ist voll … aber drei meiner Rentiere sind beim Schneesturm in die Hügel gelaufen.'], ['Noel', 'Ohne sie kann ich nicht starten. Such sie – sie folgen dir, sobald du sie streichelst.']], n, n);
    const spots = [[256.9, -566], [-1133.9, -568], [711.1, -1378]];
    const deer = spots.map(([x, z]) => {
      const mesh = new THREE.Mesh(G.winterFx ? G.winterFx.reindeerGeo(false) : new THREE.BoxGeometry(1, 1.5, 2), new THREE.MeshStandardMaterial({ vertexColors: !!G.winterFx, roughness: 0.7, color: G.winterFx ? 0xffffff : 0x7a5232 }));
      mesh.position.set(x, G.world.groundHeight(x, z) - 0.6, z); mesh.rotation.y = Math.random() * 6;
      mesh.scale.setScalar(1.2);
      G.scene.add(mesh);
      return m.track({ group: mesh, remove() { G.scene.remove(mesh); }, x, z });
    });
    let found = 0;
    for (const d of deer) {
      const mk = m.marker(d.x, d.z, 0xff4fd8, { r: 4, h: 3, blipCol: '#ff4fd8' });
      m.objective(`Finde die ausgebüxten <b>Rentiere</b> in den Hügeln (${found}/3).`);
      yield* m.until(() => { d.group.rotation.y += G.dt * 0.3; return dist2(d.x, d.z, pos().x, pos().z) < 6 * 6; });
      m.removeMarker(mk);
      found++;
      G.effects.sparks(d.x, d.group.position.y + 1.5, d.z, 20);
      d.remove();
      if (G.winterFx) G.winterFx.bell(1);
      G.hud.toast(`🦌 Rentier gefunden (${found}/3) – es fliegt zurück zur Plaza.`);
    }
    const g = m.giverPos('noel');
    yield* m.goTo(g.x, g.z, 'Zurück zu <b>Papá Noel</b> auf der Plaza Vieja.', { r: 3, foot: true, color: 0xff4d4d });
    const n2 = m.npc(g.x + 1.6, g.z, LOOK_NOEL(), 0);
    yield* m.talk([['Noel', 'Alle Rentiere sind wieder da! Du hast Weihnachten gerettet.'], ['Noel', 'Schau nach oben – gleich geht es los. Frohe Weihnachten, Leo!']], n2, n2);
    // Abflug: Schlitten kreist tief über der Plaza
    const W = G.winterFx;
    if (W) {
      const pl = G.world.pois.plaza;
      W.santaOrbit(pl.x, pl.z, 45, 32, true);
      m.cineOn(new THREE.Vector3(pl.x + 30, 4, pl.z + 30), new THREE.Vector3(pl.x, 26, pl.z));
      let t = 0;
      while (t < 9) { t += G.dt; G.cam.setCine(new THREE.Vector3(pl.x + 30, 4, pl.z + 30), W.santa.position.clone(), 0); if (t > 1 && m.skip()) break; yield; }
      m.cineOff();
      W.santaOrbit(null);
    }
    G.hud.bigToast('🎄 FROHE WEIHNACHTEN', 'Papá Noel fliegt wieder über Port Solera');
  } });

export const MISSIONS_XMAS = MS;
