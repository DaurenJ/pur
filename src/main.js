// Этап 1: сцена — небо, горы, степь, проносящиеся мимо растения.
import { createGround } from './ground.js';
import { createRider, RIDER } from './rider.js';

// ---------- настройки сцены ----------
const CFG = {
  horizon: 0.345,   // линия горизонта, доля высоты экрана
  focal: 0.78,      // фокусное расстояние, доля высоты экрана
  camH: 2.6,        // высота камеры над землёй, м (над всадником)
  speed: 15,        // скорость галопа, м/с (~54 км/ч)
  blur: 0.028,      // размытие земли: секунд «выдержки»
  fog: [0.70, 0.76, 0.66],
  plants: 300,      // сколько растений одновременно
  plantDepth: 95,   // до какой дальности, м
  plantSide: 24,    // разброс в стороны, м
  clouds: 20,       // облаков одновременно
  cloudAlt: 220,    // высота облаков, м
  cloudSpeed: 1.5,  // во сколько раз облака «плывут» быстрее нас (для заметного движения)
  cloudFar: 2300,   // откуда появляются (из-за гор), м
};

const root = document.getElementById('game');
const bg = document.getElementById('bg');
const glc = document.getElementById('ground');
const fg = document.getElementById('fg');
const rc = document.getElementById('rider');
const bctx = bg.getContext('2d');
const fctx = fg.getContext('2d');

// ---------- загрузка ----------
const loadImg = (src) => new Promise((ok, fail) => {
  const im = new Image();
  im.onload = () => ok(im);
  im.onerror = () => fail(new Error('Не загрузилось: ' + src));
  im.src = src;
});

const manifest = await fetch('assets/manifest.json').then((r) => r.json());
const [riderStraight, riderLeft, skyGrad, mountains, grassTex, ...rest] = await Promise.all([
  loadImg('assets/' + manifest.rider.straight),
  loadImg('assets/' + manifest.rider.left),
  loadImg('assets/sky-gradient.png'),
  loadImg('assets/mountains.webp'),
  loadImg('assets/grass.jpg'),
  ...manifest.plants.map((p) => loadImg('assets/' + p.file)),
  ...manifest.clouds.map((c) => loadImg('assets/' + c.file)),
]);
const plantImgs = rest.slice(0, manifest.plants.length);
const cloudImgs = rest.slice(manifest.plants.length);
// Для каждого растения заранее «запекаем» смазанную копию — её показываем,
// когда растение проносится совсем близко (как на фото с выдержкой).
function bakeMotionBlur(img) {
  const pad = Math.round(img.height * 0.12);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height + pad * 2;
  const x = c.getContext('2d');
  const n = 15;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) - 0.5;
    x.globalAlpha = 0.13;
    x.drawImage(img, 0, pad + t * pad * 2);
  }
  return { canvas: c, pad };
}
const plantKinds = manifest.plants.map((p, i) => ({ ...p, img: plantImgs[i], blur: bakeMotionBlur(plantImgs[i]) }));

// мягкая тень у основания растения
const shadow = (() => {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 16, 2, 64, 16, 64);
  g.addColorStop(0, 'rgba(20,35,5,0.55)');
  g.addColorStop(1, 'rgba(20,35,5,0)');
  x.fillStyle = g;
  x.setTransform(1, 0, 0, 0.25, 0, 12);
  x.fillRect(0, 0, 128, 128);
  return c;
})();

const ground = createGround(glc, grassTex);
const rider = createRider(rc, { straight: riderStraight, left: riderLeft }, manifest.rider);
document.getElementById('loading').remove();

// ---------- размеры: вертикальный экран 9:16 ----------
let W = 0, H = 0, dpr = 1;
function resize() {
  const vw = window.innerWidth, vh = window.innerHeight;
  // на телефоне — весь экран, на компьютере — столбец 9:16 по центру
  let cw = vw, ch = vh;
  if (vw / vh > 9 / 16) cw = Math.round(vh * 9 / 16);
  root.style.width = cw + 'px';
  root.style.height = ch + 'px';
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.round(cw * dpr);
  H = Math.round(ch * dpr);
  for (const c of [bg, glc, fg, rc]) { c.width = W; c.height = H; }
}
window.addEventListener('resize', resize);
resize();

// ---------- растения ----------
// выбор вида: травы больше всего, тюльпанов меньше всего
const WEIGHT = { grass: 46, sage: 13, shrub: 11, drybush: 10, flowers: 12, tulips: 8 };
const pool = [];
for (const k of plantKinds) for (let i = 0; i < WEIGHT[k.kind]; i++) pool.push(k);
const rnd = (a, b) => a + Math.random() * (b - a);

const plants = [];
function spawn(p, travel, camX, anywhere) {
  p.kind = pool[(Math.random() * pool.length) | 0];
  p.wz = travel + (anywhere ? rnd(3, CFG.plantDepth) : CFG.plantDepth + rnd(0, 6));
  // половина растений — ближе к линии бега, иначе вблизи их почти не видно
  const side = Math.random() < 0.55 ? 6 : CFG.plantSide;
  p.x = camX + rnd(-side, side);
  p.s = p.kind.kind === 'grass' ? rnd(0.55, 1.3) : rnd(0.6, 1.15);
  p.flip = Math.random() < 0.5;
  return p;
}
for (let i = 0; i < CFG.plants; i++) plants.push(spawn({}, 0, 0, true));

// ---------- облака ----------
// Облака — плоские картинки на высоте cloudAlt. Они надвигаются на камеру,
// поднимаются по экрану и растут, пока не уйдут за верхний край.
const clouds = [];
function spawnCloud(c, anywhere) {
  c.img = cloudImgs[(Math.random() * cloudImgs.length) | 0];
  c.z = anywhere ? rnd(450, CFG.cloudFar) : CFG.cloudFar + rnd(0, 300);
  c.x = rnd(-520, 520);
  c.wm = c.img.width * rnd(0.6, 0.95); // ширина облака в метрах
  c.flip = Math.random() < 0.5;
  return c;
}
for (let i = 0; i < CFG.clouds; i++) clouds.push(spawnCloud({}, true));

// ---------- управление (повороты пока выключены: RIDER.steering в rider.js) ----------
// Клавиатура: ← →  или A D. Телефон: держать палец на левой / правой половине экрана.
const keys = { l: false, r: false };
const touches = new Map();
addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'ф') keys.l = true;
  if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'в') keys.r = true;
});
addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'ф') keys.l = false;
  if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'в') keys.r = false;
});
const sideOf = (e) => {
  const r = root.getBoundingClientRect();
  return e.clientX - r.left < r.width / 2 ? -1 : 1;
};
root.addEventListener('pointerdown', (e) => { touches.set(e.pointerId, sideOf(e)); e.preventDefault(); });
root.addEventListener('pointermove', (e) => { if (touches.has(e.pointerId)) touches.set(e.pointerId, sideOf(e)); });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) root.addEventListener(ev, (e) => touches.delete(e.pointerId));
function steerInput() {
  let v = (keys.r ? 1 : 0) - (keys.l ? 1 : 0);
  for (const s of touches.values()) v += s;
  return Math.max(-1, Math.min(1, v));
}

// ---------- состояние ----------
const st = { travel: 0, time: 0, camX: 0 };
let paused = false, last = performance.now();
document.addEventListener('visibilitychange', () => { paused = document.hidden; last = performance.now(); });

// ---------- рисование ----------
function drawBackground(horizon) {
  const c = bctx;
  // чистое небо: градиент, нижний край у горизонта
  c.drawImage(skyGrad, 0, 0, W, horizon + H * 0.02);

  // солнце за левым верхним краем кадра — видно только мягкое свечение
  const sx = -W * 0.08, sy = -H * 0.04, sr = H * 0.32;
  const sun = c.createRadialGradient(sx, sy, 0, sx, sy, sr);
  sun.addColorStop(0, 'rgba(255,253,240,0.9)');
  sun.addColorStop(0.25, 'rgba(255,250,230,0.38)');
  sun.addColorStop(0.6, 'rgba(255,250,230,0.1)');
  sun.addColorStop(1, 'rgba(255,250,230,0)');
  c.fillStyle = sun;
  c.fillRect(0, 0, W, horizon);

  drawClouds(horizon, H * CFG.focal);

  // горы: подножие стоит на горизонте
  const mh = H * 0.115;
  const mw = mh * mountains.width / mountains.height;
  const mx = (W - mw) / 2 - st.camX * 1.2 * dpr;
  c.drawImage(mountains, mx, horizon - mh + H * 0.004, mw, mh);

  // воздушная дымка у подножия, переходящая в дымку над степью
  const [r, g, b] = CFG.fog.map((v) => Math.round(v * 255));
  const grd = c.createLinearGradient(0, horizon - mh * 0.75, 0, horizon + 2);
  grd.addColorStop(0, `rgba(${r},${g},${b},0)`);
  grd.addColorStop(0.65, `rgba(${r},${g},${b},0.35)`);
  grd.addColorStop(1, `rgba(${r},${g},${b},0.85)`);
  c.fillStyle = grd;
  c.fillRect(0, horizon - mh * 0.75, W, mh * 0.75 + 3);
}

function drawClouds(horizon, focal) {
  const c = bctx;
  clouds.sort((a, b) => b.z - a.z);
  for (const k of clouds) {
    const base = horizon - (CFG.cloudAlt - CFG.camH) * focal / k.z; // нижний край облака
    const wpx = k.wm * focal / k.z;
    const hpx = wpx * k.img.height / k.img.width;
    if (base + hpx * 0.1 < 0) { spawnCloud(k, false); continue; } // ушло за верх экрана
    const gx = W / 2 + (k.x - st.camX) * focal / k.z;
    if (gx + wpx / 2 < 0 || gx - wpx / 2 > W) continue;
    // плавно проявляется вдали и чуть тает в дымке у горизонта
    c.globalAlpha = Math.min(1, (CFG.cloudFar + 300 - k.z) / 500) * (0.55 + 0.45 * Math.min(1, 900 / k.z));
    c.save();
    c.translate(gx, base);
    if (k.flip) c.scale(-1, 1);
    c.drawImage(k.img, -wpx / 2, -hpx * 0.9, wpx, hpx);
    c.restore();
  }
  c.globalAlpha = 1;
}

function drawPlants(horizon, focal) {
  const c = fctx;
  c.clearRect(0, 0, W, H);
  const cx = W / 2;
  // дальние раньше, ближние поверх
  plants.sort((a, b) => b.wz - a.wz);
  for (const p of plants) {
    const dz = p.wz - st.travel;
    if (dz < 1.2) { spawn(p, st.travel, st.camX, false); continue; }
    const k = p.kind;
    const hpx = k.h * p.s * focal / dz;
    if (hpx < 1.5) continue;
    const wpx = hpx * k.img.width / k.img.height;
    const gx = cx + (p.x - st.camX) * focal / dz;
    const gy = horizon + CFG.camH * focal / dz + hpx * 0.05; // чуть утоплено в траву
    if (gx + wpx < 0 || gx - wpx > W || gy - hpx > H) continue;

    // появление вдали и дымка
    const appear = Math.min(1, (CFG.plantDepth + 6 - dz) / 18);
    const haze = Math.exp(-dz / 170);
    c.globalAlpha = Math.max(0, appear) * (0.25 + 0.75 * haze);

    c.save();
    c.translate(gx, gy);
    if (p.flip) c.scale(-1, 1);
    const a = c.globalAlpha;
    c.globalAlpha = a * 0.8;
    c.drawImage(shadow, -wpx * 0.6, -wpx * 0.12, wpx * 1.2, wpx * 0.24);
    // ближе 14 м растение плавно сменяется смазанной копией
    const blurK = Math.min(1, Math.max(0, (14 - dz) / 8));
    if (blurK < 1) {
      c.globalAlpha = a;
      c.drawImage(k.img, -wpx / 2, -hpx, wpx, hpx);
    }
    if (blurK > 0) {
      const b = k.blur, ph = b.pad * hpx / k.img.height;
      c.globalAlpha = a * blurK;
      c.drawImage(b.canvas, -wpx / 2, -hpx - ph, wpx, hpx + ph * 2);
    }
    c.restore();
  }
  c.globalAlpha = 1;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (paused) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  st.time += dt;
  st.travel += CFG.speed * dt;
  for (const k of clouds) k.z -= CFG.speed * CFG.cloudSpeed * dt;
  rider.update(dt, steerInput());
  // камера догоняет всадника с небольшой задержкой — в повороте он смещается по экрану
  st.camX += (rider.st.x - st.camX) * Math.min(1, dt * RIDER.camFollow);

  // камера чуть покачивается в такт галопу (слабее всадника)
  const bob = Math.sin(rider.st.phase - 0.6) * H * 0.002;
  const horizon = H * CFG.horizon + bob;
  const focal = H * CFG.focal;

  drawBackground(horizon);
  ground.render({
    horizon, focal, camH: CFG.camH, camX: st.camX, travel: st.travel,
    blur: CFG.speed * CFG.blur, fog: CFG.fog,
  });
  drawPlants(horizon, focal);
  rider.drawDust(fctx, dt, H);
  rider.render(W, H, st.camX, focal);
}
requestAnimationFrame(frame);

// для отладки и проверки в браузере
window.__scene = { CFG, st, rider, keys };
