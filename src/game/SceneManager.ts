import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type GameMode = 'simulator' | 'ar';
export type ARBackend = 'none' | 'webxr' | 'camera';

const _shakeOffset = new THREE.Vector3();
const _gyroZee = new THREE.Vector3(0, 0, 1);
const _gyroUp = new THREE.Vector3(0, 1, 0);
const _gyroEuler = new THREE.Euler();
const _gyroQ0 = new THREE.Quaternion();
const _gyroQ1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
const _gyroYawOffset = new THREE.Quaternion();

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class SceneManager {
  public readonly isSoftwareGl: boolean;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;

  private readonly simEnvironment: THREE.Group;
  private readonly arReticle: THREE.Group;
  private readonly dustPoints: THREE.Points;
  private readonly fog: THREE.FogExp2;
  private readonly simBgColor = new THREE.Color(0x050811);
  private readonly baseFov = 70;

  // WebXR hit-test state
  private xrSession: XRSession | null = null;
  private xrHitTestSource: XRHitTestSource | null = null;
  private xrHitTestRequested = false;
  private xrAnchorPlaced = false;
  public readonly arenaOrigin = new THREE.Vector3(0, 0, 0);

  // iOS / Universal Camera pass-through AR + Gyroscope state
  private arBackend: ARBackend = 'none';
  private cameraVideoEl: HTMLVideoElement | null = null;
  private cameraStream: MediaStream | null = null;
  private gyroActive = false;
  private gyroAllowed = false;
  private gyroHasData = false;
  private lastGyroAlpha = 0;
  private lastGyroBeta = 0;
  private lastGyroGamma = 0;
  private gyroBaseYawRad = 0;

  // Camera shake & recoil
  private shakeIntensity = 0;
  private fovImpulse = 0;

  private mode: GameMode = 'simulator';
  private contextLost = false;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];
  private pmremEnvTexture: THREE.Texture | null = null;

  public onContextLost?: () => void;
  public onContextRestored?: () => void;
  public onXRSessionEnd?: () => void;

  constructor(private readonly container: HTMLElement) {
    this.isSoftwareGl = detectSoftwareGl();

    this.scene = new THREE.Scene();
    this.scene.background = this.simBgColor;
    this.fog = new THREE.FogExp2(0x050811, 0.032);
    this.scene.fog = this.fog;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(this.baseFov, width / height, 0.1, 90);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, 1.6, 0);
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(this.simBgColor, 1);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');

    container.appendChild(this.renderer.domElement);

    // Studio environment reflections for metallic drone armor
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.pmremEnvTexture = envTarget.texture;
    this.scene.environment = this.pmremEnvTexture;
    pmremGenerator.dispose();

    // Lighting rig: warm key + cool hemisphere fill + magenta/cyan rim accents
    const hemiLight = new THREE.HemisphereLight(0x6bd4ff, 0x160f2b, 0.9);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe8cc, 1.6);
    keyLight.position.set(6, 12, 8);
    this.scene.add(keyLight);

    const rimCyan = new THREE.DirectionalLight(0x00f0ff, 1.25);
    rimCyan.position.set(-10, 5, -9);
    this.scene.add(rimCyan);

    const rimMagenta = new THREE.DirectionalLight(0xff2a85, 0.95);
    rimMagenta.position.set(10, 3, -8);
    this.scene.add(rimMagenta);

    // Simulator Mode cyberpunk room environment
    this.simEnvironment = this.buildSimulatorEnvironment();
    this.scene.add(this.simEnvironment);

    // Ambient floating data dust
    this.dustPoints = this.buildDustField();
    this.scene.add(this.dustPoints);

    // WebAR floor hit-test reticle
    this.arReticle = this.buildARReticle();
    this.arReticle.visible = false;
    this.scene.add(this.arReticle);

    // Handle context loss gracefully
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.onContextLost?.();
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.onContextRestored?.();
  };

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public getARBackend(): ARBackend {
    return this.arBackend;
  }

  public isGyroActive(): boolean {
    return this.gyroActive && this.gyroHasData;
  }

  public isIOSDevice(): boolean {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIpadOS =
      navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
    return /iPad|iPhone|iPod/i.test(ua) || isIpadOS;
  }

  public isCameraARSupported(): boolean {
    return Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  public async isARSupported(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('xr' in navigator) || !navigator.xr) {
      return false;
    }
    try {
      return await navigator.xr.isSessionSupported('immersive-ar');
    } catch {
      return false;
    }
  }

  /**
   * Must be invoked directly inside the user click/tap handler on iOS 13+
   * BEFORE any unrelated await breaks the transient gesture activation.
   */
  public requestMotionPermissionSync(): Promise<boolean> {
    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      return Promise.resolve(false);
    }
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri.requestPermission === 'function') {
      return devOri
        .requestPermission()
        .then((res) => {
          this.gyroAllowed = res === 'granted';
          return this.gyroAllowed;
        })
        .catch(() => {
          this.gyroAllowed = false;
          return false;
        });
    }
    this.gyroAllowed = true;
    return Promise.resolve(true);
  }

  private createGridTexture(primary: string, secondary: string, bg: string): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Minor sub-grid
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 1;
    const subStep = size / 8;
    for (let i = 1; i < 8; i++) {
      const p = i * subStep;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Major glowing grid border
    ctx.strokeStyle = primary;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, size - 4, size - 4);

    // Subtle corner brackets
    ctx.fillStyle = primary;
    const tick = 18;
    const w = 5;
    ctx.fillRect(0, 0, tick, w);
    ctx.fillRect(0, 0, w, tick);
    ctx.fillRect(size - tick, 0, tick, w);
    ctx.fillRect(size - w, 0, w, tick);
    ctx.fillRect(0, size - w, tick, w);
    ctx.fillRect(0, size - tick, w, tick);
    ctx.fillRect(size - tick, size - w, tick, w);
    ctx.fillRect(size - w, size - tick, w, tick);

    // Faint center crosshair dot
    ctx.fillStyle = 'rgba(0, 240, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 4, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.disposableTextures.push(tex);
    return tex;
  }

  private buildSimulatorEnvironment(): THREE.Group {
    const group = new THREE.Group();

    // Floor grid (sunken grid tiles with cyan glow accents)
    const floorTex = this.createGridTexture(
      'rgba(0, 240, 255, 0.58)',
      'rgba(32, 86, 165, 0.25)',
      '#060a16'
    );
    floorTex.repeat.set(16, 16);

    const floorGeo = new THREE.CircleGeometry(28, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.35,
      metalness: 0.7,
      emissive: new THREE.Color(0x041526),
      emissiveIntensity: 0.85,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    group.add(floor);
    this.disposableGeometries.push(floorGeo);
    this.disposableMaterials.push(floorMat);

    // Ceiling subtle magenta grid
    const ceilTex = this.createGridTexture(
      'rgba(255, 42, 133, 0.28)',
      'rgba(90, 24, 96, 0.16)',
      '#04060e'
    );
    ceilTex.repeat.set(12, 12);

    const ceilGeo = new THREE.CircleGeometry(28, 48);
    const ceilMat = new THREE.MeshStandardMaterial({
      map: ceilTex,
      roughness: 0.8,
      metalness: 0.2,
      emissive: new THREE.Color(0x16051c),
      emissiveIntensity: 0.5,
      side: THREE.BackSide,
    });
    const ceil = new THREE.Mesh(ceilGeo, ceilMat);
    ceil.rotation.x = -Math.PI / 2;
    ceil.position.y = 9.5;
    group.add(ceil);
    this.disposableGeometries.push(ceilGeo);
    this.disposableMaterials.push(ceilMat);

    // Concentric tactical arena rings on the floor (polygonOffset prevents Z-fighting)
    const ringGeoA = new THREE.RingGeometry(4.2, 4.3, 64);
    const ringMatCyan = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const innerRing = new THREE.Mesh(ringGeoA, ringMatCyan);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.01;
    group.add(innerRing);

    const ringGeoB = new THREE.RingGeometry(10.8, 10.95, 64);
    const ringMatMag = new THREE.MeshBasicMaterial({
      color: 0xff2a85,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const outerRing = new THREE.Mesh(ringGeoB, ringMatMag);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.012;
    group.add(outerRing);

    this.disposableGeometries.push(ringGeoA, ringGeoB);
    this.disposableMaterials.push(ringMatCyan, ringMatMag);

    // 8 Architectural cyberpunk pylons framing the room perimeter
    const pylonBodyGeo = new THREE.BoxGeometry(0.9, 9.5, 0.9);
    const pylonBaseGeo = new THREE.CylinderGeometry(0.95, 1.15, 0.55, 6);
    const pylonStripGeo = new THREE.BoxGeometry(0.12, 8.6, 0.12);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x10182b,
      roughness: 0.4,
      metalness: 0.8,
    });
    const pylonCapMat = new THREE.MeshStandardMaterial({
      color: 0x1d263e,
      roughness: 0.65,
      metalness: 0.45,
    });
    const cyanStripMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    const magentaStripMat = new THREE.MeshBasicMaterial({ color: 0xff2a85 });
    const orangeStripMat = new THREE.MeshBasicMaterial({ color: 0xff7a18 });

    this.disposableGeometries.push(pylonBodyGeo, pylonBaseGeo, pylonStripGeo);
    this.disposableMaterials.push(pylonMat, pylonCapMat, cyanStripMat, magentaStripMat, orangeStripMat);

    const radius = 14.5;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const pylon = new THREE.Group();
      pylon.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      pylon.lookAt(0, 0, 0);

      const shaft = new THREE.Mesh(pylonBodyGeo, pylonMat);
      shaft.position.y = 4.75;
      pylon.add(shaft);

      const base = new THREE.Mesh(pylonBaseGeo, pylonCapMat);
      base.position.y = 0.275;
      pylon.add(base);

      const stripMat = i % 2 === 0 ? cyanStripMat : i % 4 === 1 ? magentaStripMat : orangeStripMat;
      const strip = new THREE.Mesh(pylonStripGeo, stripMat);
      strip.position.set(0, 4.75, 0.46);
      pylon.add(strip);

      group.add(pylon);
    }

    // Overhead halo ring uniting the room visually
    const haloGeo = new THREE.TorusGeometry(14.5, 0.09, 8, 64);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.55,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 9.0;
    group.add(halo);
    this.disposableGeometries.push(haloGeo);
    this.disposableMaterials.push(haloMat);

    return group;
  }

  private buildDustField(): THREE.Points {
    const count = 220;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0x00f0ff),
      new THREE.Color(0xff2a85),
      new THREE.Color(0xff7a18),
    ];

    for (let i = 0; i < count; i++) {
      const r = 3.5 + Math.random() * 14;
      const theta = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = 0.6 + Math.random() * 7.8;
      positions[i * 3 + 2] = Math.sin(theta) * r;

      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.08,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.disposableGeometries.push(geo);
    this.disposableMaterials.push(mat);

    return new THREE.Points(geo, mat);
  }

  private buildARReticle(): THREE.Group {
    const group = new THREE.Group();
    const outerGeo = new THREE.RingGeometry(0.18, 0.22, 32);
    const innerGeo = new THREE.CircleGeometry(0.035, 16);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const outer = new THREE.Mesh(outerGeo, mat);
    outer.rotation.x = -Math.PI / 2;
    const inner = new THREE.Mesh(innerGeo, mat);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.002;
    group.add(outer, inner);

    this.disposableGeometries.push(outerGeo, innerGeo);
    this.disposableMaterials.push(mat);
    return group;
  }

  private handleDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    if (!this.gyroHasData) {
      this.gyroHasData = true;
      this.gyroBaseYawRad = THREE.MathUtils.degToRad(e.alpha);
    }
    this.lastGyroAlpha = e.alpha;
    this.lastGyroBeta = e.beta;
    this.lastGyroGamma = e.gamma;
  };

  public recenterGyro(): void {
    if (this.gyroHasData) {
      this.gyroBaseYawRad = THREE.MathUtils.degToRad(this.lastGyroAlpha);
    }
  }

  public applyGyroToCamera(): boolean {
    if (this.arBackend !== 'camera' || !this.gyroActive || !this.gyroHasData) {
      return false;
    }
    const alpha = THREE.MathUtils.degToRad(this.lastGyroAlpha);
    const beta = THREE.MathUtils.degToRad(this.lastGyroBeta);
    const gamma = THREE.MathUtils.degToRad(this.lastGyroGamma);

    // W3C Screen Orientation angle (supports portrait & landscape on iPhone/iPad)
    const screenAngleDeg =
      typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : Number((window as unknown as { orientation?: number }).orientation || 0);
    const orient = THREE.MathUtils.degToRad(screenAngleDeg);

    _gyroEuler.set(beta, alpha, -gamma, 'YXZ');
    this.camera.quaternion.setFromEuler(_gyroEuler);
    this.camera.quaternion.multiply(_gyroQ1);
    this.camera.quaternion.multiply(_gyroQ0.setFromAxisAngle(_gyroZee, -orient));

    // Align initial facing direction to -Z so drones spawn right in front of player
    _gyroYawOffset.setFromAxisAngle(_gyroUp, -this.gyroBaseYawRad);
    this.camera.quaternion.premultiply(_gyroYawOffset);
    this.camera.position.set(0, 1.6, 0);
    this.camera.updateMatrixWorld();
    return true;
  }

  private enableTransparentARScene(): void {
    this.simEnvironment.visible = false;
    this.dustPoints.visible = true;
    this.scene.background = null;
    this.scene.fog = null;
    this.renderer.setClearColor(0x000000, 0);
    document.body.classList.add('ar-active');
  }

  public async enterARMode(
    domOverlayRoot: HTMLElement,
    motionPermissionPromise?: Promise<boolean>
  ): Promise<{ ok: boolean; backend: ARBackend; error?: string }> {
    const xrSupported = await this.isARSupported();

    // 1. Native WebXR (Android Chrome w/ ARCore)
    if (xrSupported && navigator.xr) {
      try {
        const sessionInit: XRSessionInit = {
          requiredFeatures: ['local-floor'],
          optionalFeatures: ['hit-test', 'dom-overlay'],
          domOverlay: { root: domOverlayRoot },
        } as XRSessionInit;

        const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
        this.xrSession = session;
        this.mode = 'ar';
        this.arBackend = 'webxr';
        this.xrHitTestRequested = false;
        this.xrHitTestSource = null;
        this.xrAnchorPlaced = false;
        this.arenaOrigin.set(0, 0, 0);
        this.enableTransparentARScene();

        session.addEventListener('end', () => {
          this.exitARCleanup();
          this.onXRSessionEnd?.();
        });

        await this.renderer.xr.setSession(session);
        return { ok: true, backend: 'webxr' };
      } catch {
        // Fall through to Camera AR pass-through below
      }
    }

    // 2. Universal / iOS Safari Camera AR pass-through + Gyroscope aiming
    if (this.isCameraARSupported()) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        this.cameraStream = stream;
        if (!this.cameraVideoEl) {
          const video = document.createElement('video');
          video.className = 'lw-camera-video';
          video.playsInline = true;
          video.setAttribute('playsinline', '');
          video.setAttribute('webkit-playsinline', '');
          video.muted = true;
          video.setAttribute('muted', '');
          video.autoplay = true;
          this.container.insertBefore(video, this.renderer.domElement);
          this.cameraVideoEl = video;
        }
        this.cameraVideoEl.srcObject = stream;
        await this.cameraVideoEl.play().catch(() => {});

        // Resolve gyroscope permission (requested synchronously on tap for iOS 13+)
        const gyroOk = motionPermissionPromise
          ? await motionPermissionPromise
          : this.gyroAllowed;

        this.gyroHasData = false;
        this.gyroActive = gyroOk;
        if (gyroOk) {
          window.addEventListener('deviceorientation', this.handleDeviceOrientation, true);
        }

        this.mode = 'ar';
        this.arBackend = 'camera';
        this.arenaOrigin.set(0, 0, 0);
        this.enableTransparentARScene();
        this.camera.position.set(0, 1.6, 0);
        return { ok: true, backend: 'camera' };
      } catch (err) {
        this.exitARCleanup();
        const message =
          err instanceof Error
            ? `Camera access denied (${err.message}). Playing Simulator Mode.`
            : 'Camera access unavailable. Playing Simulator Mode.';
        return { ok: false, backend: 'none', error: message };
      }
    }

    return {
      ok: false,
      backend: 'none',
      error: 'AR camera is unavailable on this browser. Launching Simulator Mode instead.',
    };
  }

  public async exitARMode(): Promise<void> {
    if (this.xrSession) {
      try {
        await this.xrSession.end();
      } catch {
        this.exitARCleanup();
      }
    } else {
      this.exitARCleanup();
    }
  }

  private exitARCleanup(): void {
    this.xrSession = null;
    this.xrHitTestSource = null;
    this.xrHitTestRequested = false;
    this.arReticle.visible = false;

    if (this.gyroActive) {
      window.removeEventListener('deviceorientation', this.handleDeviceOrientation, true);
      this.gyroActive = false;
      this.gyroHasData = false;
    }

    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach((track) => track.stop());
      this.cameraStream = null;
    }
    if (this.cameraVideoEl) {
      this.cameraVideoEl.pause();
      this.cameraVideoEl.srcObject = null;
      this.cameraVideoEl.parentNode?.removeChild(this.cameraVideoEl);
      this.cameraVideoEl = null;
    }

    this.arBackend = 'none';
    this.mode = 'simulator';

    this.simEnvironment.visible = true;
    this.dustPoints.visible = true;
    this.scene.background = this.simBgColor;
    this.scene.fog = this.fog;
    this.renderer.setClearColor(this.simBgColor, 1);
    document.body.classList.remove('ar-active');
    this.camera.position.set(0, 1.6, 0);
    this.camera.rotation.set(0, 0, 0);
  }

  public placeARAnchorAtReticle(): boolean {
    if (this.mode !== 'ar' || !this.arReticle.visible) return false;
    this.arenaOrigin.copy(this.arReticle.position);
    this.xrAnchorPlaced = true;
    this.arReticle.visible = false;
    return true;
  }

  public updateARHitTest(frame: XRFrame | undefined): void {
    if (this.mode !== 'ar' || !frame || !this.xrSession || this.xrAnchorPlaced) {
      this.arReticle.visible = false;
      return;
    }

    const referenceSpace = this.renderer.xr.getReferenceSpace();
    if (!referenceSpace) return;

    if (!this.xrHitTestRequested) {
      this.xrHitTestRequested = true;
      this.xrSession.requestReferenceSpace('viewer').then((viewerSpace) => {
        if (!this.xrSession || !this.xrSession.requestHitTestSource) return;
        const req = this.xrSession.requestHitTestSource({ space: viewerSpace });
        if (!req) return;
        req
          .then((source) => {
            this.xrHitTestSource = source ?? null;
          })
          .catch(() => {
            this.xrHitTestSource = null;
          });
      }).catch(() => {});
    }

    if (this.xrHitTestSource) {
      const results = frame.getHitTestResults(this.xrHitTestSource);
      if (results.length > 0) {
        const pose = results[0].getPose(referenceSpace);
        if (pose) {
          this.arReticle.visible = true;
          this.arReticle.position.set(
            pose.transform.position.x,
            pose.transform.position.y,
            pose.transform.position.z
          );
          return;
        }
      }
    }
    this.arReticle.visible = false;
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(0.45, this.shakeIntensity + amount);
  }

  public addFovImpulse(deltaFov: number): void {
    this.fovImpulse = Math.min(8, Math.max(-4, this.fovImpulse + deltaFov));
  }

  public updateVisualEffects(dt: number, elapsed: number): void {
    // Slow ambient rotation on floating dust field
    this.dustPoints.rotation.y = elapsed * 0.03;

    // Decay shake & FOV punch
    if (this.shakeIntensity > 0.001) {
      this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 12, dt);
    } else {
      this.shakeIntensity = 0;
    }

    if (Math.abs(this.fovImpulse) > 0.01) {
      this.fovImpulse = THREE.MathUtils.damp(this.fovImpulse, 0, 10, dt);
    } else {
      this.fovImpulse = 0;
    }

    if (this.mode === 'simulator') {
      const targetFov = this.baseFov + this.fovImpulse;
      if (Math.abs(this.camera.fov - targetFov) > 0.02) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
    }
  }

  public getShakeOffset(): THREE.Vector3 {
    if (this.shakeIntensity <= 0.001 || this.mode === 'ar') {
      _shakeOffset.set(0, 0, 0);
      return _shakeOffset;
    }
    const mag = this.shakeIntensity * 0.14;
    _shakeOffset.set(
      (Math.random() * 2 - 1) * mag,
      (Math.random() * 2 - 1) * mag,
      0
    );
    return _shakeOffset;
  }

  public resize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  public render(): void {
    if (this.contextLost) return;
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.exitARMode().catch(() => {});
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    for (const g of this.disposableGeometries) g.dispose();
    for (const m of this.disposableMaterials) m.dispose();
    for (const t of this.disposableTextures) t.dispose();
    this.pmremEnvTexture?.dispose();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
