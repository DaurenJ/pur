// Степь в перспективе: один полноэкранный шейдер на WebGL.
// Для каждого пикселя ниже горизонта считается точка на земле (x, z)
// и берётся цвет из текстуры травы. Вблизи — размытие от скорости,
// вдали — дымка.

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2  uRes;      // размер холста, px
uniform float uHor;      // горизонт, px от верха
uniform float uF;        // фокусное расстояние, px
uniform float uCamH;     // высота камеры, м
uniform float uCamX;     // смещение камеры вбок, м
uniform float uTravel;   // пройденный путь, м (по модулю периода)
uniform float uBlur;     // длина размытия, м
uniform vec3  uFog;      // цвет дымки
uniform sampler2D uTex;

// текстура кладётся дважды с разным размером плитки (7 и 11 м) и смешивается
// по пятнам шума — так не видно повторяющегося узора
const vec2 TILE  = vec2(7.0, 3.5);
const vec2 TILE2 = vec2(11.0, 5.5);

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// шум, повторяющийся по z с периодом per клеток — чтобы путь можно было
// «сворачивать» без скачка картинки
float hp(vec2 i, float per) { return hash(vec2(i.x, mod(i.y, per))); }
float noise(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hp(i, per), hp(i + vec2(1, 0), per), f.x),
             mix(hp(i + vec2(0, 1), per), hp(i + vec2(1, 1), per), f.x), f.y);
}
vec3 grass(vec2 w, float k) {
  vec3 a = texture2D(uTex, vec2(w.x / TILE.x, -w.y / TILE.y)).rgb;
  vec3 b = texture2D(uTex, vec2((w.x + 3.1) / TILE2.x, -w.y / TILE2.y)).rgb;
  return mix(a, b, k);
}

void main() {
  float y  = uRes.y - gl_FragCoord.y;
  float dy = y - uHor;
  if (dy <= 0.0) { gl_FragColor = vec4(0.0); return; }

  float z  = uCamH * uF / dy;
  float x  = (gl_FragCoord.x - uRes.x * 0.5) * z / uF + uCamX;
  float wz = z + uTravel;

  // размытие вдоль движения: сильное у ног, исчезает вдали
  vec2 wp = vec2(x, wz);
  float k = smoothstep(0.3, 0.7, noise(wp / 14.0 + vec2(2.7, 0.0), 33.0));
  float bl = uBlur * clamp(7.0 / z, 0.0, 1.0);
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float o = (float(i) / 3.0 - 0.5) * bl;
    c += grass(vec2(x, wz + o), k);
  }
  c *= 0.25;

  // крупные пятна: где трава светлее/желтее, где гуще и темнее
  float n1 = noise(wp / 22.0, 21.0);
  float n2 = noise(wp / 6.0 + vec2(7.3, 0.0), 77.0);
  c *= 0.86 + n1 * 0.22 + n2 * 0.08;
  c = mix(c, c * vec3(1.18, 1.08, 0.62), smoothstep(0.55, 0.9, n1) * 0.55);

  // цвет как в степи: чуть меньше «кислотности», теплее
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 0.86) * vec3(1.04, 1.0, 0.88);

  // дымка к горизонту
  float fog = 1.0 - exp(-z / 170.0);
  fog = max(fog, (1.0 - smoothstep(0.0, 6.0, dy)) * 0.9);
  c = mix(c, uFog, fog * 0.9);

  gl_FragColor = vec4(c, 1.0);
}
`;

// период «сворачивания» пути: кратен 7 и 11 м (текстура), 22, 14 и 6 м (пятна)
export const TRAVEL_PERIOD = 462;

export function createGround(canvas, image) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) throw new Error('WebGL недоступен');

  const sh = (type, src) => {
    const s = gl.createShader(type);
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

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) {
    const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, max));
  }

  const u = {};
  for (const n of ['uRes', 'uHor', 'uF', 'uCamH', 'uCamX', 'uTravel', 'uBlur', 'uFog', 'uTex']) {
    u[n] = gl.getUniformLocation(prog, n);
  }
  gl.uniform1i(u.uTex, 0);

  return {
    render(p) {
      const w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uHor, p.horizon);
      gl.uniform1f(u.uF, p.focal);
      gl.uniform1f(u.uCamH, p.camH);
      gl.uniform1f(u.uCamX, p.camX);
      gl.uniform1f(u.uTravel, p.travel % TRAVEL_PERIOD);
      gl.uniform1f(u.uBlur, p.blur);
      gl.uniform3f(u.uFog, p.fog[0], p.fog[1], p.fog[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
