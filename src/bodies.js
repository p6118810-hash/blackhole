// 太阳系：八大行星 + 月球 + 太阳
// 公转/自转周期、轴倾角、轨道倾角均按真实数据等比缩放
// 距离与半径做了对数式压缩（否则真实比例下行星间什么都看不见）

import * as THREE from 'three';
import { fbm3, ridged3, clamp01, mix, smoothstep } from './noise.js';
import { sunVert, sunFrag, atmoVert, atmoFrag } from './shaders.js';

// 太阳系在银河系中的位置（黑洞 = 银心 = 原点）
export const SS_CENTER = new THREE.Vector3(26000, 800, -15000);

// 时间缩放：地球年 = 240 秒，地球日 = 40 秒（行星之间的比例保持真实）
export const EARTH_YEAR_S = 240;
export const EARTH_DAY_S = 40;

const D2R = Math.PI / 180;

// ---------------- 行星外观着色函数（dir 为单位方向，返回 [r,g,b] 0..1） ----------------
const lat = (d) => Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));

const shaders = {
  mercury(d) {
    const n = fbm3(d.x * 5, d.y * 5, d.z * 5, 5);
    const cr = ridged3(d.x * 9, d.y * 9, d.z * 9, 4);
    const v = mix(0.30, 0.58, n) * (0.72 + 0.4 * cr);
    return [v, v * 0.96, v * 0.88];
  },
  venus(d) {
    const w = fbm3(d.x * 5, d.y * 5, d.z * 5, 4) * 1.4;
    const n = fbm3(d.x * 2.5 + w, d.y * 6.0, d.z * 2.5 + w, 5);
    return [mix(0.69, 0.93, n), mix(0.54, 0.85, n), mix(0.29, 0.62, n)];
  },
  earth(d) {
    const la = lat(d);
    const n = fbm3(d.x * 2.3, d.y * 2.3, d.z * 2.3, 6);
    const det = fbm3(d.x * 8, d.y * 8, d.z * 8, 4);
    if (Math.abs(la) > 1.22 + (n - 0.5) * 0.12) return [0.92, 0.95, 0.98];       // 极地冰盖
    if (n > 0.52) {                                                               // 陆地
      const dry = smoothstep(0.35, 0.75, fbm3(d.x * 3 + 7, d.y * 3, d.z * 3, 4))
                * (0.4 + 0.6 * Math.abs(Math.sin(la * 2.4)));
      let r = mix(0.18, 0.62, dry), g = mix(0.38, 0.52, dry), b = mix(0.12, 0.30, dry);
      if (det > 0.62) { const k = smoothstep(0.62, 0.78, det); r = mix(r, 0.45, k); g = mix(g, 0.42, k); b = mix(b, 0.38, k); }
      if (Math.abs(la) > 1.0 && n > 0.56) { r = mix(r, 0.9, 0.5); g = mix(g, 0.92, 0.5); b = mix(b, 0.95, 0.5); }
      return [r, g, b];
    }
    const t = smoothstep(0.28, 0.52, n);                                          // 海洋
    return [mix(0.015, 0.06, t), mix(0.10, 0.28, t), mix(0.28, 0.55, t)];
  },
  mars(d) {
    const la = lat(d);
    const n = fbm3(d.x * 3.2, d.y * 3.2, d.z * 3.2, 5);
    const cr = ridged3(d.x * 7, d.y * 7, d.z * 7, 4);
    if (Math.abs(la) > 1.32 + (n - 0.5) * 0.06) return [0.93, 0.91, 0.88];
    const v = 0.75 + 0.45 * n;
    return [0.62 * v * (0.8 + 0.3 * cr), 0.30 * v, 0.16 * v];
  },
  jupiter(d) {
    const la = lat(d);
    const w = fbm3(d.x * 4, d.y * 4, d.z * 4, 4);
    const band = Math.sin(la * 10 + (w - 0.5) * 3.2) * 0.5 + 0.5;
    let r = mix(0.58, 0.85, band), g = mix(0.45, 0.74, band), b = mix(0.33, 0.58, band);
    // 大红斑
    const lon = Math.atan2(d.z, d.x);
    const d2 = Math.pow((la + 0.38) * 2.6, 2) + Math.pow((lon - 1.0) * Math.cos(la) * 1.4, 2);
    const spot = Math.exp(-d2 * 3.2);
    r = mix(r, 0.78, spot); g = mix(g, 0.32, spot); b = mix(b, 0.20, spot);
    return [r, g, b];
  },
  saturn(d) {
    const la = lat(d);
    const w = fbm3(d.x * 3, d.y * 3, d.z * 3, 4);
    const band = Math.sin(la * 8 + (w - 0.5) * 2.0) * 0.5 + 0.5;
    return [mix(0.72, 0.89, band), mix(0.62, 0.80, band), mix(0.44, 0.62, band)];
  },
  uranus(d) {
    const band = Math.sin(lat(d) * 6) * 0.5 + 0.5;
    const n = fbm3(d.x * 3, d.y * 3, d.z * 3, 3);
    const v = 0.92 + 0.08 * band + 0.05 * (n - 0.5);
    return [0.55 * v, 0.80 * v, 0.83 * v];
  },
  neptune(d) {
    const la = lat(d);
    const w = fbm3(d.x * 4, d.y * 4, d.z * 4, 4);
    const band = Math.sin(la * 7 + (w - 0.5) * 2.4) * 0.5 + 0.5;
    let r = mix(0.13, 0.27, band), g = mix(0.25, 0.42, band), b = mix(0.62, 0.83, band);
    const streak = smoothstep(0.62, 0.75, fbm3(d.x * 6, d.y * 14, d.z * 6, 4));
    r = mix(r, 0.85, streak * 0.6); g = mix(g, 0.88, streak * 0.6); b = mix(b, 0.95, streak * 0.6);
    return [r, g, b];
  },
  moon(d) {
    const n = fbm3(d.x * 3, d.y * 3, d.z * 3, 5);
    const maria = smoothstep(0.56, 0.64, fbm3(d.x * 1.7 + 3, d.y * 1.7, d.z * 1.7, 4));
    const cr = ridged3(d.x * 10, d.y * 10, d.z * 10, 4);
    const v = mix(0.5, 0.22, maria) * (0.7 + 0.35 * n) * (0.75 + 0.35 * cr);
    return [v, v, v * 0.98];
  },
};

// ---------------- 天体配置 ----------------
// orbitR/R 为压缩后的可视化数值；period 单位地球年；spin 单位地球日（负 = 逆向自转）
export const PLANETS = [
  { key: 'mercury', cn: '水星',   R: 15.3, orbitR: 511,  period: 0.241,  spin: 58.65,  tilt: 0.03,  inc: 7.0,  gRel: 0.38, terra: true  },
  { key: 'venus',   cn: '金星',   R: 25.3, orbitR: 739,  period: 0.615,  spin: -243.0, tilt: 177.4, inc: 3.4,  gRel: 0.90, terra: true,
    atmo: { color: 0xe8c87a, scale: 1.07, pow: 2.8 } },
  { key: 'earth',   cn: '地球',   R: 26.0, orbitR: 900,  period: 1.0,    spin: 1.0,    tilt: 23.4,  inc: 0.0,  gRel: 1.0,  terra: true,
    atmo: { color: 0x6ab7ff, scale: 1.06, pow: 3.4 }, clouds: true },
  { key: 'mars',    cn: '火星',   R: 18.4, orbitR: 1158, period: 1.881,  spin: 1.026,  tilt: 25.2,  inc: 1.85, gRel: 0.38, terra: true,
    atmo: { color: 0xd88a5a, scale: 1.045, pow: 4.5 } },
  { key: 'jupiter', cn: '木星',   R: 98,   orbitR: 2421, period: 11.86,  spin: 0.414,  tilt: 3.1,   inc: 1.3,  gRel: 2.53,
    atmo: { color: 0xc8b090, scale: 1.035, pow: 4.0 } },
  { key: 'saturn',  cn: '土星',   R: 89,   orbitR: 3490, period: 29.46,  spin: 0.444,  tilt: 26.7,  inc: 2.5,  gRel: 1.06, rings: true,
    atmo: { color: 0xd8c8a0, scale: 1.035, pow: 4.0 } },
  { key: 'uranus',  cn: '天王星', R: 56,   orbitR: 5300, period: 84.01,  spin: -0.718, tilt: 97.8,  inc: 0.77, gRel: 0.89,
    atmo: { color: 0xa0d8dc, scale: 1.04, pow: 4.0 } },
  { key: 'neptune', cn: '海王星', R: 55,   orbitR: 6948, period: 164.8,  spin: 0.671,  tilt: 28.3,  inc: 1.77, gRel: 1.14,
    atmo: { color: 0x5a82e0, scale: 1.04, pow: 4.0 } },
];

const MOON = { key: 'moon', cn: '月球', R: 8.5, orbitR: 75, period: 0.0748, spin: 0.0748 * 365.25, tilt: 6.7, inc: 5.1, gRel: 0.165, terra: true };
export const SUN = { key: 'sun', cn: '太阳', R: 140, gRel: 2.4 };

// ---------------- 纹理生成 ----------------
const yieldFrame = () => new Promise(r => setTimeout(r, 0));

async function genTexture(shadeFn, w = 512, h = 256) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = new THREE.Vector3();
  for (let y = 0; y < h; y++) {
    const la = ((y + 0.5) / h - 0.5) * Math.PI;
    const cl = Math.cos(la);
    for (let x = 0; x < w; x++) {
      const lo = ((x + 0.5) / w) * Math.PI * 2;
      d.set(cl * Math.cos(lo), -Math.sin(la), cl * Math.sin(lo));
      const c = shadeFn(d);
      const k = (y * w + x) * 4;
      img.data[k] = c[0] * 255; img.data[k + 1] = c[1] * 255; img.data[k + 2] = c[2] * 255; img.data[k + 3] = 255;
    }
    if (y % 48 === 0) await yieldFrame();
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

async function genCloudTexture(w = 512, h = 256) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = new THREE.Vector3();
  for (let y = 0; y < h; y++) {
    const la = ((y + 0.5) / h - 0.5) * Math.PI;
    const cl = Math.cos(la);
    for (let x = 0; x < w; x++) {
      const lo = ((x + 0.5) / w) * Math.PI * 2;
      d.set(cl * Math.cos(lo), -Math.sin(la), cl * Math.sin(lo));
      const n = fbm3(d.x * 3.2, d.y * 3.2, d.z * 3.2, 5) + 0.25 * fbm3(d.x * 9, d.y * 9, d.z * 9, 3);
      const a = smoothstep(0.62, 0.85, n) * 255;
      const k = (y * w + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = a;
    }
    if (y % 48 === 0) await yieldFrame();
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv);
}

// 地表细节凹凸（小尺度平铺）
function genDetailBump(w = 256) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = w;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const v = fbm3(x / w * 8, y / w * 8, 3.7, 4) * 255; // 用 z 固定切片，近似可平铺
    const k = (y * w + x) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = v; img.data[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(16, 8);
  return t;
}

function genRingTexture() {
  const w = 1024, h = 8;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const t = x / w;
    const n = fbm3(t * 40, 3.3, 7.7, 4);
    let a = (0.35 + 0.65 * n) * 255;
    // 卡西尼缝等空隙
    if (t > 0.30 && t < 0.36) a *= 0.08;
    if (t > 0.62 && t < 0.645) a *= 0.25;
    a *= smoothstep(0, 0.05, t) * (1 - smoothstep(0.93, 1, t));
    const v = 0.78 + 0.2 * n;
    for (let y = 0; y < h; y++) {
      const k = (y * w + x) * 4;
      img.data[k] = 225 * v; img.data[k + 1] = 205 * v; img.data[k + 2] = 168 * v; img.data[k + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------- 地形高度（渲染与碰撞共用同一函数） ----------------
function makeTerrain(cfg) {
  if (!cfg.terra) return () => 0;
  const amp = cfg.R * 0.013;
  const freq = 3.0;
  return (d) => amp * (fbm3(d.x * freq, d.y * freq, d.z * freq, 5) - 0.5) * 2
              + amp * 0.7 * (ridged3(d.x * freq * 2.4, d.y * freq * 2.4, d.z * freq * 2.4, 4) - 0.55);
}

function displaceGeometry(geo, terrain) {
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const r = v.length();
    v.normalize();
    const h = terrain(v);
    v.multiplyScalar(r + h);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
}

// ---------------- 构建 ----------------
export async function buildSolarSystem(scene, sunUniformsOut, onProgress) {
  const bodies = [];
  const detailBump = genDetailBump();

  // 太阳
  const sunUniforms = { uTime: { value: 0 }, uCamPos: { value: new THREE.Vector3() } };
  Object.assign(sunUniformsOut, sunUniforms);
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(SUN.R, 96, 64),
    new THREE.ShaderMaterial({ vertexShader: sunVert, fragmentShader: sunFrag, uniforms: sunUniforms })
  );
  sunMesh.position.copy(SS_CENTER);
  scene.add(sunMesh);

  // 太阳光晕（径向渐变 sprite）
  const glowCv = document.createElement('canvas');
  glowCv.width = glowCv.height = 256;
  const gctx = glowCv.getContext('2d');
  const grad = gctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,200,120,0.85)');
  grad.addColorStop(0.25, 'rgba(255,150,60,0.30)');
  grad.addColorStop(0.6, 'rgba(255,110,40,0.08)');
  grad.addColorStop(1, 'rgba(255,100,30,0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 256, 256);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(glowCv), blending: THREE.AdditiveBlending,
    depthWrite: false, transparent: true,
  }));
  glow.scale.setScalar(SUN.R * 7);
  glow.position.copy(SS_CENTER);
  scene.add(glow);

  // 阳光（不衰减，覆盖整个太阳系）+ 微弱环境光
  const sunLight = new THREE.PointLight(0xfff2dd, 2.6, 0, 0);
  sunLight.position.copy(SS_CENTER);
  scene.add(sunLight);

  const sunBody = {
    cfg: SUN, key: 'sun', cn: SUN.cn, R: SUN.R, mesh: sunMesh,
    terrain: () => 0, gWalk: 24 * SUN.gRel, landable: true,
    vel: new THREE.Vector3(), prevPos: sunMesh.position.clone(),
  };
  bodies.push(sunBody);

  // 行星 + 月球
  const all = [...PLANETS, MOON];
  for (let idx = 0; idx < all.length; idx++) {
    const cfg = all[idx];
    onProgress?.(`正在生成 ${cfg.cn} ...`, idx / all.length);

    const map = await genTexture(shaders[cfg.key]);
    const terrain = makeTerrain(cfg);
    const geo = new THREE.SphereGeometry(cfg.R, 128, 88);
    if (cfg.terra) displaceGeometry(geo, terrain);

    const mat = new THREE.MeshStandardMaterial({
      map, roughness: 0.93, metalness: 0.0,
      bumpMap: detailBump, bumpScale: cfg.terra ? 0.5 : 0.15,
    });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);

    // 大气
    if (cfg.atmo) {
      const am = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.R * cfg.atmo.scale, 64, 48),
        new THREE.ShaderMaterial({
          vertexShader: atmoVert, fragmentShader: atmoFrag,
          uniforms: {
            uCamPos: { value: new THREE.Vector3() },
            uSunPos: { value: SS_CENTER.clone() },
            uCenter: { value: new THREE.Vector3() },
            uColor: { value: new THREE.Color(cfg.atmo.color) },
            uPow: { value: cfg.atmo.pow },
          },
          side: THREE.BackSide, transparent: true,
          blending: THREE.AdditiveBlending, depthWrite: false,
        })
      );
      mesh.userData.atmo = am;
      scene.add(am);
    }

    // 地球云层
    if (cfg.clouds) {
      const cm = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.R * 1.015, 96, 64),
        new THREE.MeshStandardMaterial({
          color: 0xffffff, alphaMap: await genCloudTexture(),
          transparent: true, depthWrite: false, roughness: 1,
        })
      );
      mesh.add(cm);
      mesh.userData.clouds = cm;
    }

    // 土星环
    if (cfg.rings) {
      const rg = new THREE.RingGeometry(cfg.R * 1.35, cfg.R * 2.35, 256, 1);
      const rp = rg.attributes.position, ruv = rg.attributes.uv;
      const inR = cfg.R * 1.35, outR = cfg.R * 2.35;
      for (let i = 0; i < rp.count; i++) {
        const rr = Math.hypot(rp.getX(i), rp.getY(i));
        ruv.setXY(i, (rr - inR) / (outR - inR), 0.5);
      }
      const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({
        map: genRingTexture(), side: THREE.DoubleSide,
        transparent: true, depthWrite: false,
      }));
      ring.rotation.x = Math.PI / 2;     // 环位于行星赤道面（随倾角一起转）
      mesh.add(ring);
    }

    bodies.push({
      cfg, key: cfg.key, cn: cfg.cn, R: cfg.R, mesh, terrain,
      gWalk: 24 * Math.min(cfg.gRel, 2.2), landable: true,
      phase: idx * 2.39996,              // 黄金角错开初始相位
      qTilt: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -cfg.tilt * D2R),
      vel: new THREE.Vector3(), prevPos: new THREE.Vector3(),
    });
    await yieldFrame();
  }

  // 轨道线
  const orbitGroup = new THREE.Group();
  for (const cfg of PLANETS) {
    const pts = [];
    for (let i = 0; i <= 256; i++) {
      const a = (i / 256) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * cfg.orbitR, 0, Math.sin(a) * cfg.orbitR));
    }
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x3a5a8a, transparent: true, opacity: 0.28, depthWrite: false })
    );
    line.rotation.x = cfg.inc * D2R;
    orbitGroup.add(line);
  }
  orbitGroup.position.copy(SS_CENTER);
  scene.add(orbitGroup);

  const qSpin = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const earthBody = bodies.find(b => b.key === 'earth');
  const moonBody = bodies.find(b => b.key === 'moon');

  function update(simT, dt) {
    for (const b of bodies) {
      if (b.key === 'sun') continue;
      const cfg = b.cfg;
      const Tp = cfg.period * EARTH_YEAR_S;
      const ang = b.phase + (Math.PI * 2 * simT) / Tp;

      if (b === moonBody) {
        b.mesh.position.set(Math.cos(ang) * cfg.orbitR, 0, Math.sin(ang) * cfg.orbitR)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), cfg.inc * D2R)
          .add(earthBody.mesh.position);
      } else {
        b.mesh.position.set(Math.cos(ang) * cfg.orbitR, 0, Math.sin(ang) * cfg.orbitR)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), cfg.inc * D2R)
          .add(SS_CENTER);
      }

      // 自转（含轴倾角；负 spin 为逆向）
      const Ts = cfg.spin * EARTH_DAY_S;
      qSpin.setFromAxisAngle(yAxis, (Math.PI * 2 * simT) / Ts);
      b.mesh.quaternion.copy(b.qTilt).multiply(qSpin);

      if (b.mesh.userData.clouds) b.mesh.userData.clouds.rotation.y += dt * 0.01;
      if (b.mesh.userData.atmo) {
        const am = b.mesh.userData.atmo;
        am.position.copy(b.mesh.position);
        am.material.uniforms.uCenter.value.copy(b.mesh.position);
      }

      // 数值速度（玩家起飞 / 着陆继承用）
      if (dt > 0) b.vel.copy(b.mesh.position).sub(b.prevPos).divideScalar(dt);
      b.prevPos.copy(b.mesh.position);
    }
  }

  // 初始化位置
  update(0, 0);
  for (const b of bodies) b.prevPos.copy(b.mesh.position);

  return { bodies, update, orbitGroup, sunLight, sunMesh };
}
