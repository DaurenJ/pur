// Всадник на лошади: три кадра (прямо, влево, вправо = зеркало левого),
// галоп кодом (подскок, покачивание), наклон в поворотах, пыль из-под копыт.

export const RIDER = {
  height: 0.40,     // высота картинки на экране, доля высоты экрана
  overhang: 0.035,  // насколько низ картинки уходит за нижний край (запас на подскоки)
  gallopHz: 2.2,    // шагов галопа в секунду
  lift: 0.012,      // высота подскока, доля экрана
  sway: 0.012,      // покачивание, радианы
  lean: 0.065,      // наклон в повороте, радианы
  latSpeed: 7,      // скорость ухода в сторону, м/с
  steerResp: 4,     // как быстро лошадь входит в поворот
  camFollow: 4.5,   // как быстро камера догоняет всадника по горизонтали
  shiftDepth: 14,   // насколько сильно всадник смещается по экрану в повороте
};

export function createRider(images, info) {
  const st = { x: 0, vx: 0, turn: 0, phase: 0, input: 0 };
  const layer = document.createElement('canvas');
  const lctx = layer.getContext('2d');
  const dust = [];
  const puff = makePuff();

  function update(dt, input) {
    st.input = input;
    const target = input * RIDER.latSpeed;
    st.vx += (target - st.vx) * Math.min(1, dt * RIDER.steerResp);
    st.x += st.vx * dt;
    st.turn = st.vx / RIDER.latSpeed;
    st.phase += dt * RIDER.gallopHz * Math.PI * 2;
  }

  function draw(c, W, H, camX, focal, dpr) {
    const hs = H * RIDER.height;
    const ws = hs * info.w / info.h;
    const p = st.phase;
    const lift = H * RIDER.lift * (0.5 - 0.5 * Math.cos(p));
    const angle = RIDER.sway * Math.sin(p + 0.8) + st.turn * RIDER.lean;
    // точка опоры — низ по центру всадника
    const px = W / 2 + (st.x - camX) * focal / RIDER.shiftDepth;
    const py = H + H * RIDER.overhang - lift;

    // пыль — позади всадника
    spawnDust(px, py - H * RIDER.overhang, ws, H, dpr);
    drawDust(c, H);

    // смешиваем кадры на отдельном слое, чтобы при смене не просвечивал фон
    const lw = Math.ceil(ws), lh = Math.ceil(hs);
    if (layer.width !== lw || layer.height !== lh) { layer.width = lw; layer.height = lh; }
    const wTurn = Math.min(1, Math.max(0, (Math.abs(st.turn) - 0.12) / 0.3));
    const mirror = st.turn > 0;
    lctx.clearRect(0, 0, lw, lh);
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1 - wTurn;
    lctx.drawImage(images.straight, 0, 0, lw, lh);
    if (wTurn > 0) {
      lctx.globalCompositeOperation = 'lighter';
      lctx.globalAlpha = wTurn;
      lctx.save();
      if (mirror) { // зеркало вокруг центра всадника, чтобы фигура не прыгала
        const cx = info.cx * lw;
        lctx.translate(cx * 2, 0);
        lctx.scale(-1, 1);
      }
      lctx.drawImage(images.left, 0, 0, lw, lh);
      lctx.restore();
    }
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1;

    c.save();
    c.translate(px, py);
    c.rotate(angle);
    c.drawImage(layer, -info.cx * ws, -hs, ws, hs);
    c.restore();
  }

  // ---------- пыль ----------
  function makePuff() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const x = cv.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(214,194,150,0.55)');
    g.addColorStop(0.5, 'rgba(206,186,142,0.25)');
    g.addColorStop(1, 'rgba(200,180,140,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return cv;
  }

  let dustAcc = 0, lastT = performance.now();
  function spawnDust(px, groundY, ws, H, dpr) {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    dustAcc += dt * 38;
    while (dustAcc > 1) {
      dustAcc--;
      const side = Math.random() < 0.5 ? -1 : 1;
      dust.push({
        x: px + side * ws * (0.18 + Math.random() * 0.2),
        y: groundY + H * 0.01,
        vx: side * (0.03 + Math.random() * 0.09) * H - st.vx * 0.02 * H,
        vy: -(0.03 + Math.random() * 0.06) * H,
        r: H * (0.03 + Math.random() * 0.03),
        life: 0, max: 0.7 + Math.random() * 0.5,
      });
    }
    for (const d of dust) {
      d.life += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy *= 0.97;
      d.r += H * 0.06 * dt;
    }
    for (let i = dust.length - 1; i >= 0; i--) if (dust[i].life > dust[i].max) dust.splice(i, 1);
  }

  function drawDust(c) {
    for (const d of dust) {
      const t = d.life / d.max;
      c.globalAlpha = Math.sin(Math.PI * Math.min(1, t * 1.4)) * 0.8;
      c.drawImage(puff, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
    }
    c.globalAlpha = 1;
  }

  return { st, update, draw };
}
