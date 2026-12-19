import * as THREE from 'three';
import { AudioEngine } from './AudioEngine';
import {
  ChargedBeamVisual,
  createDroneEntity,
  createMultiplierPickup,
  DroneEntity,
  DroneType,
  EnergyShieldVisual,
  ParticlePool,
  PickupEntity,
  ProjectilePool,
  RemotePlayerAvatar,
  SharedEntityAssets,
} from './Entities';
import { HUD, HudScreenState, ThreatIndicatorData } from './HUD';
import {
  ConnectionStatus,
  MatchSubMode,
  NetworkManager,
  NetworkPacket,
  SerializedDroneSpawn,
} from './NetworkManager';
import { SceneManager } from './SceneManager';

// Pre-allocated math helpers to avoid GC inside the render loop
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camQuat = new THREE.Quaternion();
const _muzzlePos = new THREE.Vector3();
const _beamEnd = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _segDir = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _moveVec = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _lookMat = new THREE.Matrix4();
const _playerForwardXZ = new THREE.Vector3();
const _netOrigin = new THREE.Vector3();
const _netDir = new THREE.Vector3();

const HIGH_SCORE_KEY = 'lightwars_highscore';

function pointToSegmentDistSq(
  point: THREE.Vector3,
  segA: THREE.Vector3,
  segB: THREE.Vector3
): number {
  _segDir.subVectors(segB, segA);
  const lenSq = _segDir.lengthSq();
  if (lenSq < 1e-6) {
    return point.distanceToSquared(segA);
  }
  _toTarget.subVectors(point, segA);
  const t = Math.max(0, Math.min(1, _toTarget.dot(_segDir) / lenSq));
  _closest.copy(segA).addScaledVector(_segDir, t);
  return point.distanceToSquared(_closest);
}

function raySphereHit(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  center: THREE.Vector3,
  radius: number,
  maxDist: number
): number | null {
  _toTarget.subVectors(center, rayOrigin);
  const proj = _toTarget.dot(rayDir);
  if (proj < 0 || proj > maxDist) return null;
  const perpSq = _toTarget.lengthSq() - proj * proj;
  const rSq = radius * radius;
  if (perpSq > rSq) return null;
  const thc = Math.sqrt(rSq - perpSq);
  const tHit = Math.max(0, proj - thc);
  return tHit <= maxDist ? tHit : null;
}

export class GameEngine {
  private readonly sceneManager: SceneManager;
  private readonly audio: AudioEngine;
  private readonly hud: HUD;
  private readonly assets: SharedEntityAssets;
  private readonly projectiles: ProjectilePool;
  private readonly particles: ParticlePool;
  private readonly beamVisual: ChargedBeamVisual;
  private readonly shieldVisual: EnergyShieldVisual;
  private readonly remoteAvatar: RemotePlayerAvatar;
  private readonly network: NetworkManager;

  private drones: DroneEntity[] = [];
  private pickups: PickupEntity[] = [];

  private screenState: HudScreenState = 'title';
  private wave = 1;
  private score = 0;
  private highScore = 0;
  private multiplier = 1;
  private multiplierTimer = 0;
  private kills = 0;
  private deflections = 0;

  // Multiplayer state
  private isMultiplayer = false;
  private mpSubMode: MatchSubMode = 'duel';
  private stateSendAccum = 0;
  private beamNetAccum = 0;
  private hitEventSeq = 1;
  private lastWinnerId: string | null = null;
  private wonLastMatch: boolean | null = null;
  private awaitingRematch = false;

  // Player combat stats
  private readonly maxHp = 100;
  private hp = 100;
  private readonly maxEnergy = 100;
  private energy = 100;
  private beamActive = false;
  private beamDamageAccum = 0;
  private fireCooldown = 0;
  private waveTransitionTimer = 0;
  private hitstopTimer = 0;

  // Energy Shield
  private shieldActive = false;
  private shieldTimer = 0;
  private shieldCooldown = 0;
  private readonly shieldDuration = 2.2;
  private readonly shieldCooldownMax = 4.2;
  private shieldBufferTimer = 0;

  // Simulator camera look / movement
  private yaw = 0;
  private pitch = 0;
  private readonly playerPos = new THREE.Vector3(0, 1.6, 0);
  private readonly heldKeys = new Set<string>();
  private fireHeld = false;
  private beamHeld = false;
  private touchFireHeld = false;
  private touchBeamHeld = false;
  private isDraggingLook = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownTime = 0;
  private pointerDragDistance = 0;

  // Loop & timing
  private rafId = 0;
  private timeoutId = 0;
  private lastFrameMs = 0;
  private elapsed = 0;
  private disposed = false;
  private usingXR = false;
  private threatsBuffer: ThreatIndicatorData[] = [];

  constructor(container: HTMLElement) {
    this.highScore = this.loadHighScore();
    this.audio = new AudioEngine();
    this.sceneManager = new SceneManager(container);
    this.assets = new SharedEntityAssets();
    this.projectiles = new ProjectilePool(this.sceneManager.scene, this.assets, 110);
    this.particles = new ParticlePool(this.sceneManager.scene, this.assets, 280, 20);
    this.beamVisual = new ChargedBeamVisual(this.sceneManager.scene, this.assets);
    this.shieldVisual = new EnergyShieldVisual(this.sceneManager.camera, this.assets);
    this.remoteAvatar = new RemotePlayerAvatar(this.sceneManager.scene, this.assets);

    this.network = new NetworkManager({
      onStatusChange: (status, msg) => this.handleNetworkStatus(status, msg),
      onPacket: (packet) => this.handleNetworkPacket(packet),
      onPingUpdate: () => {
        if (this.screenState === 'playing') this.pushHudStats();
      },
      onPeerConnected: () => {
        this.audio.playWaveClear();
        this.hud.setLobbyStatus(
          'connected',
          this.network.isHost()
            ? 'Opponent connected! Launch the match whenever you are ready.'
            : 'Connected! Waiting for host to launch the match...',
          this.network.isHost()
        );
      },
      onPeerDisconnected: () => {
        this.remoteAvatar.setVisible(false);
        this.hud.setLobbyStatus('disconnected', 'Opponent disconnected.', this.network.isHost());
        if (this.screenState === 'playing') {
          this.pushHudStats();
        }
      },
    });

    this.hud = new HUD(container, {
      onStartSimulator: () => this.startSoloGame(false),
      onStartAR: () => this.startSoloGame(true),
      onOpenLobby: (tab) => this.openLobby(tab),
      onCloseLobby: () => this.closeLobby(),
      onLobbySubModeChange: (subMode) => {
        this.mpSubMode = subMode;
        this.network.subMode = subMode;
      },
      onHostGame: (transport, subMode) => this.handleHostGame(transport, subMode),
      onJoinGame: (code, transport) => this.handleJoinGame(code, transport),
      onScanBluetooth: () => this.handleBluetoothScan(),
      onStartHostedMatch: (useAR) => this.launchHostedMultiplayerMatch(useAR),
      onReconnect: () => this.network.reconnect(),
      onDisconnectMP: () => this.disconnectAndReturnToTitle(),
      onCopyInviteLink: () => this.copyInviteLink(),
      onPause: () => this.pauseGame(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.restartGame(),
      onRematch: () => this.requestRematch(),
      onMainMenu: () => this.returnToTitle(),
      onToggleMute: () => {
        this.audio.unlock();
        this.audio.toggleMute();
        this.pushHudStats();
      },
      onTouchFireStart: () => {
        this.audio.unlock();
        this.touchFireHeld = true;
      },
      onTouchFireEnd: () => {
        this.touchFireHeld = false;
      },
      onTouchBeamStart: () => {
        this.audio.unlock();
        this.touchBeamHeld = true;
      },
      onTouchBeamEnd: () => {
        this.touchBeamHeld = false;
      },
      onTouchShield: () => {
        this.audio.unlock();
        this.requestShield();
      },
      onRecenterAR: () => {
        this.sceneManager.recenterGyro();
      },
    });

    this.sceneManager.onXRSessionEnd = () => {
      this.usingXR = false;
      this.sceneManager.renderer.setAnimationLoop(null);
      this.hud.setARAnchorBanner(false);
      if (this.screenState === 'playing' || this.screenState === 'paused') {
        this.returnToTitle();
      }
      this.scheduleNextFrame();
    };

    this.sceneManager.onContextLost = () => {
      if (this.screenState === 'playing') {
        this.pauseGame();
      }
    };

    this.bindInputEvents();
    this.checkARAndBluetoothSupport();
    this.setupTitleShowcase();
    this.hud.setScreen('title', this.highScore);
    this.checkUrlInviteParams();

    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  private async checkARAndBluetoothSupport(): Promise<void> {
    const supported = await this.sceneManager.isARSupported();
    this.hud.setARSupportStatus(
      supported,
      undefined,
      this.sceneManager.isCameraARSupported(),
      this.sceneManager.isIOSDevice()
    );
    this.hud.setBluetoothSupport(this.network.isBluetoothSupported());
  }

  private checkUrlInviteParams(): void {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    if (room && /^\d{4}$/.test(room)) {
      const isLocal = params.get('local') === '1';
      const modeParam = params.get('mode');
      if (modeParam === 'coop' || modeParam === 'duel') {
        this.mpSubMode = modeParam;
        this.hud.setSubMode(modeParam);
      }
      this.hud.setLobbyTab(isLocal ? 'local' : 'online');
      this.hud.prefillJoinCode(room);
      this.openLobby(isLocal ? 'local' : 'online');
      this.hud.setLobbyStatus('idle', `Invite loaded for room ${room}. Tap Connect to join.`, false);
    }
  }

  private loadHighScore(): number {
    try {
      const raw = window.localStorage.getItem(HIGH_SCORE_KEY);
      const parsed = raw ? parseInt(raw, 10) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  private saveHighScore(val: number): void {
    try {
      window.localStorage.setItem(HIGH_SCORE_KEY, String(val));
    } catch {
      // Ignore storage errors
    }
  }

  // ---- Multiplayer Lobby Handlers ----

  private openLobby(tab: 'local' | 'online'): void {
    this.audio.unlock();
    this.screenState = 'lobby';
    this.hud.setLobbyTab(tab);
    this.hud.setSubMode(this.mpSubMode);
    this.hud.setScreen('lobby', this.highScore);
  }

  private closeLobby(): void {
    this.network.disconnect();
    this.isMultiplayer = false;
    this.remoteAvatar.setVisible(false);
    this.hud.setLobbyHostCode('', '', false);
    this.hud.setLobbyStatus('idle', 'Choose Host or Join to start.', false);
    this.screenState = 'title';
    this.hud.setScreen('title', this.highScore);
  }

  private handleNetworkStatus(status: ConnectionStatus, msg?: string): void {
    this.hud.setLobbyStatus(status, msg || status, this.network.isHost());
  }

  private async handleHostGame(transport: 'LOCAL' | 'ONLINE', subMode: MatchSubMode): Promise<void> {
    this.audio.unlock();
    this.mpSubMode = subMode;
    this.hud.setLobbyHostCode('', '', false);
    try {
      const code = await this.network.hostRoom(transport, subMode);
      const inviteUrl = this.network.getInviteUrl();
      this.hud.setLobbyHostCode(code, inviteUrl, true);
    } catch {
      // Status message already shown via callback
    }
  }

  private async handleJoinGame(code: string, transport: 'LOCAL' | 'ONLINE'): Promise<void> {
    this.audio.unlock();
    try {
      await this.network.joinRoom(code, transport);
    } catch {
      // Status message already shown via callback
    }
  }

  private async handleBluetoothScan(): Promise<void> {
    this.audio.unlock();
    await this.network.connectBluetooth();
  }

  private async copyInviteLink(): Promise<boolean> {
    const url = this.network.getInviteUrl();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {
      // Fall through to legacy execCommand copy for iOS Safari / restricted contexts
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, url.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  private async launchHostedMultiplayerMatch(useAR: boolean): Promise<void> {
    if (!this.network.isConnected() || !this.network.isHost()) return;
    // Trigger iOS 13+ Motion permission synchronously before any await
    const motionPromise = useAR ? this.sceneManager.requestMotionPermissionSync() : undefined;
    const seed = Math.floor(Math.random() * 100000);
    this.network.send(
      {
        type: 'MATCH_START',
        subMode: this.mpSubMode,
        seed,
        timestamp: Date.now(),
      },
      true
    );
    await this.beginMultiplayerMatch(this.mpSubMode, useAR, motionPromise);
  }

  private async beginMultiplayerMatch(
    subMode: MatchSubMode,
    useAR: boolean,
    motionPromise?: Promise<boolean>
  ): Promise<void> {
    this.isMultiplayer = true;
    this.mpSubMode = subMode;
    this.awaitingRematch = false;
    this.lastWinnerId = null;
    this.wonLastMatch = null;
    this.remoteAvatar.health = 100;
    this.remoteAvatar.score = 0;
    this.remoteAvatar.setAccentMode(subMode === 'coop');
    this.remoteAvatar.setVisible(true);

    if (useAR) {
      const permPromise = motionPromise ?? this.sceneManager.requestMotionPermissionSync();
      const res = await this.sceneManager.enterARMode(this.hud.root, permPromise);
      if (res.ok) {
        if (res.backend === 'webxr') {
          this.usingXR = true;
          this.hud.setARAnchorBanner(true);
          cancelAnimationFrame(this.rafId);
          window.clearTimeout(this.timeoutId);
          this.lastFrameMs = performance.now();
          this.sceneManager.renderer.setAnimationLoop((ts, frame) => this.tick(ts, frame));
        } else {
          // Camera pass-through AR (iOS Safari / fallback) keeps the standard rAF loop running
          this.usingXR = false;
          this.hud.setARAnchorBanner(false);
        }
      } else {
        this.hud.setARSupportStatus(
          false,
          res.error,
          this.sceneManager.isCameraARSupported(),
          this.sceneManager.isIOSDevice()
        );
      }
    }

    this.clearCombatEntities();
    this.resetPlayerAndScore();

    // Position players facing each other cleanly in Simulator Mode
    if (this.sceneManager.getMode() === 'simulator') {
      if (subMode === 'duel') {
        if (this.network.isHost()) {
          this.playerPos.set(0, 1.6, 4.4);
          this.yaw = 0; // looking toward -Z
          this.remoteAvatar.targetPosition.set(0, 1.6, -4.4);
        } else {
          this.playerPos.set(0, 1.6, -4.4);
          this.yaw = Math.PI; // looking toward +Z
          this.remoteAvatar.targetPosition.set(0, 1.6, 4.4);
        }
      } else {
        // Co-op side-by-side
        this.playerPos.set(this.network.isHost() ? -1.4 : 1.4, 1.6, 0);
        this.yaw = 0;
        this.remoteAvatar.targetPosition.set(this.network.isHost() ? 1.4 : -1.4, 1.6, 0);
      }
      this.remoteAvatar.group.position.copy(this.remoteAvatar.targetPosition);
    }

    this.screenState = 'playing';
    this.hud.setScreen('playing', this.highScore);
    this.hud.triggerBannerText(subMode === 'duel' ? '1v1 DUEL' : 'CO-OP WAVE 1');
    this.audio.playWaveClear();

    if (subMode === 'coop' && this.network.isHost()) {
      this.spawnWave(1);
    }

    this.sendLocalPlayerState();
    this.pushHudStats();
  }

  private requestRematch(): void {
    if (!this.isMultiplayer || !this.network.isConnected()) {
      this.restartGame();
      return;
    }
    this.network.send({ type: 'REMATCH', senderId: this.network.localId }, true);
    this.awaitingRematch = true;
    if (this.network.isHost()) {
      this.launchHostedMultiplayerMatch(this.sceneManager.getMode() === 'ar');
    } else {
      this.hud.triggerBannerText('REMATCH REQUESTED');
    }
  }

  private disconnectAndReturnToTitle(): void {
    this.network.disconnect();
    this.isMultiplayer = false;
    this.remoteAvatar.setVisible(false);
    this.returnToTitle();
  }

  // ---- Incoming Packet Handling ----

  private handleNetworkPacket(packet: NetworkPacket): void {
    switch (packet.type) {
      case 'PLAYER_STATE': {
        this.remoteAvatar.applyNetworkState(
          packet.pos,
          packet.rot,
          packet.health,
          packet.shieldActive,
          packet.score
        );
        break;
      }

      case 'FIRE_BOLT': {
        this.remoteAvatar.triggerBeamFlash();
        _netOrigin.set(packet.origin[0], packet.origin[1], packet.origin[2]);
        _netDir.set(packet.dir[0], packet.dir[1], packet.dir[2]).normalize();
        if (packet.boltType === 'pulse') {
          const isDuel = this.mpSubMode === 'duel';
          this.projectiles.spawn(
            isDuel ? 'remote_duel' : 'remote_coop',
            _netOrigin,
            _netDir,
            packet.deflected ? 28 : 30,
            packet.deflected ? 26 : 16,
            isDuel ? 0xff2a85 : 0x45f5ff,
            1.8
          );
          if (this.screenState === 'playing') {
            this.audio.playEnemyFire();
          }
        } else {
          this.particles.emitBurst(_netOrigin, this.mpSubMode === 'duel' ? 0xff2a85 : 0x00f0ff, 5, 4.0, 0.85);
        }
        break;
      }

      case 'HIT_EVENT': {
        if (packet.targetId === this.network.localId && this.screenState === 'playing') {
          this.applyPlayerDamage(packet.damage, true);
        }
        break;
      }

      case 'WAVE_SYNC': {
        if (this.mpSubMode === 'coop' && !this.network.isHost()) {
          this.spawnWaveFromSync(packet.wave, packet.enemySpawns);
        }
        break;
      }

      case 'DRONE_HIT': {
        const d = this.drones.find((item) => item.id === packet.droneId);
        if (d) {
          d.hp -= packet.damage;
          d.hitFlashTimer = 0.08;
        }
        break;
      }

      case 'DRONE_DESTROY': {
        const d = this.drones.find((item) => item.id === packet.droneId);
        if (d) {
          this.destroyDroneLocal(d, packet.heavy, false);
        }
        break;
      }

      case 'MATCH_START': {
        this.mpSubMode = packet.subMode;
        const preferAR = this.hud.prefersARInLobby();
        this.beginMultiplayerMatch(packet.subMode, preferAR);
        break;
      }

      case 'MATCH_OVER': {
        if (this.screenState !== 'gameover') {
          this.lastWinnerId = packet.winnerId;
          this.wonLastMatch = packet.winnerId === this.network.localId;
          this.finishGameOver(true, packet.winnerId === this.network.localId ? packet.hostScore : undefined);
        }
        break;
      }

      case 'REMATCH': {
        if (this.network.isHost() && (this.screenState === 'gameover' || this.awaitingRematch)) {
          this.launchHostedMultiplayerMatch(this.sceneManager.getMode() === 'ar');
        }
        break;
      }
    }
  }

  private sendLocalPlayerState(): void {
    if (!this.isMultiplayer || !this.network.isConnected()) return;
    this.sceneManager.camera.getWorldPosition(_camPos);
    this.sceneManager.camera.getWorldQuaternion(_camQuat);

    this.network.send(
      {
        type: 'PLAYER_STATE',
        id: this.network.localId,
        pos: [
          Number(_camPos.x.toFixed(3)),
          Number(_camPos.y.toFixed(3)),
          Number(_camPos.z.toFixed(3)),
        ],
        rot: [
          Number(_camQuat.x.toFixed(3)),
          Number(_camQuat.y.toFixed(3)),
          Number(_camQuat.z.toFixed(3)),
          Number(_camQuat.w.toFixed(3)),
        ],
        health: Math.round(this.hp),
        shieldActive: this.shieldActive,
        score: this.score,
      },
      false
    );
  }

  // ---- Input Binding ----

  private bindInputEvents(): void {
    const canvas = this.sceneManager.getCanvas();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    canvas.addEventListener('contextmenu', this.handleContextMenu);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  private handleResize = (): void => {
    this.sceneManager.resize();
  };

  private handleVisibilityChange = (): void => {
    if (!document.hidden && this.screenState === 'playing') {
      this.audio.unlock();
    } else if (document.hidden) {
      this.audio.stopBeamHum();
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleWindowBlur = (): void => {
    this.heldKeys.clear();
    this.fireHeld = false;
    this.beamHeld = false;
    this.touchFireHeld = false;
    this.touchBeamHeld = false;
    this.isDraggingLook = false;
    this.activePointerId = null;
    this.audio.stopBeamHum();
  };

  private handlePointerLockChange = (): void => {
    if (document.pointerLockElement !== this.sceneManager.getCanvas()) {
      this.fireHeld = false;
      this.beamHeld = false;
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.screenState === 'lobby') return;

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (this.screenState === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
      this.startSoloGame(false);
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.screenState === 'playing') {
        this.pauseGame();
      } else if (this.screenState === 'paused') {
        this.resumeGame();
      }
      return;
    }

    if (this.screenState !== 'playing') return;

    this.heldKeys.add(e.code);

    if (e.code === 'Space' && !e.repeat) {
      this.audio.unlock();
      this.requestShield();
    }
    if (e.code === 'KeyE') {
      this.audio.unlock();
      this.beamHeld = true;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.heldKeys.delete(e.code);
    if (e.code === 'KeyE') {
      this.beamHeld = false;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.screenState !== 'playing') return;
    this.audio.unlock();

    const isAR = this.sceneManager.getMode() === 'ar';
    const cameraNoGyro =
      this.sceneManager.getARBackend() === 'camera' && !this.sceneManager.isGyroActive();

    if (isAR && !cameraNoGyro) {
      if (this.sceneManager.placeARAnchorAtReticle()) {
        this.hud.setARAnchorBanner(false);
        return;
      }
      this.fireHeld = true;
      return;
    }

    if (e.button === 2) {
      this.beamHeld = true;
      return;
    }

    this.activePointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.pointerDownTime = performance.now();
    this.pointerDragDistance = 0;

    if (
      !isAR &&
      e.pointerType === 'mouse' &&
      document.pointerLockElement !== this.sceneManager.getCanvas()
    ) {
      const canvas = this.sceneManager.getCanvas();
      if (canvas.requestPointerLock) {
        try {
          canvas.requestPointerLock();
        } catch {
          // Silently rely on drag-to-aim
        }
      }
    }

    this.isDraggingLook = true;
    this.fireHeld = true;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const canDragAim =
      this.sceneManager.getMode() !== 'ar' ||
      (this.sceneManager.getARBackend() === 'camera' && !this.sceneManager.isGyroActive());
    if (this.screenState !== 'playing' || !canDragAim) return;

    const sensitivity = 0.0024;
    if (document.pointerLockElement === this.sceneManager.getCanvas()) {
      this.yaw -= e.movementX * sensitivity;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch - e.movementY * sensitivity,
        -Math.PI * 0.42,
        Math.PI * 0.42
      );
      return;
    }

    if (this.isDraggingLook && (this.activePointerId === null || e.pointerId === this.activePointerId)) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.pointerDragDistance += Math.hypot(dx, dy);

      const touchFactor = e.pointerType === 'touch' ? 0.0046 : 0.0036;
      this.yaw -= dx * touchFactor;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch - dy * touchFactor,
        -Math.PI * 0.42,
        Math.PI * 0.42
      );
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      this.beamHeld = false;
      return;
    }
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;

    if (
      this.screenState === 'playing' &&
      performance.now() - this.pointerDownTime < 180 &&
      this.pointerDragDistance < 12
    ) {
      this.tryFirePrimaryBolt();
    }

    this.isDraggingLook = false;
    this.activePointerId = null;
    this.fireHeld = false;
  };

  private requestShield(): void {
    this.shieldBufferTimer = 0.18;
  }

  private clearCombatEntities(): void {
    for (const d of this.drones) {
      this.sceneManager.scene.remove(d.group);
      d.hitFlashMaterials.forEach((m) => m.dispose());
      d.telegraphMat.dispose();
      (d.glowSprite.material as THREE.SpriteMaterial).dispose();
    }
    this.drones = [];

    for (const p of this.pickups) {
      this.sceneManager.scene.remove(p.mesh);
      p.mesh.traverse((child) => {
        if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
          (child.material as THREE.Material).dispose();
        }
      });
    }
    this.pickups = [];

    this.projectiles.clear();
    this.particles.clear();
    this.beamVisual.hide();
    this.audio.stopBeamHum();
  }

  private setupTitleShowcase(): void {
    this.clearCombatEntities();
    this.remoteAvatar.setVisible(false);
    this.yaw = 0;
    this.pitch = 0.06;
    this.playerPos.set(0, 1.8, 0);

    const showcaseTypes: DroneType[] = ['scout', 'sentinel', 'striker', 'scout'];
    for (let i = 0; i < showcaseTypes.length; i++) {
      const d = createDroneEntity(showcaseTypes[i], 1, this.assets, this.sceneManager.arenaOrigin);
      d.orbitAngle = (i / showcaseTypes.length) * Math.PI * 2;
      d.orbitRadius = 5.4 + (i % 2) * 1.4;
      d.orbitHeight = 1.65 + (i % 2) * 0.85;
      d.squashScale = 1;
      this.drones.push(d);
      this.sceneManager.scene.add(d.group);
    }
  }

  private resetPlayerAndScore(): void {
    this.hp = this.maxHp;
    this.energy = this.maxEnergy;
    this.score = 0;
    this.multiplier = 1;
    this.multiplierTimer = 0;
    this.wave = 1;
    this.kills = 0;
    this.deflections = 0;
    this.fireCooldown = 0;
    this.beamActive = false;
    this.beamDamageAccum = 0;
    this.shieldActive = false;
    this.shieldTimer = 0;
    this.shieldCooldown = 0;
    this.shieldBufferTimer = 0;
    this.waveTransitionTimer = 0;
    this.hitstopTimer = 0;
    this.stateSendAccum = 0;
    this.beamNetAccum = 0;

    this.yaw = 0;
    this.pitch = 0;
    this.playerPos.set(0, 1.6, 0);
    this.heldKeys.clear();
    this.fireHeld = false;
    this.beamHeld = false;
    this.touchFireHeld = false;
    this.touchBeamHeld = false;
  }

  private async startSoloGame(useAR: boolean): Promise<void> {
    this.audio.unlock();
    // On iOS 13+, request Motion permission synchronously before any await
    const motionPromise = useAR ? this.sceneManager.requestMotionPermissionSync() : undefined;
    this.isMultiplayer = false;
    this.remoteAvatar.setVisible(false);

    if (useAR) {
      const res = await this.sceneManager.enterARMode(this.hud.root, motionPromise);
      if (!res.ok) {
        this.hud.setARSupportStatus(
          false,
          res.error,
          this.sceneManager.isCameraARSupported(),
          this.sceneManager.isIOSDevice()
        );
        this.timeoutId = window.setTimeout(() => {
          if (this.screenState === 'title') {
            this.startSoloGame(false);
          }
        }, 650);
        return;
      }
      if (res.backend === 'webxr') {
        this.usingXR = true;
        this.hud.setARAnchorBanner(true);
        cancelAnimationFrame(this.rafId);
        window.clearTimeout(this.timeoutId);
        this.lastFrameMs = performance.now();
        this.sceneManager.renderer.setAnimationLoop((ts, frame) => this.tick(ts, frame));
      } else {
        // Camera pass-through AR (iOS Safari / universal fallback) keeps rAF active
        this.usingXR = false;
        this.hud.setARAnchorBanner(false);
      }
    } else {
      this.hud.setARAnchorBanner(false);
    }

    this.clearCombatEntities();
    this.resetPlayerAndScore();
    this.screenState = 'playing';
    this.hud.setScreen('playing', this.highScore);
    this.spawnWave(1);
    this.pushHudStats();
  }

  public pauseGame(): void {
    if (this.screenState !== 'playing') return;
    this.screenState = 'paused';
    this.audio.stopBeamHum();
    this.beamVisual.hide();
    this.fireHeld = false;
    this.beamHeld = false;
    this.heldKeys.clear();
    if (document.pointerLockElement === this.sceneManager.getCanvas()) {
      document.exitPointerLock?.();
    }
    this.hud.setScreen('paused', this.highScore);
  }

  public resumeGame(): void {
    if (this.screenState !== 'paused') return;
    this.screenState = 'playing';
    this.lastFrameMs = performance.now();
    this.hud.setScreen('playing', this.highScore);
  }

  public restartGame(): void {
    if (this.isMultiplayer && this.network.isConnected()) {
      this.requestRematch();
      return;
    }
    this.audio.unlock();
    this.clearCombatEntities();
    this.resetPlayerAndScore();
    this.screenState = 'playing';
    this.hud.setScreen('playing', this.highScore);
    this.spawnWave(1);
    this.pushHudStats();
  }

  public async returnToTitle(): Promise<void> {
    if (document.pointerLockElement === this.sceneManager.getCanvas()) {
      document.exitPointerLock?.();
    }
    if (this.usingXR || this.sceneManager.getMode() === 'ar') {
      await this.sceneManager.exitARMode();
      this.usingXR = false;
    }
    if (this.isMultiplayer) {
      this.network.disconnect();
      this.isMultiplayer = false;
    }
    this.remoteAvatar.setVisible(false);
    this.clearCombatEntities();
    this.resetPlayerAndScore();
    this.screenState = 'title';
    this.hud.setARAnchorBanner(false);
    this.setupTitleShowcase();
    this.hud.setScreen('title', this.highScore);
  }

  // ---- Wave Spawning (Host Authoritative in Co-op) ----

  private spawnWave(waveNum: number): void {
    this.wave = waveNum;
    const count = Math.min(3 + waveNum * 2, 12);
    const origin = this.sceneManager.arenaOrigin;
    const spawns: SerializedDroneSpawn[] = [];

    for (let i = 0; i < count; i++) {
      let type: DroneType = 'scout';
      const roll = Math.random();
      if (waveNum >= 3 && roll > 0.68) type = 'sentinel';
      else if (waveNum >= 2 && roll > 0.42) type = 'striker';

      const drone = createDroneEntity(type, waveNum, this.assets, origin);
      drone.orbitAngle = -Math.PI / 2 + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      drone.orbitRadius =
        this.sceneManager.getMode() === 'ar'
          ? 2.8 + Math.random() * 2.2
          : drone.orbitRadius;
      drone.orbitHeight =
        this.sceneManager.getMode() === 'ar'
          ? 1.15 + Math.random() * 1.15
          : drone.orbitHeight;
      drone.stateTimer = 1.2 + i * 0.45 + Math.random() * 1.1;

      this.drones.push(drone);
      this.sceneManager.scene.add(drone.group);
      this.particles.emitShockwave(
        drone.group.position,
        this.playerPos,
        type === 'sentinel' ? 0xff7a18 : 0xff2a85,
        2.5,
        0.45
      );

      spawns.push({
        id: drone.id,
        type,
        orbitAngle: drone.orbitAngle,
        orbitRadius: drone.orbitRadius,
        orbitHeight: drone.orbitHeight,
        orbitSpeed: drone.orbitSpeed,
        hp: drone.maxHp,
      });
    }

    if (this.isMultiplayer && this.mpSubMode === 'coop' && this.network.isHost()) {
      this.network.send({ type: 'WAVE_SYNC', wave: waveNum, enemySpawns: spawns }, true);
    }

    this.hud.triggerWaveBanner(waveNum);
    if (waveNum > 1) {
      this.audio.playWaveClear();
      this.hp = Math.min(this.maxHp, this.hp + 15);
    }
  }

  private spawnWaveFromSync(waveNum: number, spawns: SerializedDroneSpawn[]): void {
    this.wave = waveNum;
    const origin = this.sceneManager.arenaOrigin;
    // Clear any stale drones before applying authoritative wave sync
    for (const d of this.drones) {
      this.sceneManager.scene.remove(d.group);
      d.hitFlashMaterials.forEach((m) => m.dispose());
      d.telegraphMat.dispose();
      (d.glowSprite.material as THREE.SpriteMaterial).dispose();
    }
    this.drones = [];

    for (const s of spawns) {
      const drone = createDroneEntity(s.type, waveNum, this.assets, origin);
      drone.id = s.id;
      drone.orbitAngle = s.orbitAngle;
      drone.orbitRadius = s.orbitRadius;
      drone.orbitHeight = s.orbitHeight;
      drone.orbitSpeed = s.orbitSpeed;
      drone.hp = s.hp;
      drone.maxHp = s.hp;
      drone.stateTimer = 1.6 + Math.random() * 1.4;
      this.drones.push(drone);
      this.sceneManager.scene.add(drone.group);
      this.particles.emitShockwave(
        drone.group.position,
        this.playerPos,
        s.type === 'sentinel' ? 0xff7a18 : 0xff2a85,
        2.5,
        0.45
      );
    }

    this.hud.triggerWaveBanner(waveNum);
    if (waveNum > 1) {
      this.audio.playWaveClear();
      this.hp = Math.min(this.maxHp, this.hp + 15);
    }
  }

  private updateCameraFromPose(dt: number): void {
    const cam = this.sceneManager.camera;
    if (this.sceneManager.getMode() === 'ar') {
      if (this.sceneManager.getARBackend() === 'camera') {
        const usedGyro = this.sceneManager.applyGyroToCamera();
        if (!usedGyro) {
          cam.position.set(0, 1.6, 0);
          cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
          cam.updateMatrixWorld();
        }
      }
      cam.getWorldPosition(_camPos);
      cam.getWorldDirection(_camDir);
      return;
    }

    if (this.screenState === 'playing') {
      if (this.heldKeys.has('ArrowLeft')) this.yaw += 2.1 * dt;
      if (this.heldKeys.has('ArrowRight')) this.yaw -= 2.1 * dt;

      let fwd = 0;
      let strafe = 0;
      if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) fwd += 1;
      if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) fwd -= 1;
      if (this.heldKeys.has('KeyD')) strafe += 1;
      if (this.heldKeys.has('KeyA')) strafe -= 1;

      if (fwd !== 0 || strafe !== 0) {
        _playerForwardXZ.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        _camRight.crossVectors(_playerForwardXZ, _worldUp).normalize();
        _moveVec.set(0, 0, 0);
        _moveVec.addScaledVector(_playerForwardXZ, fwd);
        _moveVec.addScaledVector(_camRight, strafe);
        if (_moveVec.lengthSq() > 0.001) {
          _moveVec.normalize().multiplyScalar(4.8 * dt);
          this.playerPos.add(_moveVec);
          const distXZ = Math.hypot(this.playerPos.x, this.playerPos.z);
          const maxRadius = 10.2;
          if (distXZ > maxRadius) {
            const s = maxRadius / distXZ;
            this.playerPos.x *= s;
            this.playerPos.z *= s;
          }
        }
      }
    }

    const shake = this.sceneManager.getShakeOffset();
    cam.position.set(
      this.playerPos.x + shake.x,
      this.playerPos.y + shake.y,
      this.playerPos.z
    );
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    cam.updateMatrixWorld();

    _camPos.copy(cam.position);
    cam.getWorldDirection(_camDir);
  }

  private getMuzzlePosition(): void {
    const cam = this.sceneManager.camera;
    _camRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(cam.quaternion);
    _muzzlePos
      .copy(_camPos)
      .addScaledVector(_camDir, 0.55)
      .addScaledVector(_camRight, 0.22)
      .addScaledVector(_camUp, -0.18);
  }

  private tryFirePrimaryBolt(): void {
    if (this.fireCooldown > 0) return;
    this.fireCooldown = 0.14;

    this.getMuzzlePosition();
    _beamEnd.copy(_camPos).addScaledVector(_camDir, 22);
    _toTarget.subVectors(_beamEnd, _muzzlePos).normalize();

    this.projectiles.spawn('player', _muzzlePos, _toTarget, 34, 22, 0x00f0ff, 1.5);
    this.audio.playLaserPew();
    this.hud.triggerCrosshairRecoil();
    this.sceneManager.addShake(0.035);

    if (this.isMultiplayer && this.network.isConnected()) {
      this.network.send(
        {
          type: 'FIRE_BOLT',
          id: this.network.localId,
          origin: [_muzzlePos.x, _muzzlePos.y, _muzzlePos.z],
          dir: [_toTarget.x, _toTarget.y, _toTarget.z],
          boltType: 'pulse',
          timestamp: Date.now(),
        },
        false
      );
    }
  }

  private sendHitToOpponent(damage: number): void {
    if (!this.isMultiplayer || !this.network.remoteId || this.mpSubMode !== 'duel') return;
    const eventId = `${this.network.localId}-${this.hitEventSeq++}`;
    this.network.send(
      {
        type: 'HIT_EVENT',
        eventId,
        targetId: this.network.remoteId,
        attackerId: this.network.localId,
        damage,
      },
      true
    );
    this.score += Math.round(damage * 4);
    this.remoteAvatar.triggerHitFlash();
    this.hud.triggerHitMarker(false);
    this.audio.playEnemyHit();
  }

  private updateChargedBeam(dt: number): void {
    const wantsBeam = this.beamHeld || this.touchBeamHeld;
    const minToStart = this.beamActive ? 0.5 : 15;

    if (wantsBeam && this.energy >= minToStart) {
      if (!this.beamActive) {
        this.beamActive = true;
        this.audio.startBeamHum();
      }
      this.energy = Math.max(0, this.energy - 34 * dt);
      this.audio.setBeamIntensity(this.energy / this.maxEnergy);
      this.sceneManager.addShake(0.018);

      this.getMuzzlePosition();
      const maxRange = 28;
      let hitDist = maxRange;
      let hitDrone: DroneEntity | null = null;
      let hitPickup: PickupEntity | null = null;
      let hitOpponent = false;

      // Check drones (Solo or Co-op)
      for (let i = 0; i < this.drones.length; i++) {
        const d = this.drones[i];
        const t = raySphereHit(_camPos, _camDir, d.group.position, d.hitRadius * 1.12, hitDist);
        if (t !== null && t < hitDist) {
          hitDist = t;
          hitDrone = d;
        }
      }

      // Check opponent player in 1v1 Duel
      if (this.isMultiplayer && this.mpSubMode === 'duel' && this.remoteAvatar.visible) {
        const t = raySphereHit(
          _camPos,
          _camDir,
          this.remoteAvatar.group.position,
          this.remoteAvatar.hitRadius * 1.15,
          hitDist
        );
        if (t !== null && t < hitDist) {
          hitDist = t;
          hitOpponent = true;
          hitDrone = null;
        }
      }

      if (!hitDrone && !hitOpponent) {
        for (let i = 0; i < this.pickups.length; i++) {
          const pk = this.pickups[i];
          const t = raySphereHit(_camPos, _camDir, pk.position, 0.55, hitDist);
          if (t !== null) {
            hitDist = t;
            hitPickup = pk;
          }
        }
      }

      _beamEnd.copy(_camPos).addScaledVector(_camDir, hitDist);
      this.beamVisual.show(_muzzlePos, _beamEnd, this.elapsed, Boolean(hitDrone || hitOpponent));

      this.beamNetAccum += dt;
      if (this.isMultiplayer && this.beamNetAccum >= 0.14) {
        this.beamNetAccum = 0;
        this.network.send(
          {
            type: 'FIRE_BOLT',
            id: this.network.localId,
            origin: [_muzzlePos.x, _muzzlePos.y, _muzzlePos.z],
            dir: [_camDir.x, _camDir.y, _camDir.z],
            boltType: 'charged',
            timestamp: Date.now(),
          },
          false
        );
      }

      if (hitOpponent) {
        this.beamDamageAccum += dt;
        if (Math.random() < 0.45) {
          this.particles.emitBurst(_beamEnd, 0xff2a85, 2, 4.8, 0.85);
        }
        if (this.beamDamageAccum >= 0.12) {
          this.beamDamageAccum = 0;
          if (!this.remoteAvatar.shieldActive) {
            this.sendHitToOpponent(8);
          } else {
            this.audio.playShieldDeflect();
          }
        }
      } else if (hitDrone) {
        this.beamDamageAccum += dt;
        const dmg = 88 * dt;
        hitDrone.hp -= dmg;
        hitDrone.hitFlashTimer = 0.08;
        if (Math.random() < 0.45) {
          this.particles.emitBurst(_beamEnd, 0x00f0ff, 2, 4.8, 0.85);
        }
        if (this.beamDamageAccum >= 0.09) {
          this.beamDamageAccum = 0;
          this.hud.triggerHitMarker(false);
          this.audio.playEnemyHit();
          if (this.isMultiplayer && this.mpSubMode === 'coop') {
            this.network.send(
              { type: 'DRONE_HIT', droneId: hitDrone.id, damage: 8, attackerId: this.network.localId },
              false
            );
          }
        }
        if (hitDrone.hp <= 0) {
          this.destroyDrone(hitDrone, true);
        }
      } else if (hitPickup) {
        this.collectPickup(hitPickup);
      }

      if (this.energy <= 0.5) {
        this.beamActive = false;
        this.beamVisual.hide();
        this.audio.stopBeamHum();
      }
    } else {
      if (this.beamActive) {
        this.beamActive = false;
        this.beamVisual.hide();
        this.audio.stopBeamHum();
      }
      this.energy = Math.min(this.maxEnergy, this.energy + 25 * dt);
    }
  }

  private updateShield(dt: number): void {
    if (this.shieldBufferTimer > 0) {
      this.shieldBufferTimer -= dt;
      if (!this.shieldActive && this.shieldCooldown <= 0) {
        this.shieldActive = true;
        this.shieldTimer = this.shieldDuration;
        this.shieldCooldown = this.shieldCooldownMax;
        this.shieldBufferTimer = 0;
        this.audio.playShieldActivate();
      }
    }

    if (this.shieldActive) {
      this.shieldTimer -= dt;
      if (this.shieldTimer <= 0) {
        this.shieldActive = false;
      }
    }

    if (this.shieldCooldown > 0) {
      this.shieldCooldown = Math.max(0, this.shieldCooldown - dt);
    }

    this.shieldVisual.update(this.shieldActive && this.screenState === 'playing', dt, this.elapsed);
  }

  private destroyDrone(drone: DroneEntity, heavy = false): void {
    if (this.isMultiplayer && this.mpSubMode === 'coop') {
      this.network.send(
        {
          type: 'DRONE_DESTROY',
          droneId: drone.id,
          killerId: this.network.localId,
          heavy,
        },
        true
      );
    }
    this.destroyDroneLocal(drone, heavy, true);
  }

  private destroyDroneLocal(drone: DroneEntity, heavy: boolean, awardedLocally: boolean): void {
    const idx = this.drones.indexOf(drone);
    if (idx === -1) return;

    const pos = drone.group.position.clone();
    const colorHex =
      drone.type === 'sentinel' ? 0xff7a18 : drone.type === 'striker' ? 0xff2e4c : 0xff2a85;

    this.particles.emitBurst(pos, colorHex, heavy ? 28 : 20, heavy ? 8.5 : 6.8, heavy ? 1.35 : 1.05);
    this.particles.emitBurst(pos, 0x00f0ff, 8, 5.2, 0.85);
    this.particles.emitShockwave(pos, _camPos, colorHex, heavy ? 5.6 : 4.2, 0.42);

    this.sceneManager.scene.remove(drone.group);
    drone.hitFlashMaterials.forEach((m) => m.dispose());
    drone.telegraphMat.dispose();
    (drone.glowSprite.material as THREE.SpriteMaterial).dispose();
    this.drones.splice(idx, 1);

    if (awardedLocally) {
      this.kills += 1;
      this.multiplierTimer = 7.0;
      this.score += drone.scoreValue * this.multiplier;
      this.hud.triggerHitMarker(true);
    }

    this.audio.playEnemyExplosion(heavy || drone.type === 'sentinel');
    this.sceneManager.addShake(drone.type === 'sentinel' ? 0.24 : 0.14);
    this.sceneManager.addFovImpulse(1.8);

    if (heavy || drone.type !== 'scout') {
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.042);
    }

    const pickup = createMultiplierPickup(pos, 1, this.assets);
    this.pickups.push(pickup);
    this.sceneManager.scene.add(pickup.mesh);
  }

  private collectPickup(pickup: PickupEntity): void {
    const idx = this.pickups.indexOf(pickup);
    if (idx === -1) return;
    this.multiplier = Math.min(8, this.multiplier + pickup.value);
    this.multiplierTimer = 8.0;
    this.score += 75 * this.multiplier;
    this.energy = Math.min(this.maxEnergy, this.energy + 18);

    this.particles.emitBurst(pickup.position, 0x00f0ff, 12, 4.5, 0.9);
    this.audio.playPickup(this.multiplier);

    this.sceneManager.scene.remove(pickup.mesh);
    pickup.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
        (child.material as THREE.Material).dispose();
      }
    });
    this.pickups.splice(idx, 1);
  }

  private updateDrones(dt: number): void {
    const origin = this.sceneManager.arenaOrigin;

    for (let i = this.drones.length - 1; i >= 0; i--) {
      const d = this.drones[i];

      d.squashScale = THREE.MathUtils.damp(d.squashScale, 1, 9, dt);
      const bob = Math.sin(this.elapsed * 2.2 + d.bobPhase) * 0.28;

      if (this.screenState === 'title' || this.screenState === 'lobby') {
        d.orbitAngle += d.orbitSpeed * 0.35 * dt;
        d.group.position.set(
          Math.cos(d.orbitAngle) * d.orbitRadius,
          d.orbitHeight + bob,
          Math.sin(d.orbitAngle) * d.orbitRadius
        );
        d.group.scale.setScalar(d.squashScale);
        d.group.lookAt(_camPos);
        d.ringMesh.rotation.z += dt * 1.4;
        d.coreMesh.rotation.y += dt * 1.8;
        continue;
      }

      const orbitMul = d.state === 'telegraph' ? 0.25 : 1;
      d.orbitAngle += d.orbitSpeed * orbitMul * dt;
      const targetX = origin.x + Math.cos(d.orbitAngle) * d.orbitRadius;
      const targetZ = origin.z + Math.sin(d.orbitAngle) * d.orbitRadius;
      const targetY = origin.y + d.orbitHeight + bob;
      d.group.position.set(
        THREE.MathUtils.damp(d.group.position.x, targetX, 4.5, dt),
        THREE.MathUtils.damp(d.group.position.y, targetY, 4.5, dt),
        THREE.MathUtils.damp(d.group.position.z, targetZ, 4.5, dt)
      );

      _lookMat.lookAt(_camPos, d.group.position, _worldUp);
      d.group.quaternion.setFromRotationMatrix(_lookMat);

      const spinSpeed = d.state === 'telegraph' ? 6.2 : 1.7;
      d.ringMesh.rotation.z += dt * spinSpeed;
      d.coreMesh.rotation.y += dt * spinSpeed * 1.2;

      if (d.hitFlashTimer > 0) {
        d.hitFlashTimer -= dt;
        d.group.scale.set(d.squashScale * 1.12, d.squashScale * 0.9, d.squashScale * 1.12);
        d.hitFlashMaterials.forEach((m) => {
          m.emissive.setHex(0xffffff);
          m.emissiveIntensity = 3.2;
        });
      } else {
        d.group.scale.setScalar(d.squashScale);
        d.hitFlashMaterials.forEach((m, mi) => {
          m.emissive.setHex(d.baseEmissiveColors[mi]);
          m.emissiveIntensity = d.state === 'telegraph' ? 2.6 : mi === 0 ? 1.5 : 0.9;
        });
      }

      d.stateTimer -= dt;
      if (d.state === 'orbit') {
        d.telegraphMat.opacity = 0;
        if (d.stateTimer <= 0) {
          d.state = 'telegraph';
          d.stateTimer = d.telegraphDuration;
          this.audio.playEnemyCharge();
        }
      } else if (d.state === 'telegraph') {
        const progress = 1 - Math.max(0, d.stateTimer / d.telegraphDuration);
        const pulse = 0.65 + Math.sin(progress * Math.PI * 10) * 0.35;
        d.telegraphMat.opacity = Math.min(1, 0.35 + progress * 0.75 * pulse);
        d.telegraphMat.color.setHex(progress > 0.7 ? 0xffffff : 0xffaa00);
        d.telegraphSprite.scale.setScalar(0.35 + progress * 1.45);

        if (d.stateTimer <= 0) {
          d.telegraphMat.opacity = 0;
          d.burstRemaining = d.type === 'sentinel' ? 2 : 1;
          d.burstCooldown = 0;
          d.state = 'recover';
          d.stateTimer = Math.max(1.2, 2.7 - this.wave * 0.14) + Math.random() * 1.1;
        }
      } else if (d.state === 'recover') {
        if (d.burstRemaining > 0) {
          d.burstCooldown -= dt;
          if (d.burstCooldown <= 0) {
            this.fireEnemyBolt(d);
            d.burstRemaining -= 1;
            d.burstCooldown = 0.24;
          }
        }
        if (d.stateTimer <= 0) {
          d.state = 'orbit';
          d.stateTimer = 0.8 + Math.random() * 1.1;
        }
      }
    }
  }

  private fireEnemyBolt(drone: DroneEntity): void {
    _toTarget.subVectors(_camPos, drone.group.position).normalize();
    const speed =
      (drone.type === 'striker' ? 11.5 : drone.type === 'sentinel' ? 9.5 : 8.5) +
      Math.min(this.wave * 0.45, 4.5);
    const dmg = drone.type === 'sentinel' ? 18 : drone.type === 'striker' ? 14 : 11;
    const color = drone.type === 'sentinel' ? 0xff7a18 : 0xff2a85;

    this.projectiles.spawn('enemy', drone.group.position, _toTarget, speed, dmg, color, 3.6);
    this.audio.playEnemyFire();
  }

  private updateProjectiles(dt: number): void {
    const items = this.projectiles.items;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      p.prevPosition.copy(p.position);
      p.position.addScaledVector(p.velocity, dt);
      p.mesh.position.copy(p.position);

      if (p.owner === 'remote_coop') {
        // Pure visual tracer from Co-op ally (damage synced via DRONE_HIT/DESTROY)
        continue;
      }

      if (p.owner === 'player' || p.owner === 'deflected') {
        let hitSomething = false;

        // PvP hit check against remote opponent in 1v1 Duel
        if (this.isMultiplayer && this.mpSubMode === 'duel' && this.remoteAvatar.visible) {
          const r = this.remoteAvatar.hitRadius + p.radius;
          if (pointToSegmentDistSq(this.remoteAvatar.group.position, p.prevPosition, p.position) <= r * r) {
            if (this.remoteAvatar.shieldActive) {
              this.particles.emitBurst(p.position, 0x00f0ff, 12, 5.2, 0.9);
              this.audio.playShieldDeflect();
            } else {
              this.particles.emitBurst(p.position, 0xff2a85, 14, 5.6, 0.95);
              this.sendHitToOpponent(p.owner === 'deflected' ? 24 : 14);
            }
            hitSomething = true;
          }
        }

        // Swept collision against drones
        if (!hitSomething) {
          for (let j = this.drones.length - 1; j >= 0; j--) {
            const d = this.drones[j];
            const r = d.hitRadius + p.radius;
            if (pointToSegmentDistSq(d.group.position, p.prevPosition, p.position) <= r * r) {
              d.hp -= p.damage;
              d.hitFlashTimer = 0.085;
              this.particles.emitBurst(p.position, 0x00f0ff, 10, 5.2, 0.85);
              this.hud.triggerHitMarker(false);
              this.audio.playEnemyHit();

              if (this.isMultiplayer && this.mpSubMode === 'coop') {
                this.network.send(
                  { type: 'DRONE_HIT', droneId: d.id, damage: p.damage, attackerId: this.network.localId },
                  false
                );
              }
              if (d.hp <= 0) {
                this.destroyDrone(d, p.owner === 'deflected');
              }
              hitSomething = true;
              break;
            }
          }
        }

        // Shoot multiplier pickups to collect remotely
        if (!hitSomething) {
          for (let j = this.pickups.length - 1; j >= 0; j--) {
            const pk = this.pickups[j];
            if (pointToSegmentDistSq(pk.position, p.prevPosition, p.position) <= 0.55 * 0.55) {
              this.collectPickup(pk);
              hitSomething = true;
              break;
            }
          }
        }

        if (hitSomething) {
          p.active = false;
          p.mesh.visible = false;
        }
      } else if (p.owner === 'enemy' || p.owner === 'remote_duel') {
        const distSqToPlayer = pointToSegmentDistSq(_camPos, p.prevPosition, p.position);

        if (this.shieldActive && distSqToPlayer <= 1.55 * 1.55) {
          _toTarget.subVectors(p.position, _camPos).normalize();
          if (_toTarget.dot(_camDir) > 0.08) {
            p.owner = 'deflected';
            p.life = 0;
            p.maxLife = 2.0;
            p.damage = 75;
            p.outerMat.color.setHex(0xffffff);
            p.glowMat.color.setHex(0x00f0ff);
            p.glowMat.map = this.assets.cyanGlow;
            p.mesh.scale.set(1.6, 1.8, 1.6);

            let bestDir = _camDir;
            let bestScore = -1;

            if (this.isMultiplayer && this.mpSubMode === 'duel' && this.remoteAvatar.visible) {
              _segDir.subVectors(this.remoteAvatar.group.position, p.position).normalize();
              bestDir = _segDir.clone();
              this.network.send(
                {
                  type: 'FIRE_BOLT',
                  id: this.network.localId,
                  origin: [p.position.x, p.position.y, p.position.z],
                  dir: [bestDir.x, bestDir.y, bestDir.z],
                  boltType: 'pulse',
                  deflected: true,
                  timestamp: Date.now(),
                },
                false
              );
            } else {
              for (const d of this.drones) {
                _segDir.subVectors(d.group.position, p.position).normalize();
                const dot = _segDir.dot(_camDir);
                if (dot > 0.45 && dot > bestScore) {
                  bestScore = dot;
                  bestDir = _segDir.clone();
                }
              }
            }
            p.velocity.copy(bestDir).multiplyScalar(28);

            this.shieldVisual.triggerDeflectFlash();
            this.particles.emitBurst(p.position, 0x00f0ff, 18, 6.4, 1.15);
            this.particles.emitShockwave(p.position, _camPos, 0x00f0ff, 2.2, 0.28);
            this.audio.playShieldDeflect();
            this.deflections += 1;
            this.score += 50 * this.multiplier;
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.036);
            this.sceneManager.addShake(0.1);
            continue;
          }
        }

        // Visual cleanup if remote duel projectile hits local body (authoritative damage comes via HIT_EVENT!)
        if (distSqToPlayer <= 0.68 * 0.68) {
          p.active = false;
          p.mesh.visible = false;
          if (p.owner === 'enemy') {
            this.applyPlayerDamage(p.damage, false);
          }
        }
      }
    }
  }

  private applyPlayerDamage(amount: number, fromPvP: boolean): void {
    this.hp = Math.max(0, this.hp - amount);
    this.hud.triggerDamageFlash(0.9);
    this.sceneManager.addShake(0.32);
    this.sceneManager.addFovImpulse(-3.0);
    this.audio.playDamageAlert();

    if (!fromPvP && this.multiplier > 1) {
      this.multiplier = Math.max(1, Math.floor(this.multiplier / 2));
    }

    if (this.hp <= 0) {
      if (this.isMultiplayer && this.network.isConnected()) {
        const winnerId = this.mpSubMode === 'duel' ? this.network.remoteId : null;
        this.lastWinnerId = winnerId;
        this.wonLastMatch = false;
        this.network.send(
          {
            type: 'MATCH_OVER',
            winnerId,
            hostScore: this.network.isHost() ? this.score : this.remoteAvatar.score,
            guestScore: this.network.isHost() ? this.remoteAvatar.score : this.score,
          },
          true
        );
        this.finishGameOver(true);
      } else {
        this.finishGameOver(false);
      }
    }
  }

  private finishGameOver(isMp: boolean, overrideOppScore?: number): void {
    this.screenState = 'gameover';
    this.audio.stopBeamHum();
    this.beamVisual.hide();
    this.shieldActive = false;
    this.fireHeld = false;
    this.beamHeld = false;
    this.touchFireHeld = false;
    this.touchBeamHeld = false;
    this.heldKeys.clear();

    if (document.pointerLockElement === this.sceneManager.getCanvas()) {
      document.exitPointerLock?.();
    }

    const isNewRecord = !isMp && this.score > this.highScore;
    if (isNewRecord) {
      this.highScore = this.score;
      this.saveHighScore(this.highScore);
    }

    const oppScore = overrideOppScore ?? this.remoteAvatar.score;
    const won =
      this.mpSubMode === 'duel'
        ? this.wonLastMatch ?? (this.lastWinnerId === this.network.localId)
        : this.score >= oppScore;

    this.hud.setGameOverStats({
      score: this.score,
      highScore: this.highScore,
      isNewRecord,
      wave: this.wave,
      kills: this.kills,
      deflections: this.deflections,
      isMultiplayer: isMp,
      mpSubMode: this.mpSubMode,
      wonMatch: won,
      opponentScore: oppScore,
      opponentHp: this.remoteAvatar.health,
    });
    this.hud.setScreen('gameover', this.highScore);
  }

  private updatePickups(dt: number): void {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.life += dt;
      if (pk.life > 12) {
        this.sceneManager.scene.remove(pk.mesh);
        pk.mesh.traverse((child) => {
          if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
            (child.material as THREE.Material).dispose();
          }
        });
        this.pickups.splice(i, 1);
        continue;
      }

      pk.velocity.multiplyScalar(Math.exp(-2.8 * dt));
      pk.position.addScaledVector(pk.velocity, dt);
      const dist = pk.position.distanceTo(_camPos);

      if (dist < 4.5) {
        _toTarget.subVectors(_camPos, pk.position).normalize();
        pk.position.addScaledVector(_toTarget, (5.5 - dist) * 1.4 * dt);
      }

      pk.mesh.position.set(
        pk.position.x,
        pk.position.y + Math.sin(this.elapsed * 4 + pk.phase) * 0.14,
        pk.position.z
      );
      pk.mesh.rotation.y += dt * 2.8;
      pk.mesh.rotation.x += dt * 1.4;

      if (dist < 1.1) {
        this.collectPickup(pk);
      }
    }
  }

  private updateThreatIndicators(): void {
    this.threatsBuffer.length = 0;
    const cam = this.sceneManager.camera;
    _camRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(cam.quaternion);

    // Point toward opponent avatar in 1v1 Duel when off-screen
    if (this.isMultiplayer && this.mpSubMode === 'duel' && this.remoteAvatar.visible) {
      _toTarget.subVectors(this.remoteAvatar.group.position, _camPos);
      const dist = _toTarget.length();
      if (dist > 0.01) {
        _toTarget.divideScalar(dist);
        const fwdDot = _toTarget.dot(_camDir);
        if (fwdDot <= 0.68) {
          const rightDot = _toTarget.dot(_camRight);
          const upDot = _toTarget.dot(_camUp);
          const angle = Math.atan2(rightDot, Math.max(-0.99, upDot * 0.85 + fwdDot * 0.45));
          this.threatsBuffer.push({ angleRad: angle, urgent: true, distance: dist });
        }
      }
    }

    for (let i = 0; i < this.drones.length && this.threatsBuffer.length < 10; i++) {
      const d = this.drones[i];
      _toTarget.subVectors(d.group.position, _camPos);
      const dist = _toTarget.length();
      if (dist < 0.01) continue;
      _toTarget.divideScalar(dist);

      const fwdDot = _toTarget.dot(_camDir);
      if (fwdDot > 0.68) continue;

      const rightDot = _toTarget.dot(_camRight);
      const upDot = _toTarget.dot(_camUp);
      const angle = Math.atan2(rightDot, Math.max(-0.99, upDot * 0.85 + fwdDot * 0.45));

      this.threatsBuffer.push({
        angleRad: angle,
        urgent: d.state === 'telegraph',
        distance: dist,
      });
    }

    this.hud.updateThreatIndicators(this.threatsBuffer);
  }

  private pushHudStats(): void {
    this.hud.updateStats({
      hp: this.hp,
      maxHp: this.maxHp,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      shieldActive: this.shieldActive,
      shieldCooldownRatio: this.shieldActive
        ? Math.max(0, this.shieldTimer / this.shieldDuration)
        : 1 - this.shieldCooldown / this.shieldCooldownMax,
      score: this.score,
      multiplier: this.multiplier,
      wave: this.wave,
      muted: this.audio.isMuted(),
      isAR: this.sceneManager.getMode() === 'ar',
      isCameraAR: this.sceneManager.getARBackend() === 'camera',
      beamActive: this.beamActive,
      enemiesRemaining: this.drones.length,
      isMultiplayer: this.isMultiplayer,
      mpSubMode: this.mpSubMode,
      mpTransport: this.network.transport,
      mpPingMs: this.network.pingMs,
      mpOpponentHp: this.remoteAvatar.health,
      mpOpponentScore: this.remoteAvatar.score,
      mpStatus: this.network.status,
    });
  }

  private tick(timestampMs: number, xrFrame?: XRFrame): void {
    if (this.disposed) return;

    const rawDt = Math.max(0, (timestampMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = timestampMs;
    const dt = Math.min(rawDt, 0.05);

    this.elapsed += dt;
    this.hud.updateEffects(dt);

    if (this.sceneManager.getMode() === 'ar') {
      this.sceneManager.updateARHitTest(xrFrame);
    }

    if (this.screenState === 'title' || this.screenState === 'lobby') {
      this.yaw = this.elapsed * 0.14;
      this.pitch = Math.sin(this.elapsed * 0.35) * 0.06 + 0.08;
      this.updateCameraFromPose(dt);
      this.updateDrones(dt);
      this.sceneManager.updateVisualEffects(dt, this.elapsed);
      this.sceneManager.render();
      return;
    }

    if (this.screenState === 'paused' || this.screenState === 'gameover') {
      this.sceneManager.render();
      return;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      this.sceneManager.render();
      return;
    }

    this.updateCameraFromPose(dt);
    this.sceneManager.updateVisualEffects(dt, this.elapsed);

    if (this.isMultiplayer) {
      this.stateSendAccum += dt;
      if (this.stateSendAccum >= 0.05) {
        this.stateSendAccum = 0;
        this.sendLocalPlayerState();
      }
      this.remoteAvatar.update(dt, this.elapsed);
    }

    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if ((this.fireHeld || this.touchFireHeld) && !this.beamActive) {
      this.tryFirePrimaryBolt();
    }

    this.updateChargedBeam(dt);
    this.updateShield(dt);

    if (this.multiplier > 1) {
      this.multiplierTimer -= dt;
      if (this.multiplierTimer <= 0) {
        this.multiplier = Math.max(1, this.multiplier - 1);
        this.multiplierTimer = 5.0;
      }
    }

    this.updateDrones(dt);
    this.updateProjectiles(dt);
    this.updatePickups(dt);
    this.particles.update(dt);

    // Wave progression (Solo or Host-authoritative Co-op)
    const canAdvanceWave =
      !this.isMultiplayer || (this.mpSubMode === 'coop' && this.network.isHost());
    if (canAdvanceWave && this.drones.length === 0) {
      this.waveTransitionTimer += dt;
      if (this.waveTransitionTimer >= 1.45) {
        this.waveTransitionTimer = 0;
        this.spawnWave(this.wave + 1);
      }
    }

    this.updateThreatIndicators();
    this.pushHudStats();
    this.sceneManager.render();
  }

  private afterDraw(cb: () => void): void {
    const gl = this.sceneManager.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.timeoutId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed || this.usingXR) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.timeoutId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.timeoutId = window.setTimeout(cb, 80);
      }
    };
    this.timeoutId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.disposed || this.usingXR) return;
    if (this.sceneManager.isSoftwareGl) {
      this.afterDraw(() => {
        if (this.disposed || this.usingXR) return;
        this.tick(performance.now());
        this.scheduleNextFrame();
      });
    } else {
      this.rafId = requestAnimationFrame((ts) => {
        this.tick(ts);
        this.scheduleNextFrame();
      });
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.timeoutId);
    this.sceneManager.renderer.setAnimationLoop(null);

    const canvas = this.sceneManager.getCanvas();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    canvas.removeEventListener('contextmenu', this.handleContextMenu);
    canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);

    this.network.dispose();
    this.remoteAvatar.dispose();
    this.clearCombatEntities();
    this.projectiles.dispose();
    this.particles.dispose();
    this.beamVisual.dispose();
    this.shieldVisual.dispose();
    this.assets.dispose();
    this.hud.dispose();
    this.audio.dispose();
    this.sceneManager.dispose();
  }
}
