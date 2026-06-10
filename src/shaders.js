// 黑洞光线步进着色器
// 单位约定：史瓦西半径 rs = 1，光速 c = 1（几何单位制）
// 光子在弱场近似下的测地线：dv/dt = -1.5 * h² * p / r⁵ （h 为守恒角动量）
// 该积分器能自然产生：事件视界阴影、光子环、爱因斯坦环、吸积盘的上下多重像

export const blackholeVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const blackholeFrag = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform vec3  uCamPos;
uniform mat3  uCamBasis;   // 相机姿态（列向量为相机的 right / up / -forward 取反前）
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uTime;

#define RS        1.0
#define DISK_IN   2.6
#define DISK_OUT  13.0
#define STEPS     300

// ---------- 噪声 ----------
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
  float n = hash21(p);
  return vec2(n, hash21(p + n + 7.13));
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i),                 hash21(i + vec2(1, 0)), u.x),
             mix(hash21(i + vec2(0, 1)),    hash21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * noise2(p);
    p = p * 2.03 + 17.31;
    a *= 0.5;
  }
  return s;
}

// ---------- 类黑体颜色 ----------
// t≈0 暗红，t≈1 白热，t>1 偏蓝（多普勒蓝移侧）
vec3 blackbody(float t) {
  vec3 cold = vec3(1.00, 0.22, 0.04);
  vec3 mid  = vec3(1.00, 0.58, 0.22);
  vec3 hot  = vec3(1.00, 0.95, 0.88);
  vec3 blue = vec3(0.72, 0.82, 1.00);
  vec3 c = mix(cold, mid, smoothstep(0.0, 0.45, t));
  c = mix(c, hot,  smoothstep(0.45, 1.0, t));
  c = mix(c, blue, smoothstep(1.0, 1.55, t));
  return c;
}

// ---------- 星空背景（八面体映射 + 网格星点 + 银河气体） ----------
vec2 octEncode(vec3 n) {
  n /= (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 e = n.xz;
  if (n.y < 0.0) {
    e = (1.0 - abs(e.yx)) * vec2(e.x >= 0.0 ? 1.0 : -1.0, e.y >= 0.0 ? 1.0 : -1.0);
  }
  return e * 0.5 + 0.5;
}

vec3 starLayer(vec2 uv, float n, float seed, float sparsity) {
  vec2 g = uv * n;
  vec2 id = floor(g), f = fract(g);
  vec2 rn = hash22(id + seed);
  vec2 sp = 0.2 + 0.6 * rn;             // 星点落在格子内部，避免跨格采样
  float d = length(f - sp);
  float b = hash21(id * 1.73 + seed + 3.1);
  b = pow(b, sparsity);
  float i = b * exp(-d * d * 55.0);
  float tcol = hash21(id + seed + 9.7);
  vec3 tint = mix(vec3(1.0, 0.82, 0.62), vec3(0.68, 0.78, 1.0), tcol);
  return i * tint;
}

vec3 background(vec3 d) {
  vec3 col = vec3(0.0);

  // 银河带状气体（三平面混合噪声，避免极点接缝）
  vec3 gn = normalize(vec3(0.35, 1.0, 0.18));      // 银道面法线
  float band = exp(-pow(dot(d, gn) * 2.2, 2.0));
  float n1 = fbm(d.xy * 3.1) * 0.55 + fbm(d.yz * 2.7) * 0.45;
  float n2 = fbm(d.zx * 4.3 + 2.7);
  col += vec3(0.010, 0.012, 0.022) * n1 * 1.6;                       // 全天微弱底色
  col += (vec3(0.085, 0.075, 0.130) * n1 * n1
        + vec3(0.130, 0.080, 0.050) * n2 * n2) * band;               // 银河尘埃
  // 银河中的暗尘埃带
  col *= 1.0 - 0.5 * band * smoothstep(0.4, 0.7, fbm(d.xz * 6.0 + 5.0));

  // 星点：两层（稀疏亮星 + 密集暗星），银河带内密度更高
  vec2 e = octEncode(d);
  col += starLayer(e, 220.0, 1.0, 26.0) * 1.6;
  col += starLayer(e, 700.0, 2.0, 14.0) * (0.5 + 0.9 * band);
  col += starLayer(e, 700.0, 5.0, 19.0) * 0.7;

  return col;
}

// ---------- 吸积盘 ----------
// 在赤道面 y=0 的薄盘，开普勒差速旋转，含相对论多普勒束流与引力红移
vec3 diskShade(vec3 pc, vec3 rd, out float alpha) {
  float r = length(pc.xz);

  // 局部轨道速度（史瓦西圆轨道，rs=1, c=1）：v = sqrt(0.5/(r-1))
  float v = clamp(sqrt(0.5 / max(r - 1.0, 0.25)), 0.0, 0.9);
  vec3 vel = v * normalize(vec3(-pc.z, 0.0, pc.x));

  // 相对论多普勒因子（光子朝相机方向传播 = -rd）
  float dop = sqrt(1.0 - v * v) / (1.0 + dot(vel, rd));
  // 引力红移
  float grav = sqrt(max(1.0 - RS / r, 0.04));
  float shift = dop * grav;

  // 湍流纹理：把采样点按开普勒角速度反向旋转 → 自动形成差速剪切的螺旋条纹
  float ang = uTime * 0.55 * v / r;
  float ca = cos(ang), sa = sin(ang);
  vec2 q = mat2(ca, -sa, sa, ca) * pc.xz;
  float n = fbm(q * 1.15);
  n = fbm(q * 1.15 + (n - 0.5) * 1.8);                  // 域变形，纹理更有缠绕感
  float rings = 0.55 + 0.45 * sin(log(r) * 14.0 + (n - 0.5) * 6.0);

  float edgeIn  = smoothstep(DISK_IN, DISK_IN + 0.8, r);
  float edgeOut = 1.0 - smoothstep(DISK_OUT * 0.5, DISK_OUT, r);
  float dens = edgeIn * edgeOut * (0.25 + 0.75 * n) * (0.55 + 0.45 * rings);

  // 薄盘有效温度 T ∝ r^(-3/4)，再叠加红/蓝移
  float T = pow(DISK_IN / r, 0.75) * 0.95 * shift;

  // 亮度：密度 × 多普勒束流(δ³) × 内热外冷
  float bright = dens * pow(shift, 3.0) * (0.35 + 2.4 * pow(DISK_IN / r, 2.0));

  alpha = clamp(dens * 1.7, 0.0, 1.0) * 0.85;
  return blackbody(T) * bright * 2.4;
}

// ---------- 测地线步进 ----------
vec3 traceRay(vec3 ro, vec3 rd) {
  vec3 p = ro;
  vec3 v = rd;
  vec3 hvec = cross(ro, rd);
  float h2 = dot(hvec, hvec);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  bool captured = false;

  float escapeR = max(length(ro) * 1.6, 30.0);

  for (int i = 0; i < STEPS; i++) {
    float r = length(p);

    if (r < RS * 0.9) { captured = true; break; }
    if (r > escapeR && dot(p, v) > 0.0) break;

    // 自适应步长：靠近视界与吸积盘平面时加密
    float dt = clamp(0.16 * abs(r - RS) + 0.02, 0.02, 0.45);
    dt = min(dt, 0.1 + abs(p.y) * 0.6);

    vec3 prev = p;
    p += v * dt;
    float r2 = dot(p, p);
    v += -1.5 * h2 * p / (r2 * r2 * sqrt(r2)) * dt;

    // 穿越赤道面 → 命中吸积盘（多次穿越自动叠加出上下翻折的多重像）
    if (prev.y * p.y < 0.0) {
      float f = prev.y / (prev.y - p.y);
      vec3 pc = mix(prev, p, f);
      float rc = length(pc.xz);
      if (rc > DISK_IN && rc < DISK_OUT) {
        float a;
        vec3 dc = diskShade(pc, normalize(v), a);
        col += dc * trans;
        trans *= (1.0 - a);
        if (trans < 0.015) break;
      }
    }
  }

  if (!captured && length(p) >= RS) {
    col += trans * background(normalize(v));
  }
  return col;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 dirCam = normalize(vec3(ndc.x * uTanHalfFov * uAspect,
                               ndc.y * uTanHalfFov,
                               -1.0));
  vec3 rd = normalize(uCamBasis * dirCam);

  // 远离黑洞时透镜效应可忽略，直接渲染背景星空（节省大量算力）
  if (length(uCamPos) > 90.0) {
    gl_FragColor = vec4(background(rd), 1.0);
    return;
  }

  vec3 col = traceRay(uCamPos, rd);

  gl_FragColor = vec4(col, 1.0);
}
`;

// ============================================================
// 太阳：动态米粒组织 + 临边昏暗
// ============================================================
export const sunVert = /* glsl */ `
varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vObjDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const sunFrag = /* glsl */ `
precision highp float;
varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
uniform float uTime;
uniform vec3 uCamPos;

float hash31(vec3 p) {
  p = fract(p * vec3(123.34, 456.21, 789.92));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i),                  hash31(i + vec3(1,0,0)), u.x),
        mix(hash31(i + vec3(0,1,0)),    hash31(i + vec3(1,1,0)), u.x), u.y),
    mix(mix(hash31(i + vec3(0,0,1)),    hash31(i + vec3(1,0,1)), u.x),
        mix(hash31(i + vec3(0,1,1)),    hash31(i + vec3(1,1,1)), u.x), u.y), u.z);
}
float fbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise3(p); p = p * 2.07 + 11.3; a *= 0.5; }
  return s;
}

void main() {
  vec3 n = vObjDir;
  // 大尺度对流胞 + 细粒结构，缓慢翻滚
  float g1 = fbm3(n * 4.0 + uTime * 0.02);
  float g2 = fbm3(n * 14.0 - uTime * 0.04 + g1);
  float b = 0.55 + 0.55 * g1 + 0.35 * g2;

  vec3 col = mix(vec3(1.0, 0.35, 0.02), vec3(1.0, 0.85, 0.45), clamp(b - 0.35, 0.0, 1.0));
  col *= b * 1.5;

  // 临边昏暗
  vec3 V = normalize(uCamPos - vWorldPos);
  float mu = clamp(dot(normalize(vWorldNormal), V), 0.0, 1.0);
  col *= 0.35 + 0.65 * pow(mu, 0.6);

  gl_FragColor = vec4(col * 2.6, 1.0);
}
`;

// ============================================================
// 行星大气辉光（BackSide 外壳，行星本体遮挡内部只剩边缘环）
// ============================================================
export const atmoVert = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vOutward;
uniform vec3 uCenter;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vOutward = normalize(wp.xyz - uCenter);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const atmoFrag = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vOutward;
uniform vec3 uCamPos;
uniform vec3 uSunPos;
uniform vec3 uColor;
uniform float uPow;

void main() {
  vec3 V = normalize(uCamPos - vWorldPos);
  // 背面壳层上未被行星遮挡的部分即贴近轮廓的环带
  float t = clamp(1.0 + dot(V, vOutward) * 1.45, 0.0, 1.0);
  vec3 S = normalize(uSunPos - vWorldPos);
  float day = clamp(dot(vOutward, S) * 0.65 + 0.45, 0.06, 1.0);
  vec3 col = uColor * pow(t, uPow) * day;
  gl_FragColor = vec4(col, 1.0);
}
`;

// ============================================================
// 星系粒子（限制点尺寸上限，避免近距离穿行时变成大色块）
// ============================================================
export const galaxyVert = /* glsl */ `
attribute float aSize;
varying vec3 vColor;
void main() {
  vColor = color;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float size = aSize * (320.0 / max(1.0, -mv.z));
  gl_PointSize = clamp(size, 0.6, 5.5);
  gl_Position = projectionMatrix * mv;
}
`;

export const galaxyFrag = /* glsl */ `
precision mediump float;
varying vec3 vColor;
uniform float uFade;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.08, length(d));
  gl_FragColor = vec4(vColor, a * 0.85 * uFade);
}
`;
