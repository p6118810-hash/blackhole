// 银河系粒子模型：中心核球 + 4 条旋臂 + 弥散盘
// 黑洞（人马座 A*）位于原点，星系盘与吸积盘同处 y=0 平面

import * as THREE from 'three';
import { galaxyVert, galaxyFrag } from './shaders.js';

export const GALAXY_RADIUS = 42000;

export function createGalaxy() {
  const N_ARM = 38000, N_BULGE = 14000, N_DISC = 10000;
  const N = N_ARM + N_BULGE + N_DISC;

  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const size = new Float32Array(N);

  const cWarm = new THREE.Color(1.0, 0.85, 0.62);   // 核球老年星
  const cBlue = new THREE.Color(0.62, 0.72, 1.0);   // 旋臂年轻星
  const cPink = new THREE.Color(1.0, 0.55, 0.62);   // HII 恒星形成区
  const tmp = new THREE.Color();

  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

  let i = 0;
  const put = (x, y, z, c, s) => {
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = s;
    i++;
  };

  // 旋臂（对数螺旋）；银心附近留出空腔，避免遮挡黑洞视野
  const ARMS = 4, WIND = 4.6, CORE_GAP = 900;
  for (let k = 0; k < N_ARM; k++) {
    const r = CORE_GAP + Math.pow(Math.random(), 0.55) * (GALAXY_RADIUS - CORE_GAP);
    const arm = (k % ARMS) * (Math.PI * 2 / ARMS);
    const spread = 0.32 * (1 - r / GALAXY_RADIUS * 0.55);
    const theta = arm + (r / GALAXY_RADIUS) * WIND + gauss() * spread * Math.PI;
    const y = gauss() * (220 + 600 * Math.exp(-r / 6000));
    const x = Math.cos(theta) * r + gauss() * 600;
    const z = Math.sin(theta) * r + gauss() * 600;
    const t = Math.random();
    tmp.copy(t < 0.12 ? cPink : cBlue).lerp(cWarm, Math.exp(-r / 9000) * 0.8 + Math.random() * 0.15);
    put(x, y, z, tmp, 30 + Math.random() * 110);
  }

  // 核球（同样避开最内圈）
  for (let k = 0; k < N_BULGE; k++) {
    const r = Math.pow(Math.random(), 2.2) * 5200 + 950;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    const flat = 0.55;
    put(
      r * Math.sin(ph) * Math.cos(th),
      r * Math.cos(ph) * flat,
      r * Math.sin(ph) * Math.sin(th),
      tmp.copy(cWarm).multiplyScalar(0.8 + Math.random() * 0.5),
      40 + Math.random() * 130
    );
  }

  // 弥散盘
  for (let k = 0; k < N_DISC; k++) {
    const r = 950 + Math.sqrt(Math.random()) * (GALAXY_RADIUS - 950);
    const th = Math.random() * Math.PI * 2;
    tmp.copy(cBlue).lerp(cWarm, Math.random() * 0.6).multiplyScalar(0.5 + Math.random() * 0.4);
    put(Math.cos(th) * r, gauss() * 300, Math.sin(th) * r, tmp, 20 + Math.random() * 70);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: galaxyVert,
    fragmentShader: galaxyFrag,
    uniforms: { uFade: { value: 1 } },
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 0;
  return points;
}
