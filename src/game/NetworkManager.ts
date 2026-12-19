import Peer, { DataConnection } from 'peerjs';
import type { DroneType } from './Entities';

export type TransportType = 'ONLINE' | 'LOCAL' | 'BT';
export type MatchSubMode = 'duel' | 'coop';
export type ConnectionRole = 'host' | 'guest' | 'none';
export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface SerializedDroneSpawn {
  id: number;
  type: DroneType;
  orbitAngle: number;
  orbitRadius: number;
  orbitHeight: number;
  orbitSpeed: number;
  hp: number;
}

export interface PlayerStatePacket {
  type: 'PLAYER_STATE';
  id: string;
  pos: [number, number, number];
  rot: [number, number, number, number];
  health: number;
  shieldActive: boolean;
  score: number;
}

export interface FireBoltPacket {
  type: 'FIRE_BOLT';
  id: string;
  origin: [number, number, number];
  dir: [number, number, number];
  boltType: 'pulse' | 'charged';
  deflected?: boolean;
  timestamp: number;
}

export interface HitEventPacket {
  type: 'HIT_EVENT';
  eventId: string;
  targetId: string;
  attackerId: string;
  damage: number;
}

export interface WaveSyncPacket {
  type: 'WAVE_SYNC';
  wave: number;
  enemySpawns: SerializedDroneSpawn[];
}

export interface DroneHitPacket {
  type: 'DRONE_HIT';
  droneId: number;
  damage: number;
  attackerId: string;
}

export interface DroneDestroyPacket {
  type: 'DRONE_DESTROY';
  droneId: number;
  killerId: string;
  heavy: boolean;
}

export interface MatchStartPacket {
  type: 'MATCH_START';
  subMode: MatchSubMode;
  seed: number;
  timestamp: number;
}

export interface MatchOverPacket {
  type: 'MATCH_OVER';
  winnerId: string | null;
  hostScore: number;
  guestScore: number;
}

export interface RematchPacket {
  type: 'REMATCH';
  senderId: string;
}

export interface HelloPacket {
  type: 'HELLO';
  id: string;
  subMode: MatchSubMode;
}

export interface PingPacket {
  type: 'PING' | 'PONG';
  t: number;
}

export type NetworkPacket =
  | PlayerStatePacket
  | FireBoltPacket
  | HitEventPacket
  | WaveSyncPacket
  | DroneHitPacket
  | DroneDestroyPacket
  | MatchStartPacket
  | MatchOverPacket
  | RematchPacket
  | HelloPacket
  | PingPacket;

export interface NetworkCallbacks {
  onStatusChange: (status: ConnectionStatus, message?: string) => void;
  onPacket: (packet: NetworkPacket) => void;
  onPingUpdate: (pingMs: number) => void;
  onPeerConnected: (remoteId: string) => void;
  onPeerDisconnected: () => void;
}

// Custom Light Wars AR GATT UUIDs for Web Bluetooth peripheral/host pairing
const BLE_SERVICE_UUID = '00001a7e-0000-1000-8000-00805f9b34fb';
const BLE_TX_CHAR_UUID = '00001a7f-0000-1000-8000-00805f9b34fb';
const BLE_RX_CHAR_UUID = '00001a80-0000-1000-8000-00805f9b34fb';
const PEER_PREFIX = 'LIGHTWARS-';

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<BluetoothCharacteristicLike>;
      }>;
    }>;
    disconnect: () => void;
  };
  addEventListener: (event: string, listener: () => void) => void;
}

interface BluetoothCharacteristicLike {
  value?: DataView;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue: (data: BufferSource) => Promise<void>;
  startNotifications: () => Promise<BluetoothCharacteristicLike>;
  addEventListener: (event: string, listener: () => void) => void;
}

function generateLocalId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function generateRoomCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export class NetworkManager {
  public readonly localId: string;
  public remoteId = '';
  public roomCode = '';
  public role: ConnectionRole = 'none';
  public transport: TransportType = 'ONLINE';
  public status: ConnectionStatus = 'idle';
  public subMode: MatchSubMode = 'duel';
  public pingMs = 0;

  private peer: Peer | null = null;
  private fastConn: DataConnection | null = null;
  private reliableConn: DataConnection | null = null;
  private pingTimer = 0;
  private lastRoomJoined = '';
  private retryAttempts = 0;

  // Web Bluetooth state
  private btDevice: BluetoothDeviceLike | null = null;
  private btWriteChar: BluetoothCharacteristicLike | null = null;
  private btNotifyChar: BluetoothCharacteristicLike | null = null;
  private btRxBuffer = '';
  private readonly textEncoder = new TextEncoder();
  private readonly textDecoder = new TextDecoder();

  // Idempotency guard for reliable hit/event packets
  private readonly seenEventIds = new Set<string>();

  constructor(private readonly callbacks: NetworkCallbacks) {
    this.localId = generateLocalId();
  }

  public isConnected(): boolean {
    return this.status === 'connected';
  }

  public isHost(): boolean {
    return this.role === 'host';
  }

  public isBluetoothSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  public getInviteUrl(): string {
    if (!this.roomCode) return window.location.href;
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.roomCode);
    url.searchParams.set('mode', this.subMode);
    if (this.transport === 'LOCAL') {
      url.searchParams.set('local', '1');
    } else {
      url.searchParams.delete('local');
    }
    return url.toString();
  }

  private setStatus(status: ConnectionStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, message);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.status === 'connected') {
        this.send({ type: 'PING', t: performance.now() }, false);
      }
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
  }

  public async hostRoom(
    transport: 'ONLINE' | 'LOCAL',
    subMode: MatchSubMode,
    attempt = 0
  ): Promise<string> {
    this.disconnect(true);
    this.transport = transport;
    this.role = 'host';
    this.subMode = subMode;
    this.roomCode = generateRoomCode();
    this.setStatus('connecting', `Creating room ${this.roomCode}...`);

    return new Promise((resolve, reject) => {
      const peerId = `${PEER_PREFIX}${this.roomCode}`;
      const peer = new Peer(peerId, { debug: 0 });
      this.peer = peer;

      const failTimeout = window.setTimeout(() => {
        if (this.status === 'connecting') {
          this.setStatus('error', 'Signaling server timed out. Check your connection.');
          reject(new Error('Signaling timeout'));
        }
      }, 10000);

      peer.on('open', () => {
        window.clearTimeout(failTimeout);
        this.retryAttempts = 0;
        this.setStatus('waiting', `Waiting for opponent to enter ${this.roomCode}`);
        resolve(this.roomCode);
      });

      peer.on('connection', (conn) => {
        if (conn.label === 'fast') {
          this.attachFastConnection(conn);
        } else {
          this.attachReliableConnection(conn);
        }
      });

      peer.on('error', (err) => {
        window.clearTimeout(failTimeout);
        const type = (err as { type?: string }).type || '';
        if (type === 'unavailable-id' && attempt < 4) {
          peer.destroy();
          this.peer = null;
          this.hostRoom(transport, subMode, attempt + 1).then(resolve).catch(reject);
          return;
        }
        this.setStatus('error', err.message || 'Unable to host room.');
        reject(err);
      });

      peer.on('disconnected', () => {
        if (this.status === 'connected' || this.status === 'waiting') {
          this.setStatus('disconnected', 'Connection interrupted.');
          this.callbacks.onPeerDisconnected();
        }
      });
    });
  }

  public async joinRoom(
    rawCode: string,
    transport: 'ONLINE' | 'LOCAL'
  ): Promise<void> {
    const cleanCode = rawCode.replace(/\D/g, '').slice(0, 4);
    if (cleanCode.length !== 4) {
      this.setStatus('error', 'Enter a valid 4-digit room code.');
      return;
    }

    this.disconnect(true);
    this.transport = transport;
    this.role = 'guest';
    this.roomCode = cleanCode;
    this.lastRoomJoined = cleanCode;
    this.setStatus('connecting', `Connecting to room ${cleanCode}...`);

    return new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 0 });
      this.peer = peer;

      const failTimeout = window.setTimeout(() => {
        if (this.status === 'connecting') {
          this.setStatus('error', `Room ${cleanCode} not found or unreachable.`);
          reject(new Error('Join timeout'));
        }
      }, 11000);

      peer.on('open', () => {
        const targetId = `${PEER_PREFIX}${cleanCode}`;
        const reliable = peer.connect(targetId, {
          label: 'reliable',
          reliable: true,
          serialization: 'json',
        });
        const fast = peer.connect(targetId, {
          label: 'fast',
          reliable: false,
          serialization: 'json',
        });

        this.attachReliableConnection(reliable, () => {
          window.clearTimeout(failTimeout);
          this.send({ type: 'HELLO', id: this.localId, subMode: this.subMode }, true);
          resolve();
        });
        this.attachFastConnection(fast);
      });

      peer.on('error', (err) => {
        window.clearTimeout(failTimeout);
        const type = (err as { type?: string }).type || '';
        const msg =
          type === 'peer-unavailable'
            ? `Room ${cleanCode} was not found.`
            : err.message || 'Connection failed.';
        this.setStatus('error', msg);
        reject(err);
      });
    });
  }

  private attachFastConnection(conn: DataConnection): void {
    this.fastConn = conn;
    conn.on('data', (data) => {
      this.handleIncomingData(data);
    });
    conn.on('close', () => {
      if (this.fastConn === conn) {
        this.fastConn = null;
      }
    });
  }

  private attachReliableConnection(conn: DataConnection, onOpen?: () => void): void {
    this.reliableConn = conn;

    conn.on('open', () => {
      this.setStatus('connected', 'Connected to peer');
      this.startPingLoop();
      this.send({ type: 'HELLO', id: this.localId, subMode: this.subMode }, true);
      onOpen?.();
    });

    conn.on('data', (data) => {
      this.handleIncomingData(data);
    });

    conn.on('close', () => {
      this.stopPingLoop();
      if (this.reliableConn === conn) {
        this.reliableConn = null;
      }
      if (this.status === 'connected') {
        this.setStatus('disconnected', 'Opponent disconnected.');
        this.callbacks.onPeerDisconnected();
      }
    });

    conn.on('error', () => {
      this.setStatus('error', 'Data channel error occurred.');
    });
  }

  public async connectBluetooth(): Promise<{ ok: boolean; error?: string }> {
    if (!this.isBluetoothSupported()) {
      const msg =
        'Web Bluetooth is unavailable in this browser. Use Local Wi-Fi / Hotspot Room or QR Code instead.';
      this.setStatus('error', msg);
      return { ok: false, error: msg };
    }

    this.disconnect(true);
    this.transport = 'BT';
    this.role = 'guest';
    this.setStatus('connecting', 'Scanning for nearby Bluetooth host...');

    try {
      const navBt = (navigator as unknown as {
        bluetooth: {
          requestDevice: (opts: {
            filters?: Array<{ services: string[] }>;
            acceptAllDevices?: boolean;
            optionalServices?: string[];
          }) => Promise<BluetoothDeviceLike>;
        };
      }).bluetooth;

      const device = await navBt.requestDevice({
        filters: [{ services: [BLE_SERVICE_UUID] }],
        optionalServices: [BLE_SERVICE_UUID],
      });

      this.btDevice = device;
      device.addEventListener('gattserverdisconnected', () => {
        if (this.status === 'connected') {
          this.setStatus('disconnected', 'Bluetooth link lost.');
          this.callbacks.onPeerDisconnected();
        }
      });

      if (!device.gatt) {
        throw new Error('Selected device does not expose a GATT server.');
      }

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(BLE_SERVICE_UUID);
      this.btWriteChar = await service.getCharacteristic(BLE_RX_CHAR_UUID);
      this.btNotifyChar = await service.getCharacteristic(BLE_TX_CHAR_UUID);

      await this.btNotifyChar.startNotifications();
      this.btNotifyChar.addEventListener('characteristicvaluechanged', () => {
        const value = this.btNotifyChar?.value;
        if (!value) return;
        this.btRxBuffer += this.textDecoder.decode(value);
        let nlIdx = this.btRxBuffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = this.btRxBuffer.slice(0, nlIdx).trim();
          this.btRxBuffer = this.btRxBuffer.slice(nlIdx + 1);
          if (line) {
            try {
              const parsed = JSON.parse(line);
              this.handleIncomingData(parsed);
            } catch {
              // Ignore malformed partial chunk
            }
          }
          nlIdx = this.btRxBuffer.indexOf('\n');
        }
      });

      this.roomCode = 'BLE';
      this.setStatus('connected', `Paired with ${device.name || 'Nearby Device'}`);
      this.startPingLoop();
      this.send({ type: 'HELLO', id: this.localId, subMode: this.subMode }, true);
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotFoundError'
          ? 'No Light Wars Bluetooth host found nearby. Use Local Wi-Fi / Hotspot Room to pair any two phones instantly.'
          : err instanceof Error
          ? err.message
          : 'Bluetooth pairing failed.';
      this.setStatus('error', msg);
      return { ok: false, error: msg };
    }
  }

  public async reconnect(): Promise<void> {
    if (this.retryAttempts >= 3) {
      this.setStatus('error', 'Max reconnect attempts reached. Start a new room.');
      return;
    }
    this.retryAttempts += 1;
    if (this.transport === 'BT') {
      await this.connectBluetooth();
      return;
    }
    if (this.role === 'guest' && this.lastRoomJoined) {
      await this.joinRoom(this.lastRoomJoined, this.transport);
      return;
    }
    if (this.role === 'host') {
      await this.hostRoom(this.transport, this.subMode);
    }
  }

  private handleIncomingData(raw: unknown): void {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
    const packet = raw as NetworkPacket;

    if (packet.type === 'PING') {
      this.send({ type: 'PONG', t: packet.t }, false);
      return;
    }

    if (packet.type === 'PONG') {
      const rtt = Math.max(1, Math.round(performance.now() - packet.t));
      this.pingMs = this.pingMs === 0 ? rtt : Math.round(this.pingMs * 0.65 + rtt * 0.35);
      this.callbacks.onPingUpdate(this.pingMs);
      return;
    }

    if (packet.type === 'HELLO') {
      const wasEmpty = !this.remoteId;
      this.remoteId = packet.id;
      if (this.role === 'guest') {
        this.subMode = packet.subMode;
      }
      if (wasEmpty) {
        this.callbacks.onPeerConnected(packet.id);
      }
      this.callbacks.onPacket(packet);
      return;
    }

    if (packet.type === 'HIT_EVENT') {
      if (this.seenEventIds.has(packet.eventId)) return;
      this.seenEventIds.add(packet.eventId);
      if (this.seenEventIds.size > 160) {
        const first = this.seenEventIds.values().next().value;
        if (first) this.seenEventIds.delete(first);
      }
    }

    this.callbacks.onPacket(packet);
  }

  public send(packet: NetworkPacket, reliable = true): void {
    if (this.status !== 'connected' && packet.type !== 'HELLO') return;

    if (this.transport === 'BT') {
      if (!this.btWriteChar) return;
      const encoded = this.textEncoder.encode(`${JSON.stringify(packet)}\n`);
      if (this.btWriteChar.writeValueWithoutResponse && !reliable) {
        this.btWriteChar.writeValueWithoutResponse(encoded).catch(() => {});
      } else {
        this.btWriteChar.writeValue(encoded).catch(() => {});
      }
      return;
    }

    const conn = reliable
      ? this.reliableConn
      : this.fastConn && this.fastConn.open
      ? this.fastConn
      : this.reliableConn;

    if (conn && conn.open) {
      try {
        conn.send(packet);
      } catch {
        // Ignore transient channel closure
      }
    }
  }

  public disconnect(silent = false): void {
    this.stopPingLoop();
    this.seenEventIds.clear();

    if (this.fastConn) {
      try {
        this.fastConn.close();
      } catch {
        // Ignore
      }
      this.fastConn = null;
    }
    if (this.reliableConn) {
      try {
        this.reliableConn.close();
      } catch {
        // Ignore
      }
      this.reliableConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
    if (this.btDevice?.gatt?.connected) {
      try {
        this.btDevice.gatt.disconnect();
      } catch {
        // Ignore
      }
    }
    this.btDevice = null;
    this.btWriteChar = null;
    this.btNotifyChar = null;
    this.btRxBuffer = '';
    this.remoteId = '';
    this.pingMs = 0;

    if (!silent) {
      this.role = 'none';
      this.roomCode = '';
      this.setStatus('idle');
    }
  }

  public dispose(): void {
    this.disconnect(true);
  }
}
