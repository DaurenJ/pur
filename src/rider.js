// Всадник на лошади, вид сзади. Одна картинка «оживает» за счёт мягкой
// деформации по сетке (WebGL): лошадь кивает головой, грива треплется,
// всадник пружинит в седле с задержкой, полы шапана подлетают.
// Пыль из-под копыт рисуется на 2D-слое.
// Кадр поворота («влево», вправо = зеркало) уже подключён, но повороты
// пока выключены (RIDER.steering = false).

export const RIDER = {
  show: false,      // показывать всадника с лошадью (сейчас скрыт)
  steering: false,  // повороты (временно выключены)
  height: 0.40,     // высота картинки на экране, доля высоты экрана
  overhang: 0.035,  // насколько низ уходит за нижний край (запас на подскоки)
  gallopHz: 2.2,    // шагов галопа в секунду
  lift: 0.011,      // подскок лошади, доля экрана
  sway: 0.010,      // покачивание, радианы
  anim: 1.0,        // общая сила анимации частей (0 — выключить, 1.5 — сильнее)
  lean: 0.065,      // наклон в повороте, радианы
  latSpeed: 7,      // скорость ухода в сторону, м/с
  steerResp: 4,
  camFollow: 4.5,
  shiftDepth: 14,
};

// Координаты на картинке: u — слева направо 0..1, v — сверху вниз 0..1.
// Смещения тоже в долях картинки.
const VERT = `
attribute vec2 aUV;
uniform vec2  uRes, uAnchor, uSize;
uniform float uCx, uP, uAngle, uK;
varying vec2  vUV;
void main() {
  vec2 uv = aUV;
  float p = uP;
  vec2 d = vec2(0.0);

  // всадник пружинит в седле: поднимается позже лошади, сильнее к голове
  float wR = 1.0 - smoothstep(0.45, 0.84, uv.y);
  d.y += 0.013 * sin(p - 1.3) * wR;
  d.x += 0.004 * sin(p * 0.5) * wR * wR;

  // голова и шея лошади кивают (правый верх картинки)
  float wH = smoothstep(0.62, 0.70, uv.x) * (1.0 - smoothstep(0.18, 0.32, uv.y));
  d.y += 0.018 * sin(p + 2.4) * wH;
  d.x += 0.004 * sin(p + 2.4) * wH;

  // грива треплется на ветру — волна вправо
  float wM = smoothstep(0.74, 0.82, uv.x) * smoothstep(0.08, 0.16, uv.y) * (1.0 - smoothstep(0.32, 0.44, uv.y));
  d.x += 0.016 * (0.5 + 0.5 * sin(p * 2.0 - uv.y * 14.0)) * wM;
  d.y += 0.006 * sin(p * 2.0 + uv.y * 10.0) * wM;

  // полы шапана подлетают и расходятся в стороны при каждом толчке
  float wRo = smoothstep(0.55, 0.78, uv.y) * (1.0 - smoothstep(0.86, 0.93, uv.y))
            * smoothstep(0.12, 0.42, abs(uv.x - 0.5));
  float hem = sin(p - 2.0);
  d.y -= 0.016 * hem * wRo;
  d.x += 0.010 * sign(uv.x - 0.5) * (0.5 + 0.5 * hem) * wRo;
  d.y += 0.004 * sin(p * 2.0 + uv.x * 12.0) * wRo;

  d *= uK;
  vec2 l = vec2((uv.x + d.x - uCx) * uSize.x, (uv.y + d.y - 1.0) * uSize.y);
  float c = cos(uAngle), s = sin(uAngle);
  l = vec2(c * l.x - s * l.y, s * l.x + c * l.y);
  vec2 px = uAnchor + l;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
  vUV = uv;
}`;

const FRAG = `
precision mediump float;
uniform sampler2D uA, uB;
uniform float uTurn, uMirror, uMx;
varying vec2 vUV;
void main() {
  vec4 a = texture2D(uA, vUV);
  vec2 ub = uMirror > 0.5 ? vec2(2.0 * uMx - vUV.x, vUV.y) : vUV;
  vec4 b = (ub.x >= 0.0 && ub.x <= 1.0) ? texture2D(uB, ub) : vec4(0.0);
  gl_FragColor = mix(a, b, uTurn);
}`;

export function createRider(canvas, images, info) {
  const st = { x: 0, vx: 0, turn: 0, phase: 0 };
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error('WebGL недоступен');

  const sh = (t, src) => {
    const s = gl.createShader(t);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  // сетка 36×36 клеток
  const N = 36, verts = [], idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) verts.push(i / N, j / N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  const aUV = gl.getAttribLocation(prog, 'aUV');
  gl.enableVertexAttribArray(aUV);
  gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 0, 0);

  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const tex = (img, unit) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  };
  tex(images.straight, 0);
  tex(images.left, 1);

  const u = {};
  for (const n of ['uRes', 'uAnchor', 'uSize', 'uCx', 'uMx', 'uP', 'uAngle', 'uK', 'uA', 'uB', 'uTurn', 'uMirror']) {
    u[n] = gl.getUniformLocation(prog, n);
  }
  gl.uniform1i(u.uA, 0);
  gl.uniform1i(u.uB, 1);
  gl.uniform1f(u.uCx, info.cx);
  gl.uniform1f(u.uMx, info.cx);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  function update(dt, input) {
    if (!RIDER.steering) input = 0;
    st.vx += (input * RIDER.latSpeed - st.vx) * Math.min(1, dt * RIDER.steerResp);
    st.x += st.vx * dt;
    st.turn = st.vx / RIDER.latSpeed;
    if (!window.__freeze) st.phase += dt * RIDER.gallopHz * Math.PI * 2;
  }

  // где сейчас низ всадника на экране (для пыли)
  let anchor = { x: 0, y: 0, ws: 0 };

  function render(W, H, camX, focal) {
    if (!RIDER.show) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    const hs = H * RIDER.height;
    const ws = hs * info.w / info.h;
    const p = st.phase;
    const lift = H * RIDER.lift * (0.5 - 0.5 * Math.cos(p));
    const angle = RIDER.sway * Math.sin(p + 0.8) + st.turn * RIDER.lean;
    const ax = W / 2 + (st.x - camX) * focal / RIDER.shiftDepth;
    const ay = H + H * RIDER.overhang - lift;
    anchor = { x: ax, y: H, ws };

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform2f(u.uAnchor, ax, ay);
    gl.uniform2f(u.uSize, ws, hs);
    gl.uniform1f(u.uP, p);
    gl.uniform1f(u.uAngle, angle);
    gl.uniform1f(u.uK, RIDER.anim);
    gl.uniform1f(u.uTurn, Math.min(1, Math.max(0, (Math.abs(st.turn) - 0.12) / 0.3)));
    gl.uniform1f(u.uMirror, st.turn > 0 ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
  }

  // ---------- пыль (2D-слой под всадником) ----------
  const puff = (() => {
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
  })();
  const dust = [];
  let acc = 0;
  function drawDust(c, dt, H) {
    if (!RIDER.show) return;
    // клубы вылетают при каждом ударе копыт — гуще в момент толчка
    const beat = 0.5 + 0.5 * Math.sin(st.phase - 0.4);
    acc += dt * 50 * beat;
    while (acc > 1) {
      acc--;
      const side = Math.random() < 0.5 ? -1 : 1;
      dust.push({
        x: anchor.x + side * anchor.ws * (0.2 + Math.random() * 0.22),
        y: anchor.y + H * 0.012,
        vx: side * (0.03 + Math.random() * 0.09) * H,
        vy: -(0.035 + Math.random() * 0.07) * H,
        r: H * (0.025 + Math.random() * 0.03),
        life: 0, max: 0.7 + Math.random() * 0.5,
      });
    }
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      d.life += dt;
      if (d.life > d.max) { dust.splice(i, 1); continue; }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy *= 0.97;
      d.r += H * 0.06 * dt;
      c.globalAlpha = Math.sin(Math.PI * Math.min(1, (d.life / d.max) * 1.4)) * 0.8;
      c.drawImage(puff, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
    }
    c.globalAlpha = 1;
  }

  return { st, update, render, drawDust };
}
