import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { blackholeVert, blackholeFrag } from './shaders.js';
import { createGalaxy } from './galaxy.js';
import { buildSolarSystem, PLANETS, SS_CENTER } from './bodies.js';

// ============================================================
// 世界设定：黑洞（人马座 A*）位于原点，1 单位 = 1 史瓦西半径
// 银河系盘面 = y=0 平面；太阳系位于 SS_CENTER
// ============================================================
const RS = 1.0;
const KM_PER_RS = 1.2e7;
const GM_BH_OBJ = 20.0;
const GM_BH_PLAYER = 2.5;
const EYE = 0.32;          // 行走时眼睛离地高度
const WALK_SPEED = 5.5;
const JUMP_H = 1.1;

// ---------------- 渲染器 ----------------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 300000);

const QUALITY = [0.6, 0.85, 1.25];
let qualityIdx = 1;

// ---------------- 黑洞全屏着色器 ----------------
const bhUniforms = {
  uCamPos:     { value: new THREE.Vector3() },
  uCamBasis:   { value: new THREE.Matrix3() },
  uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) },
  uAspect:     { value: camera.aspect },
  uTime:       { value: 0 },
};
const bhQuad = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({
    vertexShader: blackholeVert, fragmentShader: blackholeFrag,
    uniforms: bhUniforms, depthWrite: false, depthTest: false,
  })
);
bhQuad.frustumCulled = false;
bhQuad.renderOrder = -1;
scene.add(bhQuad);

// ---------------- 灯光 ----------------
const diskLight = new THREE.PointLight(0xff8a3c, 60, 0, 2);
scene.add(diskLight);
scene.add(new THREE.AmbientLight(0x10131c, 2.0));

// ---------------- 银河系 ----------------
const galaxy = createGalaxy();
scene.add(galaxy);

// ---------------- 后期 ----------------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.75, 0.55, 0.72);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function applyQuality() {
  const pr = Math.min(QUALITY[qualityIdx], window.devicePixelRatio || 1.5);
  renderer.setPixelRatio(pr);
  composer.setPixelRatio(pr);
  composer.setSize(window.innerWidth, window.innerHeight);
}
applyQuality();

// ---------------- DOM ----------------
const $ = (id) => document.getElementById(id);
const overlayEl = $('overlay'), fadeEl = $('fade'), bigmsgEl = $('bigmsg'),
  vignetteEl = $('vignette'), crosshairEl = $('crosshair'),
  hudEl = $('hud'), keysEl = $('keys'), promptEl = $('prompt'), loadEl = $('loadmsg');

// ---------------- 太阳系（异步生成纹理） ----------------
const sunUniforms = {};
let solar = null;
buildSolarSystem(scene, sunUniforms, (msg) => { loadEl.textContent = msg; }).then(s => {
  solar = s;
  loadEl.textContent = '';
  $('start-hint').textContent = '点击任意处进入';
});

// ---------------- 玩家 ----------------
const player = {
  mode: 'fly',                      // fly | landing | walk
  pos: new THREE.Vector3(),
  vel: new THREE.Vector3(),
  yaw: 0, pitch: 0,
  moveSpeed: 4.0,
  gravityOn: true,
  crossed: false, crossTime: 0,
  // 行走状态（球面行走，随天体公转与自转）
  walk: {
    body: null,
    localPos: new THREE.Vector3(),  // 天体局部坐标（含自转系）
    fwdLocal: new THREE.Vector3(0, 0, -1),
    vy: 0, pitch: 0, yawAccum: 0, grounded: false,
  },
  landing: { body: null, t: 0, fromPos: new THREE.Vector3(), fromQuat: new THREE.Quaternion(), dirLocal: new THREE.Vector3() },
  flyBlend: 0, flyBlendQuat: new THREE.Quaternion(),
};

let simT = 0;
let timeFactor = 1;

function respawn() {
  player.mode = 'fly';
  player.pos.set(4, 3.2, 23);
  player.vel.set(0, 0, 0);
  const d = player.pos.clone().negate().normalize();
  player.yaw = Math.atan2(-d.x, -d.z);
  player.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
  player.crossed = false;
  fadeEl.style.opacity = '0';
  bigmsgEl.style.opacity = '0';
}

function getForward() {
  return new THREE.Vector3(
    -Math.sin(player.yaw) * Math.cos(player.pitch),
    Math.sin(player.pitch),
    -Math.cos(player.yaw) * Math.cos(player.pitch)
  );
}

// ---------------- 输入 ----------------
const keys = {};
let locked = false;

overlayEl.addEventListener('click', () => { if (solar) renderer.domElement.requestPointerLock(); });

document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  overlayEl.classList.toggle('hidden', locked);
  crosshairEl.style.display = locked ? 'block' : 'none';
  hudEl.style.display = locked ? 'block' : 'none';
  keysEl.style.display = locked ? 'block' : 'none';
});

document.addEventListener('mousemove', (e) => {
  if (!locked) return;
  if (player.mode === 'walk') {
    player.walk.yawAccum -= e.movementX * 0.0022;
    player.walk.pitch = THREE.MathUtils.clamp(player.walk.pitch - e.movementY * 0.0022, -1.45, 1.45);
  } else {
    player.yaw -= e.movementX * 0.0022;
    player.pitch = THREE.MathUtils.clamp(player.pitch - e.movementY * 0.0022, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
  }
});

document.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyR') respawn();
  if (e.code === 'KeyG') player.gravityOn = !player.gravityOn;
  if (e.code === 'KeyQ') { qualityIdx = (qualityIdx + 1) % QUALITY.length; applyQuality(); }
  if (e.code === 'KeyO' && solar) solar.orbitGroup.visible = !solar.orbitGroup.visible;
  if (e.code === 'KeyE') handleLandToggle();
  if (e.code === 'Equal' || e.code === 'NumpadAdd') timeFactor = Math.min(timeFactor * 2, 256);
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') timeFactor = Math.max(timeFactor / 2, 0.125);
  if (/^Digit\d$/.test(e.code)) teleport(+e.code.slice(5));
});
document.addEventListener('keyup', (e) => { keys[e.code] = false; });

document.addEventListener('wheel', (e) => {
  player.moveSpeed *= e.deltaY > 0 ? 0.85 : 1.18;
  player.moveSpeed = THREE.MathUtils.clamp(player.moveSpeed, 0.3, 4000);
});

document.addEventListener('mousedown', (e) => { if (locked && e.button === 0) throwRock(); });

// ---------------- 跃迁 ----------------
function teleport(n) {
  if (!solar) return;
  player.mode = 'fly';
  player.vel.set(0, 0, 0);
  let target;
  if (n === 0) { respawn(); return; }
  if (n === 9) target = solar.bodies.find(b => b.key === 'sun');
  else target = solar.bodies.find(b => b.key === PLANETS[n - 1]?.key);
  if (!target) return;

  const c = target.mesh.position;
  // 站在阳光与行星之间，看到被照亮的半球
  const fromSun = target.key === 'sun'
    ? new THREE.Vector3(0.4, 0.25, 1).normalize()
    : c.clone().sub(SS_CENTER).normalize();
  player.pos.copy(c).addScaledVector(fromSun, -target.R * 2.8).add(new THREE.Vector3(0, target.R * 0.45, 0));
  if (target.key === 'sun') player.pos.copy(c).addScaledVector(fromSun, target.R * 2.8);
  const d = c.clone().sub(player.pos).normalize();
  player.yaw = Math.atan2(-d.x, -d.z);
  player.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
}

// ---------------- 着陆 / 起飞 ----------------
function nearestLandable() {
  if (!solar) return null;
  let best = null, bestGap = Infinity;
  for (const b of solar.bodies) {
    const gap = player.pos.distanceTo(b.mesh.position) - b.R;
    if (gap < bestGap) { bestGap = gap; best = b; }
  }
  return best && bestGap < best.R * 1.6 + 26 ? { body: best, gap: bestGap } : null;
}

function handleLandToggle() {
  if (player.mode === 'walk') {           // 起飞
    const w = player.walk;
    const worldPos = w.body.mesh.localToWorld(w.localPos.clone());
    const up = worldPos.clone().sub(w.body.mesh.position).normalize();
    player.mode = 'fly';
    player.pos.copy(worldPos).addScaledVector(up, 0.4);
    player.vel.copy(w.body.vel).addScaledVector(up, 7 + w.body.gWalk * 0.25);
    // 从当前相机姿态恢复 yaw/pitch，并平滑过渡
    const f = camera.getWorldDirection(new THREE.Vector3());
    player.yaw = Math.atan2(-f.x, -f.z);
    player.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
    player.flyBlend = 1;
    player.flyBlendQuat.copy(camera.quaternion);
    return;
  }
  if (player.mode !== 'fly') return;
  const near = nearestLandable();
  if (!near || near.gap > near.body.R * 1.6 + 26) return;
  const L = player.landing;
  L.body = near.body;
  L.t = 0;
  L.fromPos.copy(player.pos);
  L.fromQuat.copy(camera.quaternion);
  const dirWorld = player.pos.clone().sub(near.body.mesh.position).normalize();
  L.dirLocal.copy(dirWorld).applyQuaternion(near.body.mesh.quaternion.clone().invert());
  player.mode = 'landing';
}

function groundRadius(body, dirLocalUnit) {
  return body.R + body.terrain(dirLocalUnit) + EYE;
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _m4 = new THREE.Matrix4(), _q1 = new THREE.Quaternion();

function updateLanding(dt) {
  const L = player.landing;
  L.t = Math.min(1, L.t + dt / 1.6);
  const k = L.t * L.t * (3 - 2 * L.t);

  const mesh = L.body.mesh;
  const dirWorld = _v1.copy(L.dirLocal).applyQuaternion(mesh.quaternion).normalize();
  const gR = groundRadius(L.body, L.dirLocal);
  const targetPos = _v2.copy(mesh.position).addScaledVector(dirWorld, gR);

  player.pos.lerpVectors(L.fromPos, targetPos, k);

  // 相机姿态向「站立」过渡
  const camFwd = camera.getWorldDirection(_v3);
  const tangent = camFwd.addScaledVector(dirWorld, -camFwd.dot(dirWorld));
  if (tangent.lengthSq() < 1e-6) tangent.set(dirWorld.y, dirWorld.z, -dirWorld.x);
  tangent.normalize();
  _m4.lookAt(new THREE.Vector3(), tangent, dirWorld);
  _q1.setFromRotationMatrix(_m4);
  camera.quaternion.slerpQuaternions(L.fromQuat, _q1, k);
  camera.position.copy(player.pos);

  if (L.t >= 1) {
    const w = player.walk;
    w.body = L.body;
    w.localPos.copy(mesh.worldToLocal(player.pos.clone()));
    w.fwdLocal.copy(tangent).applyQuaternion(mesh.quaternion.clone().invert());
    w.vy = 0; w.pitch = 0; w.yawAccum = 0; w.grounded = true;
    player.mode = 'walk';
  }
}

function updateWalk(dt) {
  const w = player.walk;
  const mesh = w.body.mesh;

  const worldPos = mesh.localToWorld(_v1.copy(w.localPos));
  const center = mesh.position;
  const up = _v2.copy(worldPos).sub(center).normalize();

  // 朝向：局部前向 → 世界系 → 切平面投影 → 鼠标偏航
  const fwd = _v3.copy(w.fwdLocal).applyQuaternion(mesh.quaternion);
  fwd.addScaledVector(up, -fwd.dot(up)).normalize();
  if (w.yawAccum !== 0) { fwd.applyAxisAngle(up, w.yawAccum); w.yawAccum = 0; fwd.normalize(); }
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();

  // 行走
  const sp = WALK_SPEED * (keys['ShiftLeft'] || keys['ShiftRight'] ? 1.9 : 1);
  const move = new THREE.Vector3();
  if (keys['KeyW']) move.add(fwd);
  if (keys['KeyS']) move.sub(fwd);
  if (keys['KeyD']) move.add(right);
  if (keys['KeyA']) move.sub(right);
  if (move.lengthSq() > 0) move.normalize().multiplyScalar(sp * dt);
  worldPos.add(move);

  // 重力 / 跳跃（沿径向）
  const g = w.body.gWalk;
  if (keys['Space'] && w.grounded) { w.vy = Math.sqrt(2 * g * JUMP_H); w.grounded = false; }
  w.vy -= g * dt;

  let radius = worldPos.distanceTo(center) + w.vy * dt;
  const dirWorld = worldPos.sub(center).normalize();
  const dirLocal = _v1.copy(dirWorld).applyQuaternion(_q1.copy(mesh.quaternion).invert()).normalize();
  const gR = groundRadius(w.body, dirLocal);
  if (radius <= gR) { radius = gR; w.vy = 0; w.grounded = true; }

  const newWorld = dirWorld.multiplyScalar(radius).add(center);
  player.pos.copy(newWorld);

  // 写回局部坐标（自转/公转会自动携带玩家）
  w.localPos.copy(mesh.worldToLocal(newWorld.clone()));
  w.fwdLocal.copy(fwd).applyQuaternion(_q1);   // _q1 仍是 mesh 四元数的逆

  // 相机：径向为上，俯仰叠加
  const upNew = newWorld.clone().sub(center).normalize();
  const lookDir = fwd.clone().multiplyScalar(Math.cos(w.pitch)).addScaledVector(upNew, Math.sin(w.pitch));
  _m4.lookAt(new THREE.Vector3(), lookDir, upNew);
  camera.quaternion.setFromRotationMatrix(_m4);
  camera.position.copy(player.pos);
}

// ---------------- 飞行 ----------------
function updateFly(dt) {
  const fwd = getForward();
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const up = new THREE.Vector3(0, 1, 0);

  const wish = new THREE.Vector3();
  if (keys['KeyW']) wish.add(fwd);
  if (keys['KeyS']) wish.sub(fwd);
  if (keys['KeyD']) wish.add(right);
  if (keys['KeyA']) wish.sub(right);
  if (keys['Space']) wish.add(up);
  if (keys['KeyC']) wish.sub(up);

  const boost = keys['ShiftLeft'] || keys['ShiftRight'] ? 3.2 : 1;
  if (wish.lengthSq() > 0) {
    wish.normalize().multiplyScalar(player.moveSpeed * boost * 6);
    player.vel.addScaledVector(wish, dt);
  }
  player.vel.multiplyScalar(Math.exp(-3.2 * dt));

  // 黑洞引力（仅在附近显著）
  const r = player.pos.length();
  if (player.gravityOn && r < 600 && r > 0.05) {
    _v1.copy(player.pos).multiplyScalar(-GM_BH_PLAYER / (r * r * r) * (1 + 1.5 / (r * r)));
    player.vel.addScaledVector(_v1, dt);
  }

  player.pos.addScaledVector(player.vel, dt);

  // 天体附近自动跟随其参考系（速度匹配），否则行星会从脚下「跑掉」
  if (solar) {
    let follow = null, fw = 0;
    for (const b of solar.bodies) {
      if (b.key === 'sun') continue;
      const dist = player.pos.distanceTo(b.mesh.position);
      const w = THREE.MathUtils.clamp(1 - (dist - b.R * 4) / (b.R * 11), 0, 1);
      if (w > fw) { fw = w; follow = b; }
    }
    if (follow && fw > 0) player.pos.addScaledVector(follow.vel, fw * dt);
  }

  // 防止穿进天体
  if (solar) {
    for (const b of solar.bodies) {
      const d = _v1.copy(player.pos).sub(b.mesh.position);
      const dist = d.length();
      if (dist < b.R + EYE + b.R * 0.05) {
        const dirLocal = _v2.copy(d).normalize().applyQuaternion(_q1.copy(b.mesh.quaternion).invert());
        const minR = groundRadius(b, dirLocal);
        if (dist < minR) {
          d.normalize();
          player.pos.copy(b.mesh.position).addScaledVector(d, minR);
          const vn = player.vel.dot(d);
          if (vn < 0) player.vel.addScaledVector(d, -vn);
        }
      }
    }
  }

  // 越过事件视界
  if (!player.crossed && r < RS) {
    player.crossed = true;
    player.crossTime = performance.now();
    bigmsgEl.innerHTML = '你已越过事件视界<small>在这里，奇点不再是一个地点，而是你的未来。<br>没有任何力量能让你回头。</small>';
    fadeEl.style.opacity = '1';
    bigmsgEl.style.opacity = '1';
  }
  if (player.crossed && performance.now() - player.crossTime > 8000) {
    bigmsgEl.innerHTML = '';
    respawn();
  }

  // 相机
  camera.position.copy(player.pos);
  _q1.setFromEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'));
  if (player.flyBlend > 0) {
    player.flyBlend = Math.max(0, player.flyBlend - dt / 0.7);
    camera.quaternion.slerpQuaternions(_q1, player.flyBlendQuat, player.flyBlend);
  } else {
    camera.quaternion.copy(_q1);
  }
}

// ---------------- 投掷物 ----------------
const rocks = [];
let fedCount = 0;

const rockGeos = [];
{
  const vtmp = new THREE.Vector3();
  for (let k = 0; k < 4; k++) {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const pa = g.attributes.position;
    const seed = Math.random() * 100;
    for (let i = 0; i < pa.count; i++) {
      vtmp.fromBufferAttribute(pa, i);
      const n = 0.78 + 0.34 * Math.abs(Math.sin(vtmp.x * 5.1 + seed) * Math.cos(vtmp.y * 4.3 + seed) + 0.5 * Math.sin(vtmp.z * 6.7));
      vtmp.multiplyScalar(n);
      pa.setXYZ(i, vtmp.x, vtmp.y, vtmp.z);
    }
    g.computeVertexNormals();
    rockGeos.push(g);
  }
}

const TRAIL_LEN = 70;

function throwRock() {
  if (rocks.length > 36) removeRock(rocks[0]);

  const size = 0.06 + Math.random() * 0.1;
  const mat = new THREE.MeshStandardMaterial({
    color: 0x8a7f70, roughness: 0.95, metalness: 0.05,
    emissive: new THREE.Color(0xff5510), emissiveIntensity: 0,
  });
  const mesh = new THREE.Mesh(rockGeos[(Math.random() * rockGeos.length) | 0], mat);

  const fwd = camera.getWorldDirection(new THREE.Vector3());
  mesh.position.copy(player.pos).addScaledVector(fwd, 0.9);

  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_LEN * 3), 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({
    color: 0x7fa8ff, transparent: true, opacity: 0.3,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  trail.frustumCulled = false;
  scene.add(mesh, trail);

  let baseVel;
  if (player.mode === 'walk') {
    baseVel = player.walk.body.vel.clone();
  } else {
    baseVel = player.vel.clone().multiplyScalar(0.6);
    if (solar) {       // 飞行时若在某天体附近，继承其轨道速度
      for (const b of solar.bodies) {
        if (b.key === 'sun') continue;
        const dist = player.pos.distanceTo(b.mesh.position);
        const w = THREE.MathUtils.clamp(1 - (dist - b.R * 4) / (b.R * 11), 0, 1);
        if (w > 0) { baseVel.addScaledVector(b.vel, w); break; }
      }
    }
  }
  rocks.push({
    mesh, trail,
    vel: baseVel.addScaledVector(fwd, 3.4 + (player.mode === 'fly' ? player.moveSpeed * 0.4 : 0)),
    size,
    spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3),
    trailPts: [], age: 0, landed: false, landedAge: 0,
  });
}

function removeRock(rock) {
  rock.mesh.removeFromParent();
  rock.trail.removeFromParent();
  rock.mesh.material.dispose();
  rock.trail.geometry.dispose();
  rock.trail.material.dispose();
  rocks.splice(rocks.indexOf(rock), 1);
}

// 引力源选择：近黑洞 → 黑洞；近行星 → 该行星；否则 → 太阳
function rockGravity(pos, vel, out) {
  const rBH = pos.length();
  if (rBH < 600) {
    const r2 = rBH * rBH;
    out.copy(pos).multiplyScalar(-GM_BH_OBJ / (r2 * rBH) * (1 + 1.8 / r2));
    if (rBH < 14 && Math.abs(pos.y) < 1.6) out.addScaledVector(vel, -0.18);  // 吸积盘气体阻力
    return 'bh';
  }
  if (solar) {
    let best = null, bestD = Infinity;
    for (const b of solar.bodies) {
      const d = pos.distanceTo(b.mesh.position);
      if (d < b.R * 25 && d / b.R < bestD) { bestD = d / b.R; best = b; }
    }
    if (best) {
      const d = _v1.copy(pos).sub(best.mesh.position);
      const dist = Math.max(d.length(), best.R * 0.5);
      out.copy(d).multiplyScalar(-best.gWalk * best.R * best.R / (dist * dist * dist));
      return best;
    }
    const d = _v1.copy(pos).sub(SS_CENTER);
    const dist = d.length();
    if (dist < 9000) {
      out.copy(d).multiplyScalar(-24 * 2.4 * 140 * 140 / (dist * dist * dist));
      return 'sun-far';
    }
  }
  out.set(0, 0, 0);
  return null;
}

const _accel = new THREE.Vector3();
const _radial = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

function updateRocks(dt) {
  for (let i = rocks.length - 1; i >= 0; i--) {
    const rock = rocks[i];
    rock.age += dt;

    if (rock.landed) {            // 已落在某天体表面，随其运动，到时回收
      rock.landedAge += dt;
      if (rock.landedAge > 90) removeRock(rock);
      continue;
    }

    const speed = rock.vel.length();
    const sub = THREE.MathUtils.clamp(Math.ceil((speed * dt) / 0.05), 1, 24);
    const h = dt / sub;
    let src = null;

    for (let s = 0; s < sub; s++) {
      src = rockGravity(rock.mesh.position, rock.vel, _accel);
      rock.vel.addScaledVector(_accel, h);
      rock.mesh.position.addScaledVector(rock.vel, h);
      if (src === 'bh' && rock.mesh.position.length() < RS * 1.04) break;
    }

    const rBH = rock.mesh.position.length();

    // 被黑洞吞噬
    if (rBH < RS * 1.04) {
      fedCount++;
      $('hud-fed').textContent = fedCount;
      removeRock(rock);
      continue;
    }

    // 落到行星 / 卫星 / 太阳表面 → 附着其上
    if (src && typeof src === 'object') {
      const d = _v1.copy(rock.mesh.position).sub(src.mesh.position);
      const dist = d.length();
      const dirLocal = _v2.copy(d).normalize().applyQuaternion(_q1.copy(src.mesh.quaternion).invert());
      const gR = src.R + src.terrain(dirLocal) + rock.size * 0.6;
      if (dist < gR) {
        rock.mesh.position.copy(src.mesh.position).addScaledVector(d.normalize(), gR);
        src.mesh.attach(rock.mesh);
        rock.landed = true;
        rock.trail.visible = false;
        rock.mesh.material.emissiveIntensity = 0;
        continue;
      }
    }

    if (rock.mesh.position.distanceTo(player.pos) > 60000 || rock.age > 300) { removeRock(rock); continue; }

    // 黑洞附近：潮汐拉伸 + 摩擦加热
    if (rBH < 30) {
      const stretch = THREE.MathUtils.clamp(1 + 9 / (rBH * rBH * rBH), 1, 14);
      _radial.copy(rock.mesh.position).normalize();
      if (stretch > 1.15) {
        _q1.setFromUnitVectors(_yAxis, _radial);
        rock.mesh.quaternion.slerp(_q1, Math.min(1, (stretch - 1) * 0.5));
      }
      const perp = 1 / Math.sqrt(stretch);
      rock.mesh.scale.set(rock.size * perp, rock.size * stretch, rock.size * perp);
      const heat = THREE.MathUtils.clamp((7 - rBH) / 6, 0, 1);
      rock.mesh.material.emissiveIntensity = heat * heat * 9;
      rock.mesh.material.emissive.setRGB(1, 0.25 + heat * 0.55, 0.05 + heat * 0.5);
    } else {
      rock.mesh.scale.setScalar(rock.size);
      rock.mesh.rotation.x += rock.spin.x * dt;
      rock.mesh.rotation.y += rock.spin.y * dt;
    }

    // 轨迹
    rock.trailPts.push(rock.mesh.position.clone());
    if (rock.trailPts.length > TRAIL_LEN) rock.trailPts.shift();
    const arr = rock.trail.geometry.attributes.position.array;
    for (let j = 0; j < TRAIL_LEN; j++) {
      const p = rock.trailPts[Math.min(j, rock.trailPts.length - 1)] || rock.mesh.position;
      arr[j * 3] = p.x; arr[j * 3 + 1] = p.y; arr[j * 3 + 2] = p.z;
    }
    rock.trail.geometry.attributes.position.needsUpdate = true;
  }
}

// ---------------- HUD ----------------
function fmtKm(km) {
  if (km > 1e6) return (km / 1e6).toFixed(2) + ' 百万 km';
  if (km > 1e3) return (km / 1e3).toFixed(1) + ' 千 km';
  return km.toFixed(0) + ' km';
}

function updateHUD() {
  const r = player.pos.length();
  const modeTxt = { fly: '飞行', landing: '着陆中…', walk: '行走' }[player.mode];
  $('hud-mode').textContent = modeTxt + (player.mode === 'walk' ? ` · ${player.walk.body.cn}` : '');
  $('hud-time').textContent = '×' + timeFactor;

  if (r < 400) {
    // 黑洞语境
    const distRs = Math.max(0, r - RS);
    $('hud-dist').textContent = r > RS ? `距事件视界 ${distRs.toFixed(2)} rs（${fmtKm(distRs * KM_PER_RS)}）` : '视界之内';
    const dil = r > RS * 1.0005 ? 1 / Math.sqrt(1 - RS / r) : Infinity;
    $('hud-dilation').textContent = dil === Infinity ? '时间膨胀 × ∞' : `时间膨胀 ×${dil.toFixed(dil > 100 ? 0 : 3)}`;
  } else if (solar) {
    let best = null, bestGap = Infinity;
    for (const b of solar.bodies) {
      const gap = player.pos.distanceTo(b.mesh.position) - b.R;
      if (gap < bestGap) { bestGap = gap; best = b; }
    }
    $('hud-dist').textContent = best ? `最近天体 ${best.cn} · ${Math.max(0, bestGap).toFixed(0)} 单位` : '星际空间';
    $('hud-dilation').textContent = '时间膨胀 ×1.000';
  }
  $('hud-speed').textContent = player.mode === 'walk' ? `${WALK_SPEED} 步行` : player.moveSpeed.toFixed(1);

  const danger = THREE.MathUtils.clamp((4 - r) / 3, 0, 1);
  vignetteEl.style.opacity = (danger * 0.9).toFixed(2);
  $('hud-warn').style.display = r < 3.2 && r > RS ? 'block' : 'none';

  // 着陆提示
  if (player.mode === 'fly' && solar) {
    const near = nearestLandable();
    if (near && near.gap < near.body.R * 1.6 + 26) {
      promptEl.textContent = `按 E 在 ${near.body.cn} 着陆`;
      promptEl.style.opacity = '1';
    } else promptEl.style.opacity = '0';
  } else if (player.mode === 'walk') {
    promptEl.textContent = '按 E 起飞 · Space 跳跃 · 左键扔石头';
    promptEl.style.opacity = '0.7';
  } else promptEl.style.opacity = '0';
}

// ---------------- 主循环 ----------------
const clock = new THREE.Clock();
const _basis = new THREE.Matrix4();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 1 / 30);
  const t = clock.elapsedTime;

  simT += dt * timeFactor;
  if (solar) solar.update(simT, dt);

  if (locked || window.__bhForceRun) {
    if (player.mode === 'fly') updateFly(dt);
    else if (player.mode === 'landing') updateLanding(dt);
    else if (player.mode === 'walk') updateWalk(dt);
    updateRocks(dt);
  } else {
    camera.position.copy(player.pos);
    camera.quaternion.setFromEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'));
  }
  camera.updateMatrixWorld();

  // 黑洞着色器
  bhUniforms.uCamPos.value.copy(camera.position);
  _basis.extractRotation(camera.matrixWorld);
  bhUniforms.uCamBasis.value.setFromMatrix4(_basis);
  bhUniforms.uTime.value = t;
  bhUniforms.uAspect.value = camera.aspect;

  // 太阳着色器与大气
  if (sunUniforms.uTime) {
    sunUniforms.uTime.value = t;
    sunUniforms.uCamPos.value.copy(camera.position);
  }
  if (solar) {
    for (const b of solar.bodies) {
      const am = b.mesh.userData.atmo;
      if (am) am.material.uniforms.uCamPos.value.copy(camera.position);
    }
  }

  diskLight.intensity = camera.position.length() > RS && camera.position.length() < 300 ? 60 : 0;

  // 黑洞近处淡出银河粒子，避免淹没透镜画面
  galaxy.material.uniforms.uFade.value = THREE.MathUtils.clamp((camera.position.length() - 40) / 160, 0, 1);

  updateHUD();
  composer.render();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bhUniforms.uAspect.value = camera.aspect;
});

respawn();
animate();

// 调试钩子（仅供自动化测试）
window.__bh = {
  player, throwRock, rocks, keys, teleport, handleLandToggle,
  get solar() { return solar; },
  setTimeFactor: (v) => { timeFactor = v; },
};
