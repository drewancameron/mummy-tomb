import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const params = new URLSearchParams(location.search);
const PREVIEW = params.has('preview');          // no camera: show the mummy on a stand-in tablet
const MODEL_HEIGHT = 1.51;                       // metres, as modelled
const RISE_SECONDS = 2.6;
const MENACE_SECONDS = 20, DANCE_SECONDS = 18.67;    // menace for a while, then walk like an Egyptian, then back

// ---- placement, in units of "tablet widths" (the tracked image is 1 wide, centred on the origin) ----
const DEFAULTS = { size: 1.3, turn: 0, x: 0, y: 0 };
const KEY = 'mummy-placement-v2';
const place = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
for (const k of Object.keys(DEFAULTS)) if (params.has(k)) place[k] = parseFloat(params.get(k));

const $ = id => document.getElementById(id);
const asset = n => (window.MUMMY_ASSETS && window.MUMMY_ASSETS[n]) || 'assets/' + n;   // the single-file build embeds these
const hint = t => { $('hint').textContent = t; $('hint').style.opacity = t ? 1 : 0; };
const fail = t => { $('msgtext').textContent = t; $('msg').style.display = 'flex'; $('start').style.display = 'none'; };

// ---- scene content: everything hangs off `stage`, which sits on the tablet ----
const stage = new THREE.Group();      // tablet space: x right, y up the tablet (away from viewer), z out of the tablet
const placer = new THREE.Group();     // stands the mummy up on the tablet, facing the viewer
const riser = new THREE.Group();      // moves the mummy up out of the tablet
stage.add(placer); placer.add(riser);
const floorPlane = new THREE.Plane(); // clips whatever is still below the tablet surface

const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.5, 40), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0 }));
shadow.position.z = 0.002; stage.add(shadow);

function shadowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,.55)'); grd.addColorStop(0.6, 'rgba(0,0,0,.22)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
}

function applyPlacement() {
  const s = place.size / MODEL_HEIGHT;
  placer.position.set(place.x, place.y, 0);
  placer.rotation.set(Math.PI / 2, 0, 0);              // model up (y) -> out of tablet (z); model front (z) -> tablet bottom (-y)
  placer.rotateY(THREE.MathUtils.degToRad(place.turn));
  placer.scale.setScalar(s);
  shadow.position.set(place.x, place.y, 0.002); shadow.scale.setScalar(place.size * 0.75);
}
applyPlacement();

// ---- model + animation ----
let mixer, actions = {}, current, state = 'hidden', riseT = 0, lostAt = 0, phaseT = 0;
const model = await new GLTFLoader().loadAsync(asset('mummy.glb')).catch(e => { fail('Could not load the mummy: ' + e.message); throw e; });
model.scene.traverse(o => {
  if (!o.isMesh) return;
  o.frustumCulled = false;                              // skinned bounds are unreliable once posed
  o.material.clippingPlanes = [floorPlane];
});
riser.add(model.scene);
mixer = new THREE.AnimationMixer(model.scene);
for (const clip of model.animations) actions[clip.name] = mixer.clipAction(clip);
for (const n of ['Menace', 'Relax']) { actions[n].setLoop(THREE.LoopOnce); actions[n].clampWhenFinished = true; }
mixer.addEventListener('finished', e => {
  if (e.action === actions.Menace) play('MenaceLoop', 0.15);
  if (e.action === actions.Relax) play('Idle', 0.3);
});
function play(name, fade = 0.3) {
  const next = actions[name]; if (!next || next === current) return;
  next.reset().play(); if (current) current.crossFadeTo(next, fade, false); current = next; phaseT = 0;
}
function summon() {            // rise out of the tablet, then menace
  state = 'rising'; riseT = 0; play('Idle', 0); hint('');
}
function toggle() {            // tap: calm down / menace again
  if (state !== 'up') return;
  if (current === actions.MenaceLoop || current === actions.Menace || current === actions.Egyptian) play('Relax', 0.4); else play('Menace', 0.3);
}
const ease = t => t * t * (3 - 2 * t);

// A small flat marker seen at a slant has two poses that look almost the same to the tracker: the real one, and one
// tipped the other way, which leaves the mummy lying towards the viewer. The tablet lies on the floor and is viewed from
// above, so its normal must point up the screen; when the tracker reports the other pose, mirror it back.
let anchorGroup = null;
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();
function fixPose() {
  if (!anchorGroup) return;
  const A = anchorGroup.matrix;                          // tablet pose in camera space (camera at the origin, y up the screen)
  A.decompose(_p, _q, _s); _m.makeRotationFromQuaternion(_q); _m.extractBasis(_x, _y, _n);
  if (_n.y >= 0 || _p.lengthSq() === 0) { stage.matrix.identity(); return; }
  _v.copy(_p).normalize();                               // line of sight to the tablet
  _x.addScaledVector(_v, -2 * _x.dot(_v)).normalize();   // keep how the tablet looks on screen, reverse its tilt in depth
  _y.addScaledVector(_v, -2 * _y.dot(_v)); _n.crossVectors(_x, _y).normalize(); _y.crossVectors(_n, _x);
  _m.makeBasis(_x, _y, _n); _q.setFromRotationMatrix(_m); _m.compose(_p, _q, _s);
  stage.matrix.multiplyMatrices(_inv.copy(A).invert(), _m);
}
function update(dt) {
  if (state === 'rising') {
    riseT = Math.min(1, riseT + dt / RISE_SECONDS);
    if (riseT >= 1) { state = 'up'; play('Menace', 0.4); }
  }
  phaseT += dt;
  if (state === 'up' && current === actions.MenaceLoop && phaseT > MENACE_SECONDS) play('Egyptian', 0.6);
  else if (state === 'up' && current === actions.Egyptian && phaseT > DANCE_SECONDS) play('Menace', 0.6);
  const up = state === 'hidden' ? 0 : state === 'up' ? 1 : ease(riseT);
  riser.position.y = -(1 - up) * MODEL_HEIGHT * 1.04;   // model units; fully below the tablet when hidden
  riser.visible = state !== 'hidden';
  shadow.material.opacity = up;
  mixer.update(dt);
  fixPose();
  stage.updateWorldMatrix(true, false);
  const n = new THREE.Vector3(0, 0, 1).transformDirection(stage.matrixWorld);
  floorPlane.setFromNormalAndCoplanarPoint(n, new THREE.Vector3().setFromMatrixPosition(stage.matrixWorld));
}
function lights(scene) {
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const d = new THREE.DirectionalLight(0xfff2dd, 0.35); d.position.set(0.3, -1, 1.5); scene.add(d);
}

// ---- settings panel ----
const sliders = { size: 's-size', turn: 's-turn', x: 's-x', y: 's-y' };
function syncPanel() { for (const [k, id] of Object.entries(sliders)) { $(id).value = place[k]; $(id).nextElementSibling.textContent = (+place[k]).toFixed(k === 'turn' ? 0 : 2); } }
for (const [k, id] of Object.entries(sliders)) $(id).addEventListener('input', e => {
  place[k] = parseFloat(e.target.value); localStorage.setItem(KEY, JSON.stringify(place)); applyPlacement(); syncPanel();
});
$('reset').onclick = () => { Object.assign(place, DEFAULTS); localStorage.removeItem(KEY); applyPlacement(); syncPanel(); };
$('gear').onclick = () => { $('panel').style.display = $('panel').style.display === 'block' ? 'none' : 'block'; };
syncPanel();

// ---- run ----
const clock = new THREE.Clock();
if (PREVIEW) startPreview(); else { $('go').onclick = startAR; if (params.has('autostart')) startAR(); }

async function startAR() {
  $('go').disabled = true; $('go').textContent = 'Opening…';
  let mindar;
  try {
    const { MindARThree } = await import('./vendor/mindar/mindar-image-three.prod.js');
    mindar = new MindARThree({ container: $('ar'), imageTargetSrc: asset('targets.mind'), uiLoading: 'no', uiScanning: 'no', uiError: 'no',
      filterMinCF: 0.0008, filterBeta: 120, warmupTolerance: 3, missTolerance: 12 });
    const { renderer, scene, camera } = mindar;
    renderer.localClippingEnabled = true; lights(scene);
    const anchor = mindar.addAnchor(0); anchor.group.add(stage); anchorGroup = anchor.group; stage.matrixAutoUpdate = false;
    anchor.onTargetFound = () => {
      if (state === 'hidden' || performance.now() - lostAt > 4000) summon();
      hint('');
    };
    anchor.onTargetLost = () => { lostAt = performance.now(); hint('Point the camera at the hieroglyph tablet'); };
    await mindar.start();
    window.__mummy = { mindar, getState: () => state };      // for tools/selftest
    if (params.has('report')) setTimeout(() => fetch(params.get('report') + '?info=' + state, { method: 'POST', mode: 'no-cors', body: '' }), 9000);
    $('start').style.display = 'none'; $('gear').style.display = 'block';
    hint('Point the camera at the hieroglyph tablet');
    $('ar').addEventListener('click', toggle);
    renderer.setAnimationLoop(() => { update(Math.min(clock.getDelta(), 0.1)); renderer.render(scene, camera); });
  } catch (e) {
    console.error(e);
    fail(location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1'
      ? 'The camera only works on a secure (https) page.'
      : 'Could not start the camera. Check that this page is allowed to use it, then reload. (' + (e && e.message || e) + ')');
  }
}

function startPreview() {
  $('start').style.display = 'none'; $('gear').style.display = 'block';
  const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.localClippingEnabled = true; renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); $('ar').appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x2a241a); lights(scene);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
  const table = new THREE.Group(); table.rotation.x = -Math.PI / 2; scene.add(table); table.add(stage);   // lay the tablet flat
  const tex = new THREE.TextureLoader().load(asset('target.jpg')); tex.encoding = THREE.sRGBEncoding;
  const tablet = new THREE.Mesh(new THREE.PlaneGeometry(1, 701 / 960), new THREE.MeshBasicMaterial({ map: tex })); tablet.position.z = -0.001; stage.add(tablet);
  const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();
  $('ar').addEventListener('click', toggle);
  const t0 = parseFloat(params.get('t') || '0');        // ?t=seconds jumps ahead (for checking)
  summon(); if (t0) { for (let i = 0; i < t0 * 30; i++) update(1 / 30); }
  let a = parseFloat(params.get('a') || '0.5');
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1); if (!params.has('a')) a += dt * 0.15;
    camera.position.set(Math.sin(a) * 2.6, 1.5, Math.cos(a) * 2.6); camera.lookAt(0, 0.5, 0);
    update(dt); renderer.render(scene, camera);
  });
}
