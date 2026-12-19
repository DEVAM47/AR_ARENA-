import * as THREE from 'three';

export type DroneType = 'scout' | 'sentinel' | 'striker';
export type DroneAIState = 'orbit' | 'telegraph' | 'recover';

export interface DroneEntity {
  id: number;
  type: DroneType;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  ringMesh: THREE.Object3D;
  telegraphSprite: THREE.Sprite;
  telegraphMat: THREE.SpriteMaterial;
  glowSprite: THREE.Sprite;
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
  hp: number;
  maxHp: number;
  hitRadius: number;
  scoreValue: number;
  orbitAngle: number;
  orbitRadius: number;
  orbitHeight: number;
  orbitSpeed: number;
  bobPhase: number;
  state: DroneAIState;
  stateTimer: number;
  burstRemaining: number;
  burstCooldown: number;
  hitFlashTimer: number;
  squashScale: number;
  telegraphDuration: number;
}

export interface ProjectileEntity {
  active: boolean;
  owner: 'player' | 'enemy' | 'deflected' | 'remote_duel' | 'remote_coop';
  mesh: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  outerMat: THREE.MeshBasicMaterial;
  glowMat: THREE.SpriteMaterial;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  damage: number;
  radius: number;
  life: number;
  maxLife: number;
}

export interface ParticleEntity {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  drag: number;
  gravity: number;
}

export interface ShockwaveEntity {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
}

export interface PickupEntity {
  active: boolean;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  value: number;
  phase: number;
}

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();

export function createGlowTexture(innerHex = '#ffffff', outerRgba = 'rgba(0,240,255,0)'): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, innerHex);
  grad.addColorStop(0.28, innerHex + 'cc');
  grad.addColorStop(0.62, outerRgba.replace(',0)', ',0.32)'));
  grad.addColorStop(1, outerRgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createHexShieldTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Subtle hex lattice
  const hexR = 26;
  const h = hexR * Math.sqrt(3);
  ctx.strokeStyle = 'rgba(0, 240, 255, 0.52)';
  ctx.lineWidth = 2;

  for (let row = -1; row < size / h + 2; row++) {
    for (let col = -1; col < size / (hexR * 1.5) + 2; col++) {
      const cx = col * hexR * 1.5;
      const cy = row * h + (col % 2 === 0 ? 0 : h / 2);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const x = cx + hexR * Math.cos(a);
        const y = cy + hexR * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Soft bright rim frame
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, 'rgba(0, 240, 255, 0.06)');
  grad.addColorStop(0.75, 'rgba(0, 240, 255, 0.24)');
  grad.addColorStop(1, 'rgba(0, 240, 255, 0.85)');
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SharedEntityAssets {
  public readonly cyanGlow: THREE.CanvasTexture;
  public readonly magentaGlow: THREE.CanvasTexture;
  public readonly orangeGlow: THREE.CanvasTexture;
  public readonly warningGlow: THREE.CanvasTexture;
  public readonly hexShieldTex: THREE.CanvasTexture;

  public readonly projCoreGeo: THREE.CylinderGeometry;
  public readonly projOuterGeo: THREE.CylinderGeometry;
  public readonly sparkGeo: THREE.BoxGeometry;
  public readonly shockwaveGeo: THREE.RingGeometry;
  public readonly pickupCoreGeo: THREE.OctahedronGeometry;
  public readonly pickupRingGeo: THREE.TorusGeometry;

  // Shared drone geometries
  public readonly octCoreGeo: THREE.OctahedronGeometry;
  public readonly armorPlateGeo: THREE.BoxGeometry;
  public readonly finGeo: THREE.ConeGeometry;
  public readonly hexRingGeo: THREE.TorusGeometry;
  public readonly cannonGeo: THREE.CylinderGeometry;
  public readonly strikerHullGeo: THREE.TetrahedronGeometry;
  public readonly wingBladeGeo: THREE.BoxGeometry;

  public readonly darkArmorMat: THREE.MeshStandardMaterial;
  public readonly gunmetalMat: THREE.MeshStandardMaterial;
  public readonly trimMat: THREE.MeshStandardMaterial;

  constructor() {
    this.cyanGlow = createGlowTexture('#d8ffff', 'rgba(0,240,255,0)');
    this.magentaGlow = createGlowTexture('#ffd6eb', 'rgba(255,42,133,0)');
    this.orangeGlow = createGlowTexture('#fff0cc', 'rgba(255,122,24,0)');
    this.warningGlow = createGlowTexture('#ffffff', 'rgba(255,46,76,0)');
    this.hexShieldTex = createHexShieldTexture();

    this.projCoreGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.72, 6);
    this.projOuterGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.92, 6);
    this.sparkGeo = new THREE.BoxGeometry(0.07, 0.07, 0.22);
    this.shockwaveGeo = new THREE.RingGeometry(0.24, 0.34, 24);
    this.pickupCoreGeo = new THREE.OctahedronGeometry(0.22, 0);
    this.pickupRingGeo = new THREE.TorusGeometry(0.32, 0.025, 6, 18);

    this.octCoreGeo = new THREE.OctahedronGeometry(0.34, 0);
    this.armorPlateGeo = new THREE.BoxGeometry(0.76, 0.16, 0.76);
    this.finGeo = new THREE.ConeGeometry(0.14, 0.56, 4);
    this.hexRingGeo = new THREE.TorusGeometry(0.68, 0.055, 6, 6);
    this.cannonGeo = new THREE.CylinderGeometry(0.055, 0.075, 0.45, 6);
    this.strikerHullGeo = new THREE.TetrahedronGeometry(0.46, 0);
    this.wingBladeGeo = new THREE.BoxGeometry(1.15, 0.07, 0.28);

    this.darkArmorMat = new THREE.MeshStandardMaterial({
      color: 0x161d2f,
      roughness: 0.32,
      metalness: 0.85,
    });
    this.gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x2a334a,
      roughness: 0.58,
      metalness: 0.72,
    });
    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0x4e5c7a,
      roughness: 0.26,
      metalness: 0.9,
    });
  }

  public dispose(): void {
    this.cyanGlow.dispose();
    this.magentaGlow.dispose();
    this.orangeGlow.dispose();
    this.warningGlow.dispose();
    this.hexShieldTex.dispose();

    this.projCoreGeo.dispose();
    this.projOuterGeo.dispose();
    this.sparkGeo.dispose();
    this.shockwaveGeo.dispose();
    this.pickupCoreGeo.dispose();
    this.pickupRingGeo.dispose();

    this.octCoreGeo.dispose();
    this.armorPlateGeo.dispose();
    this.finGeo.dispose();
    this.hexRingGeo.dispose();
    this.cannonGeo.dispose();
    this.strikerHullGeo.dispose();
    this.wingBladeGeo.dispose();

    this.darkArmorMat.dispose();
    this.gunmetalMat.dispose();
    this.trimMat.dispose();
  }
}

let nextDroneId = 1;

export function createDroneEntity(
  type: DroneType,
  wave: number,
  assets: SharedEntityAssets,
  arenaOrigin: THREE.Vector3
): DroneEntity {
  const group = new THREE.Group();
  const hitFlashMaterials: THREE.MeshStandardMaterial[] = [];
  const baseEmissiveColors: number[] = [];

  const accentHex =
    type === 'scout' ? 0xff2a85 : type === 'sentinel' ? 0xff7a18 : 0xff2e4c;
  const secondaryHex =
    type === 'scout' ? 0x00f0ff : type === 'sentinel' ? 0xff2a85 : 0xffaa00;
  const glowTex =
    type === 'scout'
      ? assets.magentaGlow
      : type === 'sentinel'
      ? assets.orangeGlow
      : assets.warningGlow;

  const coreMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: new THREE.Color(accentHex),
    emissiveIntensity: 1.5,
    roughness: 0.15,
    metalness: 0.3,
  });
  hitFlashMaterials.push(coreMat);
  baseEmissiveColors.push(accentHex);

  const trimEmissiveMat = new THREE.MeshStandardMaterial({
    color: secondaryHex,
    emissive: new THREE.Color(secondaryHex),
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.65,
  });
  hitFlashMaterials.push(trimEmissiveMat);
  baseEmissiveColors.push(secondaryHex);

  const coreMesh = new THREE.Mesh(assets.octCoreGeo, coreMat);
  group.add(coreMesh);

  const ringGroup = new THREE.Group();
  group.add(ringGroup);

  if (type === 'scout') {
    // 8-part agile diamond drone
    const topCap = new THREE.Mesh(assets.armorPlateGeo, assets.darkArmorMat);
    topCap.scale.set(0.65, 0.7, 0.65);
    topCap.position.y = 0.34;
    const botCap = new THREE.Mesh(assets.armorPlateGeo, assets.darkArmorMat);
    botCap.scale.set(0.65, 0.7, 0.65);
    botCap.position.y = -0.34;
    group.add(topCap, botCap);

    const ring = new THREE.Mesh(assets.hexRingGeo, trimEmissiveMat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(0.86);
    ringGroup.add(ring);

    const finL = new THREE.Mesh(assets.finGeo, assets.gunmetalMat);
    finL.rotation.z = Math.PI / 2;
    finL.position.set(-0.62, 0, 0);
    const finR = new THREE.Mesh(assets.finGeo, assets.gunmetalMat);
    finR.rotation.z = -Math.PI / 2;
    finR.position.set(0.62, 0, 0);
    ringGroup.add(finL, finR);

    const muzzle = new THREE.Mesh(assets.cannonGeo, assets.trimMat);
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, -0.05, 0.42);
    group.add(muzzle);
  } else if (type === 'sentinel') {
    // 10-part heavy twin-cannon hex sentinel
    coreMesh.scale.setScalar(1.22);

    const chassis = new THREE.Mesh(assets.armorPlateGeo, assets.darkArmorMat);
    chassis.scale.set(1.25, 1.35, 0.92);
    group.add(chassis);

    const upperShield = new THREE.Mesh(assets.armorPlateGeo, assets.gunmetalMat);
    upperShield.scale.set(0.95, 0.65, 1.15);
    upperShield.position.y = 0.44;
    const lowerShield = new THREE.Mesh(assets.armorPlateGeo, assets.gunmetalMat);
    lowerShield.scale.set(0.95, 0.65, 1.15);
    lowerShield.position.y = -0.44;
    group.add(upperShield, lowerShield);

    const ring = new THREE.Mesh(assets.hexRingGeo, trimEmissiveMat);
    ring.scale.setScalar(1.18);
    ringGroup.add(ring);

    const cannonL = new THREE.Mesh(assets.cannonGeo, assets.trimMat);
    cannonL.rotation.x = Math.PI / 2;
    cannonL.scale.set(1.15, 1.3, 1.15);
    cannonL.position.set(-0.64, -0.08, 0.42);
    const cannonR = new THREE.Mesh(assets.cannonGeo, assets.trimMat);
    cannonR.rotation.x = Math.PI / 2;
    cannonR.scale.set(1.15, 1.3, 1.15);
    cannonR.position.set(0.64, -0.08, 0.42);
    group.add(cannonL, cannonR);

    const sideFinL = new THREE.Mesh(assets.wingBladeGeo, assets.darkArmorMat);
    sideFinL.scale.set(0.45, 2.2, 1.1);
    sideFinL.position.set(-0.82, 0, -0.1);
    const sideFinR = new THREE.Mesh(assets.wingBladeGeo, assets.darkArmorMat);
    sideFinR.scale.set(0.45, 2.2, 1.1);
    sideFinR.position.set(0.82, 0, -0.1);
    group.add(sideFinL, sideFinR);
  } else {
    // 7-part fast angular Striker interceptor
    const hull = new THREE.Mesh(assets.strikerHullGeo, assets.darkArmorMat);
    hull.rotation.y = Math.PI / 4;
    hull.scale.set(0.95, 0.85, 1.35);
    group.add(hull);

    const wings = new THREE.Mesh(assets.wingBladeGeo, assets.gunmetalMat);
    wings.position.set(0, 0, -0.05);
    group.add(wings);

    const bladeL = new THREE.Mesh(assets.finGeo, trimEmissiveMat);
    bladeL.rotation.z = Math.PI * 0.42;
    bladeL.scale.set(0.9, 1.4, 0.8);
    bladeL.position.set(-0.72, 0.08, 0.14);
    const bladeR = new THREE.Mesh(assets.finGeo, trimEmissiveMat);
    bladeR.rotation.z = -Math.PI * 0.42;
    bladeR.scale.set(0.9, 1.4, 0.8);
    bladeR.position.set(0.72, 0.08, 0.14);
    group.add(bladeL, bladeR);

    const halo = new THREE.Mesh(assets.hexRingGeo, trimEmissiveMat);
    halo.scale.setScalar(0.62);
    halo.position.z = -0.3;
    ringGroup.add(halo);
  }

  // Soft additive core glow halo
  const glowMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: accentHex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowSprite = new THREE.Sprite(glowMat);
  glowSprite.scale.setScalar(type === 'sentinel' ? 2.1 : 1.65);
  group.add(glowSprite);

  // Bright 1-second attack telegraph halo (hidden until charging)
  const telegraphMat = new THREE.SpriteMaterial({
    map: assets.warningGlow,
    color: 0xffd166,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const telegraphSprite = new THREE.Sprite(telegraphMat);
  telegraphSprite.position.set(0, 0, 0.46);
  telegraphSprite.scale.setScalar(0.2);
  group.add(telegraphSprite);

  const waveScale = 1 + (wave - 1) * 0.12;
  const maxHp =
    type === 'sentinel'
      ? Math.round(90 * waveScale)
      : type === 'striker'
      ? Math.round(50 * waveScale)
      : Math.round(40 * waveScale);
  const scoreValue = type === 'sentinel' ? 300 : type === 'striker' ? 200 : 120;
  const hitRadius = type === 'sentinel' ? 0.92 : type === 'striker' ? 0.72 : 0.68;

  const orbitAngle = Math.random() * Math.PI * 2;
  const orbitRadius =
    type === 'sentinel'
      ? 6.8 + Math.random() * 2.2
      : type === 'striker'
      ? 4.8 + Math.random() * 2.0
      : 5.5 + Math.random() * 2.4;
  const orbitHeight = 1.35 + Math.random() * 2.3;
  const dirSign = Math.random() < 0.5 ? 1 : -1;
  const orbitSpeed =
    (type === 'striker' ? 0.72 : type === 'scout' ? 0.48 : 0.3) * dirSign * (1 + Math.min(wave * 0.05, 0.4));

  group.position.set(
    arenaOrigin.x + Math.cos(orbitAngle) * orbitRadius,
    arenaOrigin.y + orbitHeight,
    arenaOrigin.z + Math.sin(orbitAngle) * orbitRadius
  );

  return {
    id: nextDroneId++,
    type,
    group,
    coreMesh,
    ringMesh: ringGroup,
    telegraphSprite,
    telegraphMat,
    glowSprite,
    hitFlashMaterials,
    baseEmissiveColors,
    hp: maxHp,
    maxHp,
    hitRadius,
    scoreValue,
    orbitAngle,
    orbitRadius,
    orbitHeight,
    orbitSpeed,
    bobPhase: Math.random() * Math.PI * 2,
    state: 'orbit',
    stateTimer: 1.4 + Math.random() * 2.2,
    burstRemaining: 0,
    burstCooldown: 0,
    hitFlashTimer: 0,
    squashScale: 0.05,
    telegraphDuration: 1.0,
  };
}

export class ProjectilePool {
  public readonly items: ProjectileEntity[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: SharedEntityAssets,
    capacity = 80
  ) {
    for (let i = 0; i < capacity; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.98,
      });
      const coreMesh = new THREE.Mesh(assets.projCoreGeo, coreMat);

      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const outerMesh = new THREE.Mesh(assets.projOuterGeo, outerMat);

      const glowMat = new THREE.SpriteMaterial({
        map: assets.cyanGlow,
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glowSprite = new THREE.Sprite(glowMat);
      glowSprite.scale.setScalar(0.62);

      group.add(outerMesh, coreMesh, glowSprite);
      scene.add(group);

      this.items.push({
        active: false,
        owner: 'player',
        mesh: group,
        coreMat,
        outerMat,
        glowMat,
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        damage: 20,
        radius: 0.2,
        life: 0,
        maxLife: 2.2,
      });
    }
  }

  public spawn(
    owner: 'player' | 'enemy' | 'deflected' | 'remote_duel' | 'remote_coop',
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    damage: number,
    colorHex: number,
    maxLife = 2.4
  ): ProjectileEntity | null {
    const slot = this.items.find((p) => !p.active);
    if (!slot) return null;

    slot.active = true;
    slot.owner = owner;
    slot.position.copy(origin);
    slot.prevPosition.copy(origin);
    slot.velocity.copy(direction).normalize().multiplyScalar(speed);
    slot.damage = damage;
    slot.radius = owner === 'enemy' || owner === 'remote_duel' ? 0.24 : 0.25;
    slot.life = 0;
    slot.maxLife = maxLife;

    const isHostile = owner === 'enemy' || owner === 'remote_duel';
    slot.coreMat.color.setHex(isHostile ? 0xffeef6 : 0xf0ffff);
    slot.outerMat.color.setHex(colorHex);
    slot.glowMat.color.setHex(colorHex);
    slot.glowMat.map = isHostile ? this.assets.magentaGlow : this.assets.cyanGlow;

    const stretch = owner === 'enemy' ? 0.85 : 1.35;
    slot.mesh.scale.set(
      owner === 'deflected' ? 1.5 : 1,
      stretch,
      owner === 'deflected' ? 1.5 : 1
    );

    _dir.copy(slot.velocity).normalize();
    _quat.setFromUnitVectors(_up, _dir);
    slot.mesh.position.copy(slot.position);
    slot.mesh.quaternion.copy(_quat);
    slot.mesh.visible = true;
    return slot;
  }

  public clear(): void {
    for (const p of this.items) {
      p.active = false;
      p.mesh.visible = false;
    }
  }

  public dispose(): void {
    for (const p of this.items) {
      this.scene.remove(p.mesh);
      p.coreMat.dispose();
      p.outerMat.dispose();
      p.glowMat.dispose();
    }
  }
}

export class ParticlePool {
  private readonly sparks: ParticleEntity[] = [];
  private readonly shockwaves: ShockwaveEntity[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    assets: SharedEntityAssets,
    sparkCount = 240,
    shockwaveCount = 16
  ) {
    for (let i = 0; i < sparkCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(assets.sparkGeo, mat);
      mesh.visible = false;
      scene.add(mesh);

      this.sparks.push({
        active: false,
        mesh,
        mat,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.45,
        startScale: 1,
        drag: 3.5,
        gravity: 3.8,
      });
    }

    for (let i = 0; i < shockwaveCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(assets.shockwaveGeo, mat);
      mesh.visible = false;
      scene.add(mesh);

      this.shockwaves.push({
        active: false,
        mesh,
        mat,
        life: 0,
        maxLife: 0.42,
        maxScale: 4.5,
      });
    }
  }

  public emitBurst(
    origin: THREE.Vector3,
    colorHex: number,
    count = 14,
    speed = 5.5,
    scale = 1
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.sparks.length && spawned < count; i++) {
      const s = this.sparks[i];
      if (s.active) continue;

      s.active = true;
      s.position.copy(origin);

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = speed * (0.45 + Math.random() * 0.85);
      s.velocity.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd + 0.6,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      s.life = 0;
      s.maxLife = 0.25 + Math.random() * 0.35;
      s.startScale = scale * (0.65 + Math.random() * 0.9);
      s.drag = 2.8 + Math.random() * 2.0;
      s.gravity = 3.2;

      s.mat.color.setHex(colorHex);
      s.mat.opacity = 1;
      s.mesh.position.copy(origin);
      s.mesh.scale.setScalar(s.startScale);
      s.mesh.visible = true;
      spawned++;
    }
  }

  public emitShockwave(
    origin: THREE.Vector3,
    lookAtPos: THREE.Vector3,
    colorHex: number,
    maxScale = 4.2,
    duration = 0.38
  ): void {
    const wave = this.shockwaves.find((w) => !w.active);
    if (!wave) return;

    wave.active = true;
    wave.life = 0;
    wave.maxLife = duration;
    wave.maxScale = maxScale;
    wave.mat.color.setHex(colorHex);
    wave.mat.opacity = 0.92;
    wave.mesh.position.copy(origin);
    wave.mesh.lookAt(lookAtPos);
    wave.mesh.scale.setScalar(0.25);
    wave.mesh.visible = true;
  }

  public update(dt: number): void {
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }

      const damping = Math.exp(-s.drag * dt);
      s.velocity.multiplyScalar(damping);
      s.velocity.y -= s.gravity * dt;
      s.position.addScaledVector(s.velocity, dt);

      const t = s.life / s.maxLife;
      const alpha = 1 - t * t;
      s.mat.opacity = alpha;
      s.mesh.position.copy(s.position);
      s.mesh.scale.setScalar(Math.max(0.05, s.startScale * (1 - t * 0.65)));

      if (s.velocity.lengthSq() > 0.01) {
        _dir.copy(s.velocity).normalize();
        s.mesh.quaternion.setFromUnitVectors(_up, _dir);
      }
    }

    for (let i = 0; i < this.shockwaves.length; i++) {
      const w = this.shockwaves[i];
      if (!w.active) continue;
      w.life += dt;
      if (w.life >= w.maxLife) {
        w.active = false;
        w.mesh.visible = false;
        continue;
      }
      const t = w.life / w.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      w.mesh.scale.setScalar(0.25 + eased * w.maxScale);
      w.mat.opacity = (1 - t) * 0.88;
    }
  }

  public clear(): void {
    for (const s of this.sparks) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const w of this.shockwaves) {
      w.active = false;
      w.mesh.visible = false;
    }
  }

  public dispose(): void {
    for (const s of this.sparks) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    for (const w of this.shockwaves) {
      this.scene.remove(w.mesh);
      w.mat.dispose();
    }
  }
}

export class ChargedBeamVisual {
  public readonly group = new THREE.Group();
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly sheathMat: THREE.MeshBasicMaterial;
  private readonly coreMesh: THREE.Mesh;
  private readonly sheathMesh: THREE.Mesh;
  private readonly impactFlare: THREE.Sprite;
  private readonly muzzleFlare: THREE.Sprite;
  private readonly coreGeo: THREE.CylinderGeometry;
  private readonly sheathGeo: THREE.CylinderGeometry;
  private readonly impactMat: THREE.SpriteMaterial;
  private readonly muzzleMat: THREE.SpriteMaterial;

  constructor(scene: THREE.Scene, assets: SharedEntityAssets) {
    this.coreGeo = new THREE.CylinderGeometry(0.036, 0.046, 1, 8, 1, true);
    this.coreGeo.translate(0, 0.5, 0);
    this.coreGeo.rotateX(Math.PI / 2);

    this.sheathGeo = new THREE.CylinderGeometry(0.11, 0.145, 1, 10, 1, true);
    this.sheathGeo.translate(0, 0.5, 0);
    this.sheathGeo.rotateX(Math.PI / 2);

    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sheathMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    this.sheathMesh = new THREE.Mesh(this.sheathGeo, this.sheathMat);

    this.impactMat = new THREE.SpriteMaterial({
      map: assets.cyanGlow,
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.impactFlare = new THREE.Sprite(this.impactMat);
    this.impactFlare.scale.setScalar(1.35);

    this.muzzleMat = new THREE.SpriteMaterial({
      map: assets.cyanGlow,
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.muzzleFlare = new THREE.Sprite(this.muzzleMat);
    this.muzzleFlare.scale.setScalar(0.55);

    this.group.add(this.sheathMesh, this.coreMesh);
    this.group.visible = false;
    this.impactFlare.visible = false;
    this.muzzleFlare.visible = false;

    scene.add(this.group);
    scene.add(this.impactFlare);
    scene.add(this.muzzleFlare);
  }

  public show(start: THREE.Vector3, end: THREE.Vector3, pulseTime: number, hitting: boolean): void {
    const length = Math.max(0.2, start.distanceTo(end));
    const pulse = 1 + Math.sin(pulseTime * 42) * 0.16;

    this.group.position.copy(start);
    this.group.lookAt(end);
    this.coreMesh.scale.set(pulse, pulse, length);
    this.sheathMesh.scale.set(pulse * 1.15, pulse * 1.15, length);
    this.group.visible = true;

    this.muzzleFlare.position.copy(start);
    this.muzzleFlare.scale.setScalar(0.42 + Math.sin(pulseTime * 50) * 0.08);
    this.muzzleFlare.visible = true;

    this.impactFlare.position.copy(end);
    this.impactFlare.scale.setScalar(hitting ? 1.55 + Math.sin(pulseTime * 60) * 0.3 : 0.7);
    this.impactFlare.visible = true;
  }

  public hide(): void {
    this.group.visible = false;
    this.impactFlare.visible = false;
    this.muzzleFlare.visible = false;
  }

  public dispose(): void {
    this.group.parent?.remove(this.group);
    this.impactFlare.parent?.remove(this.impactFlare);
    this.muzzleFlare.parent?.remove(this.muzzleFlare);
    this.coreGeo.dispose();
    this.sheathGeo.dispose();
    this.coreMat.dispose();
    this.sheathMat.dispose();
    this.impactMat.dispose();
    this.muzzleMat.dispose();
  }
}

export class EnergyShieldVisual {
  public readonly mesh: THREE.Mesh;
  private readonly geo: THREE.SphereGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private deflectFlash = 0;

  constructor(camera: THREE.PerspectiveCamera, assets: SharedEntityAssets) {
    this.geo = new THREE.SphereGeometry(0.95, 24, 16, -Math.PI * 0.34, Math.PI * 0.68, Math.PI * 0.3, Math.PI * 0.4);
    this.mat = new THREE.MeshBasicMaterial({
      map: assets.hexShieldTex,
      color: 0x00f0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.position.set(0, -0.08, -0.25);
    this.mesh.rotation.y = Math.PI / 2;
    this.mesh.visible = false;
    this.mesh.renderOrder = 10;
    camera.add(this.mesh);
  }

  public triggerDeflectFlash(): void {
    this.deflectFlash = 1;
  }

  public update(active: boolean, dt: number, elapsed: number): void {
    if (this.deflectFlash > 0) {
      this.deflectFlash = Math.max(0, this.deflectFlash - dt * 4.5);
    }

    const targetOpacity = active ? 0.56 + Math.sin(elapsed * 8) * 0.08 + this.deflectFlash * 0.38 : 0;
    const current = this.mat.opacity;
    this.mat.opacity = THREE.MathUtils.damp(current, targetOpacity, 16, dt);
    this.mesh.visible = this.mat.opacity > 0.02;

    if (this.deflectFlash > 0.05) {
      this.mat.color.setHex(0xd8ffff);
    } else {
      this.mat.color.setHex(0x00f0ff);
    }
  }

  public dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
  }
}

export function createMultiplierPickup(
  origin: THREE.Vector3,
  value: number,
  assets: SharedEntityAssets
): PickupEntity {
  const group = new THREE.Group();

  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: new THREE.Color(0x00f0ff),
    emissiveIntensity: 1.4,
    roughness: 0.12,
    metalness: 0.3,
  });
  const core = new THREE.Mesh(assets.pickupCoreGeo, coreMat);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.85,
  });
  const ring = new THREE.Mesh(assets.pickupRingGeo, ringMat);
  const glowMat = new THREE.SpriteMaterial({
    map: assets.cyanGlow,
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glow = new THREE.Sprite(glowMat);
  glow.scale.setScalar(1.0);

  group.add(core, ring, glow);
  group.position.copy(origin);

  return {
    active: true,
    mesh: group,
    position: origin.clone(),
    velocity: new THREE.Vector3(
      (Math.random() - 0.5) * 1.4,
      1.6 + Math.random() * 0.8,
      (Math.random() - 0.5) * 1.4
    ),
    life: 0,
    value,
    phase: Math.random() * Math.PI * 2,
  };
}

export class RemotePlayerAvatar {
  public readonly group = new THREE.Group();
  public readonly targetPosition = new THREE.Vector3(0, 1.6, -4);
  public readonly targetQuaternion = new THREE.Quaternion();
  public health = 100;
  public score = 0;
  public shieldActive = false;
  public visible = false;
  public readonly hitRadius = 0.68;

  private readonly visorMat: THREE.MeshStandardMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;
  private readonly haloRing: THREE.Mesh;
  private readonly shieldMesh: THREE.Mesh;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly aimLine: THREE.Line;
  private readonly aimLineMat: THREE.LineBasicMaterial;
  private readonly coreMesh: THREE.Mesh;
  private readonly emitterTip: THREE.Sprite;
  private readonly emitterTipMat: THREE.SpriteMaterial;
  private hitFlashTimer = 0;
  private beamFlashTimer = 0;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, assets: SharedEntityAssets) {
    // Head / Helmet shell facing -Z (matches Three.js camera forward)
    const helmetGeo = new THREE.OctahedronGeometry(0.28, 1);
    const helmet = new THREE.Mesh(helmetGeo, assets.darkArmorMat);
    helmet.scale.set(0.95, 1.05, 1.08);
    this.group.add(helmet);
    this.disposables.push(helmetGeo);

    // Glowing holographic visor band across front face (-Z)
    const visorGeo = new THREE.BoxGeometry(0.46, 0.13, 0.16);
    this.visorMat = new THREE.MeshStandardMaterial({
      color: 0xff2a85,
      emissive: new THREE.Color(0xff2a85),
      emissiveIntensity: 2.1,
      roughness: 0.12,
      metalness: 0.25,
    });
    const visor = new THREE.Mesh(visorGeo, this.visorMat);
    visor.position.set(0, 0.03, -0.22);
    this.group.add(visor);
    this.disposables.push(visorGeo, this.visorMat);

    // Floating holographic torso diamond core beneath head
    const coreGeo = new THREE.OctahedronGeometry(0.24, 0);
    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0xff7a18,
      emissive: new THREE.Color(0xff7a18),
      emissiveIntensity: 1.65,
      roughness: 0.2,
      metalness: 0.4,
    });
    this.coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
    this.coreMesh.position.set(0, -0.58, 0);
    this.coreMesh.scale.set(1.0, 1.35, 0.72);
    this.group.add(this.coreMesh);
    this.disposables.push(coreGeo, this.coreMat);

    // Holographic shoulder halo ring
    const haloGeo = new THREE.TorusGeometry(0.44, 0.025, 8, 28);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xff2a85,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloRing = new THREE.Mesh(haloGeo, haloMat);
    this.haloRing.rotation.x = Math.PI / 2;
    this.haloRing.position.set(0, -0.34, 0);
    this.group.add(this.haloRing);
    this.disposables.push(haloGeo, haloMat);

    // Directional laser emitter arm extending toward aim direction (-Z)
    const emitterGeo = new THREE.CylinderGeometry(0.038, 0.055, 0.48, 8);
    emitterGeo.rotateX(Math.PI / 2);
    const emitter = new THREE.Mesh(emitterGeo, assets.trimMat);
    emitter.position.set(0.28, -0.26, -0.4);
    this.group.add(emitter);
    this.disposables.push(emitterGeo);

    this.emitterTipMat = new THREE.SpriteMaterial({
      map: assets.magentaGlow,
      color: 0xff2a85,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emitterTip = new THREE.Sprite(this.emitterTipMat);
    this.emitterTip.position.set(0.28, -0.26, -0.66);
    this.emitterTip.scale.setScalar(0.35);
    this.group.add(this.emitterTip);
    this.disposables.push(this.emitterTipMat);

    // Subtle additive aim sightline showing where opponent is pointing
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.28, -0.26, -0.66),
      new THREE.Vector3(0, -0.1, -9.0),
    ]);
    this.aimLineMat = new THREE.LineBasicMaterial({
      color: 0xff2a85,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
    });
    this.aimLine = new THREE.Line(lineGeo, this.aimLineMat);
    this.group.add(this.aimLine);
    this.disposables.push(lineGeo, this.aimLineMat);

    // Soft glowing aura sprite
    const auraMat = new THREE.SpriteMaterial({
      map: assets.magentaGlow,
      color: 0xff2a85,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const aura = new THREE.Sprite(auraMat);
    aura.position.set(0, -0.24, 0);
    aura.scale.setScalar(1.9);
    this.group.add(aura);
    this.disposables.push(auraMat);

    // Translucent hex energy shield dome in front of avatar (-Z)
    const shieldGeo = new THREE.SphereGeometry(
      0.86,
      20,
      14,
      -Math.PI * 0.36,
      Math.PI * 0.72,
      Math.PI * 0.25,
      Math.PI * 0.5
    );
    this.shieldMat = new THREE.MeshBasicMaterial({
      map: assets.hexShieldTex,
      color: 0x00f0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldMesh.rotation.y = Math.PI / 2;
    this.shieldMesh.position.set(0, -0.22, -0.15);
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);
    this.disposables.push(shieldGeo, this.shieldMat);

    this.group.visible = false;
    scene.add(this.group);
  }

  public setAccentMode(isCoop: boolean): void {
    const color = isCoop ? 0x00f0ff : 0xff2a85;
    this.visorMat.color.setHex(color);
    this.visorMat.emissive.setHex(color);
    this.aimLineMat.color.setHex(color);
    this.emitterTipMat.color.setHex(color);
    this.coreMat.color.setHex(isCoop ? 0x38f2ff : 0xff7a18);
    this.coreMat.emissive.setHex(isCoop ? 0x00f0ff : 0xff7a18);
  }

  public applyNetworkState(
    pos: [number, number, number],
    rot: [number, number, number, number],
    health: number,
    shieldActive: boolean,
    score: number
  ): void {
    this.targetPosition.set(pos[0], pos[1], pos[2]);
    this.targetQuaternion.set(rot[0], rot[1], rot[2], rot[3]).normalize();
    this.health = health;
    this.shieldActive = shieldActive;
    this.score = score;

    if (!this.visible) {
      this.group.position.copy(this.targetPosition);
      this.group.quaternion.copy(this.targetQuaternion);
      this.setVisible(true);
    }
  }

  public setVisible(show: boolean): void {
    this.visible = show;
    this.group.visible = show;
  }

  public triggerHitFlash(): void {
    this.hitFlashTimer = 0.14;
  }

  public triggerBeamFlash(): void {
    this.beamFlashTimer = 0.16;
  }

  public update(dt: number, elapsed: number): void {
    if (!this.visible) return;

    // Smooth lerp/slerp interpolation between 20 Hz network updates
    const posAlpha = 1 - Math.exp(-16 * dt);
    const rotAlpha = 1 - Math.exp(-18 * dt);
    this.group.position.lerp(this.targetPosition, posAlpha);
    this.group.quaternion.slerp(this.targetQuaternion, rotAlpha);

    this.haloRing.rotation.z += dt * 1.8;
    this.coreMesh.rotation.y += dt * 2.4;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      this.visorMat.emissiveIntensity = 4.2;
      this.coreMat.emissiveIntensity = 4.2;
      this.coreMesh.scale.set(1.18, 1.5, 0.85);
    } else {
      this.visorMat.emissiveIntensity = 2.0 + Math.sin(elapsed * 5) * 0.25;
      this.coreMat.emissiveIntensity = 1.65;
      this.coreMesh.scale.set(1.0, 1.35, 0.72);
    }

    if (this.beamFlashTimer > 0) {
      this.beamFlashTimer -= dt;
      this.aimLineMat.opacity = 0.92;
      this.emitterTip.scale.setScalar(0.85);
    } else {
      this.aimLineMat.opacity = 0.28;
      this.emitterTip.scale.setScalar(0.32);
    }

    const targetShieldOpacity = this.shieldActive ? 0.58 + Math.sin(elapsed * 9) * 0.08 : 0;
    this.shieldMat.opacity = THREE.MathUtils.damp(this.shieldMat.opacity, targetShieldOpacity, 14, dt);
    this.shieldMesh.visible = this.shieldMat.opacity > 0.02;
  }

  public dispose(): void {
    this.group.parent?.remove(this.group);
    for (const d of this.disposables) d.dispose();
  }
}
