// 3D 值噪声 + fbm（JS 侧，用于生成行星纹理与地形高度，需与碰撞计算保持一致）

function fract(x) { return x - Math.floor(x); }

function hash3(x, y, z) {
  let n = x * 127.1 + y * 311.7 + z * 74.7;
  return fract(Math.sin(n) * 43758.5453123);
}

export function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);

  const c000 = hash3(xi, yi, zi),     c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);

  const x00 = c000 + (c100 - c000) * u;
  const x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u;
  const x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}

export function fbm3(x, y, z, oct = 5, lac = 2.0, gain = 0.5) {
  let a = 0.5, s = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise3(x * f + i * 13.7, y * f + i * 7.3, z * f + i * 3.1);
    f *= lac;
    a *= gain;
  }
  return s;
}

// 山脊噪声（用于环形山/山脉质感）
export function ridged3(x, y, z, oct = 4) {
  let a = 0.5, s = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * (1 - Math.abs(vnoise3(x * f, y * f, z * f) * 2 - 1));
    f *= 2.1;
    a *= 0.5;
  }
  return s;
}

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
