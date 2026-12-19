import QRCode from 'qrcode';
import type {
  ConnectionStatus,
  MatchSubMode,
  TransportType,
} from './NetworkManager';

export type HudScreenState = 'title' | 'lobby' | 'playing' | 'paused' | 'gameover';
export type LobbyModeTab = 'solo' | 'local' | 'online';

export interface ThreatIndicatorData {
  angleRad: number;
  urgent: boolean;
  distance: number;
}

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  shieldActive: boolean;
  shieldCooldownRatio: number;
  score: number;
  multiplier: number;
  wave: number;
  muted: boolean;
  isAR: boolean;
  beamActive: boolean;
  enemiesRemaining: number;
  isCameraAR?: boolean;
  isMultiplayer: boolean;
  mpSubMode: MatchSubMode;
  mpTransport: TransportType;
  mpPingMs: number;
  mpOpponentHp: number;
  mpOpponentScore: number;
  mpStatus: ConnectionStatus;
}

export interface GameOverStats {
  score: number;
  highScore: number;
  isNewRecord: boolean;
  wave: number;
  kills: number;
  deflections: number;
  isMultiplayer?: boolean;
  mpSubMode?: MatchSubMode;
  wonMatch?: boolean | null;
  opponentScore?: number;
  opponentHp?: number;
}

export interface HudCallbacks {
  onStartSimulator: () => void;
  onStartAR: () => void;
  onOpenLobby: (tab: 'local' | 'online') => void;
  onCloseLobby: () => void;
  onLobbySubModeChange: (subMode: MatchSubMode) => void;
  onHostGame: (transport: 'LOCAL' | 'ONLINE', subMode: MatchSubMode) => void;
  onJoinGame: (code: string, transport: 'LOCAL' | 'ONLINE') => void;
  onScanBluetooth: () => void;
  onStartHostedMatch: (useAR: boolean) => void;
  onReconnect: () => void;
  onDisconnectMP: () => void;
  onCopyInviteLink: () => Promise<boolean>;
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onRematch: () => void;
  onMainMenu: () => void;
  onToggleMute: () => void;
  onTouchFireStart: () => void;
  onTouchFireEnd: () => void;
  onTouchBeamStart: () => void;
  onTouchBeamEnd: () => void;
  onTouchShield: () => void;
  onRecenterAR: () => void;
}

export class HUD {
  public readonly root: HTMLElement;
  private readonly playingLayer: HTMLElement;
  private readonly titleModal: HTMLElement;
  private readonly lobbyModal: HTMLElement;
  private readonly pauseModal: HTMLElement;
  private readonly gameOverModal: HTMLElement;
  private readonly damageVignette: HTMLElement;
  private readonly shieldTint: HTMLElement;
  private readonly waveBanner: HTMLElement;
  private readonly arBanner: HTMLElement;
  private readonly mpDisconnectBanner: HTMLElement;
  private readonly hitMarker: HTMLElement;
  private readonly crosshair: HTMLElement;
  private readonly beamArc: SVGCircleElement;
  private readonly arStatusNote: HTMLElement;
  private readonly pointerHint: HTMLElement;
  private readonly exitArBtn: HTMLButtonElement;
  private readonly recenterArBtn: HTMLButtonElement;

  // Solo / Shared playing stats
  private readonly hpBar: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly energyBar: HTMLElement;
  private readonly energyText: HTMLElement;
  private readonly shieldBar: HTMLElement;
  private readonly shieldLabel: HTMLElement;
  private readonly scoreText: HTMLElement;
  private readonly multiplierText: HTMLElement;
  private readonly waveText: HTMLElement;
  private readonly enemiesText: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly muteIconOn: SVGElement;
  private readonly muteIconOff: SVGElement;
  private readonly touchControls: HTMLElement;
  private readonly titleHighScore: HTMLElement;

  // Live Multiplayer Corner Badge
  private readonly mpBadge: HTMLElement;
  private readonly mpTypeTag: HTMLElement;
  private readonly mpPingText: HTMLElement;
  private readonly mpOppLabel: HTMLElement;
  private readonly mpOppValue: HTMLElement;
  private readonly mpOppBarWrap: HTMLElement;
  private readonly mpOppBar: HTMLElement;

  // Lobby elements
  private readonly tabSolo: HTMLButtonElement;
  private readonly tabLocal: HTMLButtonElement;
  private readonly tabOnline: HTMLButtonElement;
  private readonly subDuelBtn: HTMLButtonElement;
  private readonly subCoopBtn: HTMLButtonElement;
  private readonly btSection: HTMLElement;
  private readonly btNote: HTMLElement;
  private readonly btScanBtn: HTMLButtonElement;
  private readonly hostCodeBox: HTMLElement;
  private readonly hostCodeText: HTMLElement;
  private readonly hostQrImg: HTMLImageElement;
  private readonly hostQrWrap: HTMLElement;
  private readonly copyLinkBtn: HTMLButtonElement;
  private readonly joinInput: HTMLInputElement;
  private readonly lobbyStatusText: HTMLElement;
  private readonly lobbyStartRow: HTMLElement;
  private readonly lobbyStartSimBtn: HTMLButtonElement;
  private readonly lobbyStartArBtn: HTMLButtonElement;
  private readonly lobbyReconnectBtn: HTMLButtonElement;
  private readonly lobbyArCheckbox: HTMLInputElement;

  // Game Over fields
  private readonly goTitle: HTMLElement;
  private readonly goScore: HTMLElement;
  private readonly goScoreLabel: HTMLElement;
  private readonly goHighScore: HTMLElement;
  private readonly goHighScoreLabel: HTMLElement;
  private readonly goRecordNote: HTMLElement;
  private readonly goWave: HTMLElement;
  private readonly goWaveLabel: HTMLElement;
  private readonly goKills: HTMLElement;
  private readonly goDeflections: HTMLElement;
  private readonly restartBtn: HTMLButtonElement;

  private activeLobbyTab: 'local' | 'online' = 'online';
  private activeSubMode: MatchSubMode = 'duel';
  private isRematchMode = false;

  // Pooled threat indicator DOM nodes
  private readonly threatPool: HTMLElement[] = [];
  private hitMarkerTimer = 0;
  private damageFlashLevel = 0;
  private waveBannerTimer = 0;
  private crosshairRecoil = 0;

  constructor(parent: HTMLElement, private readonly callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'fixed inset-0 z-10 pointer-events-none overflow-hidden';

    this.root.innerHTML = `
      <!-- Edge damage vignette & active shield rim -->
      <div data-role="damage-vignette" class="lw-vignette fixed inset-0 pointer-events-none" style="opacity:0"></div>
      <div data-role="shield-tint" class="lw-shield-tint fixed inset-0 pointer-events-none" style="opacity:0"></div>

      <!-- Playing HUD perimeter overlay -->
      <div data-role="playing-layer" class="hidden fixed inset-0 pointer-events-none flex flex-col justify-between lw-safe-pad sm:p-5">
        <!-- Top perimeter row -->
        <div class="flex items-start justify-between gap-3">
          <!-- Health & Energy (top-left) -->
          <div class="flex flex-col gap-2 w-44 sm:w-56">
            <div class="bg-[#070c18]/86 border border-white/15 rounded-lg px-3 py-2">
              <div class="flex items-center justify-between text-[11px] font-medium tracking-wider text-slate-300 mb-1">
                <span>Hull Integrity</span>
                <span data-role="hp-text" class="lw-display lw-tabular text-white font-semibold">100</span>
              </div>
              <div class="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                <div data-role="hp-bar" class="h-full bg-[#00f0ff] transition-transform duration-100 origin-left" style="transform:scaleX(1)"></div>
              </div>
            </div>
            <div class="bg-[#070c18]/86 border border-white/15 rounded-lg px-3 py-2">
              <div class="flex items-center justify-between text-[11px] font-medium tracking-wider text-slate-300 mb-1">
                <span>Beam Charge</span>
                <span data-role="energy-text" class="lw-display lw-tabular text-[#00f0ff] font-semibold">100%</span>
              </div>
              <div class="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                <div data-role="energy-bar" class="h-full bg-[#ff7a18] transition-transform duration-75 origin-left" style="transform:scaleX(1)"></div>
              </div>
            </div>

            <!-- Live Multiplayer Status Corner Badge -->
            <div data-role="mp-badge" class="hidden bg-[#070c18]/90 border border-[#ff2a85]/45 rounded-lg px-3 py-2 pointer-events-auto">
              <div class="flex items-center justify-between gap-2 text-[11px] mb-1">
                <span class="flex items-center gap-1.5">
                  <span data-role="mp-type-tag" class="lw-display font-bold text-[#00f0ff] tracking-wider">ONLINE</span>
                  <span aria-hidden="true" class="text-white/25">·</span>
                  <span data-role="mp-ping-text" class="lw-display lw-tabular text-slate-300">-- ms</span>
                </span>
                <button data-role="mp-leave-btn" type="button" class="text-[10px] text-pink-300 hover:text-white cursor-pointer underline-offset-2 hover:underline">
                  Leave
                </button>
              </div>
              <div class="flex items-center justify-between text-[11px] text-slate-300">
                <span data-role="mp-opp-label">Opponent HP</span>
                <span data-role="mp-opp-value" class="lw-display lw-tabular text-white font-semibold">100</span>
              </div>
              <div data-role="mp-opp-bar-wrap" class="mt-1 h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                <div data-role="mp-opp-bar" class="h-full bg-[#ff2a85] transition-transform duration-100 origin-left" style="transform:scaleX(1)"></div>
              </div>
            </div>
          </div>

          <!-- Center top announcements -->
          <div class="flex flex-col items-center pointer-events-none text-center">
            <div data-role="wave-banner" class="opacity-0 transition-opacity duration-300 lw-display text-xl sm:text-2xl font-bold tracking-[0.22em] text-[#00f0ff]">
              WAVE 1
            </div>
            <div data-role="ar-banner" class="hidden mt-1 px-3 py-1 bg-[#070c18]/86 border border-[#00f0ff]/40 rounded text-[11px] text-cyan-200 tracking-wide">
              Tap surface to anchor or aim to begin
            </div>
            <div data-role="mp-disconnect-banner" class="hidden pointer-events-auto mt-2 px-3.5 py-2 bg-[#1e0b14]/95 border border-[#ff2e4c]/60 rounded-lg text-xs text-rose-100 flex items-center gap-3">
              <span>Opponent disconnected</span>
              <button data-role="banner-reconnect-btn" type="button" class="px-2.5 py-1 bg-[#ff2a85] hover:bg-[#ff4f9a] text-white font-semibold rounded cursor-pointer">
                Reconnect
              </button>
            </div>
          </div>

          <!-- Score, Wave & Actions (top-right) -->
          <div class="flex flex-col items-end gap-2">
            <div class="flex items-center gap-2">
              <div class="bg-[#070c18]/86 border border-white/15 rounded-lg px-3.5 py-2 text-right">
                <div class="flex items-center justify-end gap-2 text-[11px] text-slate-300 tracking-wider">
                  <span data-role="wave-text" class="lw-display lw-tabular text-cyan-300 font-semibold">Wave 1</span>
                  <span aria-hidden="true" class="text-white/30">·</span>
                  <span data-role="enemies-text" class="lw-display lw-tabular text-slate-300">0 Left</span>
                </div>
                <div class="flex items-baseline justify-end gap-2 mt-0.5">
                  <span data-role="multiplier-text" class="hidden lw-display lw-tabular text-xs font-semibold text-[#ff7a18]">×2</span>
                  <span data-role="score-text" class="lw-display lw-tabular text-2xl leading-none font-bold text-white">0</span>
                </div>
              </div>
              <button data-role="mute-btn" type="button" aria-label="Toggle audio" class="pointer-events-auto lw-grid-btn w-10 h-10 flex items-center justify-center bg-[#070c18]/86 hover:bg-[#0f172a] border border-white/15 rounded-lg text-slate-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#00f0ff]">
                <svg data-role="mute-on" class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
                </svg>
                <svg data-role="mute-off" class="hidden w-5 h-5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                  <line x1="23" y1="9" x2="17" y2="15"></line>
                  <line x1="17" y1="9" x2="23" y2="15"></line>
                </svg>
              </button>
              <button data-role="pause-btn" type="button" aria-label="Pause game" class="pointer-events-auto lw-grid-btn w-10 h-10 flex items-center justify-center bg-[#070c18]/86 hover:bg-[#0f172a] border border-white/15 rounded-lg text-slate-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#00f0ff]">
                <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="6" y="4" width="4" height="16"></rect>
                  <rect x="14" y="4" width="4" height="16"></rect>
                </svg>
              </button>
            </div>
            <div class="flex items-center gap-1.5">
              <button data-role="recenter-ar-btn" type="button" class="hidden pointer-events-auto lw-grid-btn px-3 py-1.5 text-xs font-medium bg-[#070c18]/90 hover:bg-[#0f2238] border border-[#00f0ff]/45 text-cyan-200 rounded-md cursor-pointer">
                Recenter
              </button>
              <button data-role="exit-ar-btn" type="button" class="hidden pointer-events-auto lw-grid-btn px-3 py-1.5 text-xs font-medium bg-[#070c18]/90 hover:bg-[#1a1020] border border-[#ff2a85]/45 text-pink-200 rounded-md cursor-pointer">
                Exit AR
              </button>
            </div>
          </div>
        </div>

        <!-- Center crosshair & hit marker -->
        <div class="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center">
          <div data-role="crosshair" class="relative w-16 h-16 flex items-center justify-center transition-transform duration-75">
            <svg class="w-16 h-16" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="22" stroke="rgba(0,240,255,0.28)" stroke-width="1.2" />
              <circle data-role="beam-arc" cx="32" cy="32" r="22" stroke="#00f0ff" stroke-width="2.4" stroke-dasharray="138.23" stroke-dashoffset="0" stroke-linecap="round" transform="rotate(-90 32 32)" />
              <line x1="32" y1="15" x2="32" y2="23" stroke="#00f0ff" stroke-width="1.8" />
              <line x1="32" y1="41" x2="32" y2="49" stroke="#00f0ff" stroke-width="1.8" />
              <line x1="15" y1="32" x2="23" y2="32" stroke="#00f0ff" stroke-width="1.8" />
              <line x1="41" y1="32" x2="49" y2="32" stroke="#00f0ff" stroke-width="1.8" />
              <circle cx="32" cy="32" r="2" fill="#ffffff" />
            </svg>
            <svg data-role="hit-marker" class="absolute inset-0 w-16 h-16 opacity-0 transition-opacity duration-75" viewBox="0 0 64 64" fill="none">
              <line x1="20" y1="20" x2="26" y2="26" stroke="#ff2a85" stroke-width="2.6" stroke-linecap="round" />
              <line x1="44" y1="20" x2="38" y2="26" stroke="#ff2a85" stroke-width="2.6" stroke-linecap="round" />
              <line x1="20" y1="44" x2="26" y2="38" stroke="#ff2a85" stroke-width="2.6" stroke-linecap="round" />
              <line x1="44" y1="44" x2="38" y2="38" stroke="#ff2a85" stroke-width="2.6" stroke-linecap="round" />
            </svg>
          </div>
        </div>

        <!-- Off-screen threat indicator container -->
        <div data-role="threat-layer" class="fixed inset-0 pointer-events-none"></div>

        <!-- Bottom perimeter row: Shield status & touch controls -->
        <div class="flex items-end justify-between gap-4">
          <div class="bg-[#070c18]/86 border border-white/15 rounded-lg px-3.5 py-2 w-44 sm:w-52">
            <div class="flex items-center justify-between text-[11px] font-medium tracking-wider mb-1">
              <span class="text-slate-300">Shield</span>
              <span data-role="shield-label" class="lw-display lw-tabular text-[#00f0ff] font-semibold">Ready</span>
            </div>
            <div class="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
              <div data-role="shield-bar" class="h-full bg-[#00f0ff] origin-left" style="transform:scaleX(1)"></div>
            </div>
          </div>

          <div data-role="pointer-hint" class="hidden md:block text-[11px] text-slate-300/80 tracking-wide bg-[#070c18]/78 border border-white/10 rounded px-3 py-1.5">
            Click / Drag Aim · Right-Click or E Beam · Space Shield · WASD Move
          </div>

          <!-- Responsive mobile / touch combat buttons -->
          <div data-role="touch-controls" class="pointer-events-auto flex items-center gap-2">
            <button data-role="touch-shield" type="button" class="lw-grid-btn w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#070c18]/88 border border-[#00f0ff]/45 text-cyan-200 flex flex-col items-center justify-center text-[10px] font-semibold cursor-pointer active:bg-[#00f0ff]/30">
              <span>Shield</span>
            </button>
            <button data-role="touch-beam" type="button" class="lw-grid-btn w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#070c18]/88 border border-[#ff7a18]/50 text-orange-200 flex flex-col items-center justify-center text-[10px] font-semibold cursor-pointer active:bg-[#ff7a18]/30">
              <span>Beam</span>
            </button>
            <button data-role="touch-fire" type="button" class="lw-grid-btn w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#00f0ff]/20 border-2 border-[#00f0ff] text-white flex flex-col items-center justify-center text-[11px] font-bold cursor-pointer active:bg-[#00f0ff]/45">
              <span>Fire</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Title / Start screen modal -->
      <div data-role="title-modal" class="fixed inset-0 pointer-events-auto flex flex-col items-center justify-center lw-safe-modal p-6 bg-gradient-to-b from-[#050811]/35 via-[#050811]/55 to-[#050811]/82 overflow-y-auto">
        <div class="w-full max-w-xl flex flex-col items-center text-center">
          <svg class="w-full max-w-[440px] h-auto mb-3" viewBox="0 0 460 124" fill="none" role="img" aria-label="Light Wars AR">
            <polygon points="230,6 250,24 230,42 210,24" fill="none" stroke="#00f0ff" stroke-width="2.4" />
            <polygon points="230,14 241,24 230,34 219,24" fill="#ff2a85" fill-opacity="0.9" />
            <line x1="90" y1="24" x2="196" y2="24" stroke="#00f0ff" stroke-width="1.5" stroke-opacity="0.6" />
            <line x1="264" y1="24" x2="370" y2="24" stroke="#ff2a85" stroke-width="1.5" stroke-opacity="0.6" />
            <text x="230" y="92" text-anchor="middle" fill="#ffffff" font-family="Oxanium, system-ui, sans-serif" font-size="52" font-weight="700" letter-spacing="6">LIGHT WARS</text>
            <text x="230" y="118" text-anchor="middle" fill="#00f0ff" font-family="Oxanium, system-ui, sans-serif" font-size="18" font-weight="600" letter-spacing="14">AR COMBAT</text>
          </svg>

          <!-- Mode Selector bar -->
          <div class="inline-flex items-center gap-1 p-1 bg-[#070c18]/88 border border-white/15 rounded-lg mb-5">
            <button data-role="title-mode-solo" type="button" class="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#00f0ff] text-[#040914] cursor-pointer whitespace-nowrap">
              Solo
            </button>
            <button data-role="title-mode-local" type="button" class="px-3.5 py-1.5 text-xs font-semibold rounded-md text-slate-300 hover:text-white cursor-pointer whitespace-nowrap">
              Local (Bluetooth / Nearby)
            </button>
            <button data-role="title-mode-online" type="button" class="px-3.5 py-1.5 text-xs font-semibold rounded-md text-slate-300 hover:text-white cursor-pointer whitespace-nowrap">
              Online (Room Code)
            </button>
          </div>

          <p class="text-sm sm:text-base text-slate-300 max-w-md mb-6 leading-relaxed">
            Battle orbiting neon drones solo, team up in Co-op Waves, or face off in real-time 1v1 Duels over AR or Simulator Mode.
          </p>

          <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 w-full max-w-md mb-3">
            <button data-role="start-sim-btn" type="button" class="lw-grid-btn flex-1 px-6 py-3.5 rounded-lg bg-[#00f0ff] hover:bg-[#4ff7ff] text-[#040914] lw-display font-bold text-sm tracking-wider cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-white">
              Play Simulator Mode
            </button>
            <button data-role="start-ar-btn" type="button" class="lw-grid-btn flex-1 px-6 py-3.5 rounded-lg bg-[#0c1528]/92 hover:bg-[#16233f] border border-[#ff2a85]/70 text-white lw-display font-bold text-sm tracking-wider cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#ff2a85]">
              Start AR Mode
            </button>
          </div>

          <p data-role="ar-status-note" class="text-xs text-slate-400 min-h-[1.25rem] mb-3"></p>

          <div class="flex items-center gap-4 text-xs text-slate-300/90 border-t border-white/10 pt-3.5">
            <span data-role="title-high-score" class="lw-display lw-tabular">Best Score: 0</span>
            <span aria-hidden="true" class="text-white/25">·</span>
            <span>WebXR · PeerJS · Web Bluetooth</span>
          </div>

          <p class="mt-4 text-[11px] text-slate-400 tracking-wide">
            Click / Tap Fire · Hold Right-Click / E Beam · Space Shield · WASD Move · Esc Pause
          </p>
        </div>
      </div>

      <!-- Multiplayer Lobby modal -->
      <div data-role="lobby-modal" class="hidden fixed inset-0 pointer-events-auto flex items-center justify-center lw-safe-modal p-4 bg-[#050811]/80 overflow-y-auto">
        <div class="w-full max-w-xl bg-[#091020]/98 border border-[#00f0ff]/30 rounded-xl p-5 sm:p-6 my-auto">
          <div class="flex items-center justify-between gap-4 mb-4">
            <h2 class="lw-display text-xl sm:text-2xl font-bold tracking-wider text-white">Multiplayer Lobby</h2>
            <button data-role="lobby-close-btn" type="button" class="lw-grid-btn px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white border border-white/15 rounded-md cursor-pointer">
              Back
            </button>
          </div>

          <!-- Transport mode selector -->
          <div class="flex items-center gap-1 p-1 bg-white/5 border border-white/10 rounded-lg mb-4">
            <button data-role="tab-solo" type="button" class="flex-1 py-2 text-xs font-semibold rounded-md text-slate-300 hover:text-white cursor-pointer whitespace-nowrap">
              Solo
            </button>
            <button data-role="tab-local" type="button" class="flex-1 py-2 text-xs font-semibold rounded-md text-slate-300 hover:text-white cursor-pointer whitespace-nowrap">
              Local (BT / Nearby)
            </button>
            <button data-role="tab-online" type="button" class="flex-1 py-2 text-xs font-semibold rounded-md bg-[#00f0ff] text-[#040914] cursor-pointer whitespace-nowrap">
              Online (Room Code)
            </button>
          </div>

          <!-- Sub-mode toggle -->
          <div class="flex items-center justify-between gap-3 mb-4 pb-4 border-b border-white/10">
            <span class="text-xs font-medium text-slate-300">Match Mode</span>
            <div class="flex items-center gap-1 p-1 bg-white/5 border border-white/10 rounded-lg">
              <button data-role="sub-duel" type="button" class="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#ff2a85] text-white cursor-pointer whitespace-nowrap">
                1v1 Duel
              </button>
              <button data-role="sub-coop" type="button" class="px-3.5 py-1.5 text-xs font-semibold rounded-md text-slate-300 hover:text-white cursor-pointer whitespace-nowrap">
                Co-op Waves
              </button>
            </div>
          </div>

          <!-- Local Bluetooth Section (visible on Local tab) -->
          <div data-role="bt-section" class="hidden mb-4 p-3.5 bg-white/[0.04] border border-white/10 rounded-lg">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div class="text-xs font-semibold text-white">Direct Bluetooth Pairing</div>
                <p data-role="bt-note" class="text-[11px] text-slate-400 mt-0.5 leading-snug">
                  Scan for a nearby BLE peripheral or use Local Wi-Fi / Hotspot Room below for instant phone-to-phone play.
                </p>
              </div>
              <button data-role="bt-scan-btn" type="button" class="lw-grid-btn shrink-0 px-3.5 py-2 rounded-lg bg-[#0c1a30] hover:bg-[#142847] border border-[#00f0ff]/45 text-cyan-200 text-xs font-semibold cursor-pointer whitespace-nowrap">
                Scan Nearby Bluetooth Device
              </button>
            </div>
          </div>

          <!-- Host & Join two-column panel -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mb-4">
            <!-- Host panel -->
            <div class="bg-white/[0.03] border border-white/10 rounded-lg p-4 flex flex-col justify-between">
              <div>
                <div class="text-xs font-semibold text-white mb-1">Host Game</div>
                <p class="text-[11px] text-slate-400 mb-3">Generate a 4-digit room code or QR link to invite a nearby or online opponent.</p>
                <div data-role="host-code-box" class="hidden mb-3 p-3 bg-[#050811] border border-[#00f0ff]/40 rounded-lg text-center">
                  <div class="text-[10px] tracking-widest text-slate-400 mb-0.5">ROOM CODE</div>
                  <div data-role="host-code-text" class="lw-display lw-tabular text-3xl font-bold tracking-[0.28em] text-[#00f0ff]">----</div>
                  <div data-role="host-qr-wrap" class="hidden mt-2.5 flex justify-center">
                    <img data-role="host-qr-img" alt="Room Invite QR Code" class="w-28 h-28 rounded bg-white p-1" />
                  </div>
                  <button data-role="copy-link-btn" type="button" class="mt-2.5 w-full py-1.5 rounded bg-white/10 hover:bg-white/16 text-[11px] font-semibold text-white cursor-pointer">
                    Copy Invite Link
                  </button>
                </div>
              </div>
              <button data-role="host-btn" type="button" class="lw-grid-btn w-full py-2.5 rounded-lg bg-[#00f0ff] hover:bg-[#4ff7ff] text-[#040914] lw-display font-bold text-xs tracking-wider cursor-pointer">
                Host Game
              </button>
            </div>

            <!-- Join panel -->
            <div class="bg-white/[0.03] border border-white/10 rounded-lg p-4 flex flex-col justify-between">
              <div>
                <div class="text-xs font-semibold text-white mb-1">Join Game</div>
                <p class="text-[11px] text-slate-400 mb-3">Enter the host's 4-digit room code to connect directly via WebRTC.</p>
                <input data-role="join-input" type="text" inputmode="numeric" maxlength="4" placeholder="0000" aria-label="4-digit room code" class="w-full mb-3 px-3 py-2.5 rounded-lg bg-[#050811] border border-white/20 focus:border-[#00f0ff] outline-none text-center lw-display lw-tabular text-2xl font-bold tracking-[0.35em] text-white placeholder:text-slate-600" />
              </div>
              <button data-role="join-btn" type="button" class="lw-grid-btn w-full py-2.5 rounded-lg bg-[#ff2a85] hover:bg-[#ff4f9a] text-white lw-display font-bold text-xs tracking-wider cursor-pointer">
                Connect
              </button>
            </div>
          </div>

          <!-- Status line & Launch row -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-white/10">
            <div class="flex items-center gap-2">
              <p data-role="lobby-status-text" class="text-xs text-slate-300">Choose Host or Join to start.</p>
              <button data-role="lobby-reconnect-btn" type="button" class="hidden text-xs font-semibold text-[#00f0ff] hover:underline cursor-pointer">
                Reconnect
              </button>
            </div>
            <label class="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer shrink-0">
              <input data-role="lobby-ar-checkbox" type="checkbox" class="accent-[#00f0ff]" />
              <span>Prefer AR Mode</span>
            </label>
          </div>

          <div data-role="lobby-start-row" class="hidden mt-4 flex flex-col sm:flex-row gap-2.5">
            <button data-role="lobby-start-sim-btn" type="button" class="lw-grid-btn flex-1 py-3 rounded-lg bg-[#00f0ff] hover:bg-[#4ff7ff] text-[#040914] lw-display font-bold text-xs tracking-wider cursor-pointer">
              Launch Simulator Match
            </button>
            <button data-role="lobby-start-ar-btn" type="button" class="lw-grid-btn flex-1 py-3 rounded-lg bg-[#0c1528] hover:bg-[#16233f] border border-[#ff2a85]/70 text-white lw-display font-bold text-xs tracking-wider cursor-pointer">
              Launch AR Match
            </button>
          </div>
        </div>
      </div>

      <!-- Pause modal -->
      <div data-role="pause-modal" class="hidden fixed inset-0 pointer-events-auto flex items-center justify-center p-6 bg-[#050811]/72">
        <div class="w-full max-w-sm bg-[#091020]/96 border border-white/15 rounded-xl p-6 text-center">
          <h2 class="lw-display text-2xl font-bold tracking-widest text-white mb-5">Paused</h2>
          <div class="flex flex-col gap-2.5">
            <button data-role="resume-btn" type="button" class="lw-grid-btn w-full py-3 rounded-lg bg-[#00f0ff] hover:bg-[#4ff7ff] text-[#040914] lw-display font-bold text-sm tracking-wider cursor-pointer">
              Resume
            </button>
            <button data-role="pause-restart-btn" type="button" class="lw-grid-btn w-full py-3 rounded-lg bg-white/10 hover:bg-white/16 border border-white/15 text-white text-sm font-semibold cursor-pointer">
              Restart
            </button>
            <button data-role="pause-menu-btn" type="button" class="lw-grid-btn w-full py-2.5 rounded-lg text-slate-300 hover:text-white text-sm cursor-pointer">
              Main Menu
            </button>
          </div>
        </div>
      </div>

      <!-- Game Over / Match Over modal -->
      <div data-role="gameover-modal" class="hidden fixed inset-0 pointer-events-auto flex items-center justify-center p-6 bg-[#050811]/78">
        <div class="w-full max-w-md bg-[#091020]/96 border border-[#ff2a85]/40 rounded-xl p-7 text-center">
          <h2 data-role="go-title" class="lw-display text-3xl font-bold tracking-widest text-white">Game Over</h2>
          <p data-role="go-record-note" class="hidden mt-1.5 text-xs font-semibold tracking-wider text-[#ff7a18]">
            New High Score
          </p>

          <div class="mt-6 mb-6 grid grid-cols-2 gap-3 text-left">
            <div class="bg-white/5 border border-white/10 rounded-lg p-3">
              <div data-role="go-score-label" class="text-[11px] text-slate-400">Final Score</div>
              <div data-role="go-score" class="lw-display lw-tabular text-2xl font-bold text-[#00f0ff] mt-0.5">0</div>
            </div>
            <div class="bg-white/5 border border-white/10 rounded-lg p-3">
              <div data-role="go-high-score-label" class="text-[11px] text-slate-400">Best Score</div>
              <div data-role="go-high-score" class="lw-display lw-tabular text-2xl font-bold text-white mt-0.5">0</div>
            </div>
            <div class="bg-white/5 border border-white/10 rounded-lg p-3">
              <div data-role="go-wave-label" class="text-[11px] text-slate-400">Wave Reached</div>
              <div data-role="go-wave" class="lw-display lw-tabular text-lg font-semibold text-white mt-0.5">1</div>
            </div>
            <div class="bg-white/5 border border-white/10 rounded-lg p-3">
              <div class="text-[11px] text-slate-400">Drones / Deflects</div>
              <div class="lw-display lw-tabular text-lg font-semibold text-white mt-0.5">
                <span data-role="go-kills">0</span>
                <span class="text-slate-500"> / </span>
                <span data-role="go-deflections">0</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row gap-2.5">
            <button data-role="restart-btn" type="button" class="lw-grid-btn flex-1 py-3 rounded-lg bg-[#00f0ff] hover:bg-[#4ff7ff] text-[#040914] lw-display font-bold text-sm tracking-wider cursor-pointer">
              Play Again
            </button>
            <button data-role="gameover-menu-btn" type="button" class="lw-grid-btn flex-1 py-3 rounded-lg bg-white/10 hover:bg-white/16 border border-white/15 text-white text-sm font-semibold cursor-pointer">
              Main Menu
            </button>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(this.root);

    const q = <T extends Element>(role: string): T =>
      this.root.querySelector(`[data-role="${role}"]`) as T;

    this.playingLayer = q('playing-layer');
    this.titleModal = q('title-modal');
    this.lobbyModal = q('lobby-modal');
    this.pauseModal = q('pause-modal');
    this.gameOverModal = q('gameover-modal');
    this.damageVignette = q('damage-vignette');
    this.shieldTint = q('shield-tint');
    this.waveBanner = q('wave-banner');
    this.arBanner = q('ar-banner');
    this.mpDisconnectBanner = q('mp-disconnect-banner');
    this.hitMarker = q('hit-marker');
    this.crosshair = q('crosshair');
    this.beamArc = q('beam-arc');
    this.arStatusNote = q('ar-status-note');
    this.pointerHint = q('pointer-hint');
    this.exitArBtn = q('exit-ar-btn');
    this.recenterArBtn = q('recenter-ar-btn');

    this.hpBar = q('hp-bar');
    this.hpText = q('hp-text');
    this.energyBar = q('energy-bar');
    this.energyText = q('energy-text');
    this.shieldBar = q('shield-bar');
    this.shieldLabel = q('shield-label');
    this.scoreText = q('score-text');
    this.multiplierText = q('multiplier-text');
    this.waveText = q('wave-text');
    this.enemiesText = q('enemies-text');
    this.muteBtn = q('mute-btn');
    this.muteIconOn = q('mute-on');
    this.muteIconOff = q('mute-off');
    this.touchControls = q('touch-controls');
    this.titleHighScore = q('title-high-score');

    this.mpBadge = q('mp-badge');
    this.mpTypeTag = q('mp-type-tag');
    this.mpPingText = q('mp-ping-text');
    this.mpOppLabel = q('mp-opp-label');
    this.mpOppValue = q('mp-opp-value');
    this.mpOppBarWrap = q('mp-opp-bar-wrap');
    this.mpOppBar = q('mp-opp-bar');

    this.tabSolo = q('tab-solo');
    this.tabLocal = q('tab-local');
    this.tabOnline = q('tab-online');
    this.subDuelBtn = q('sub-duel');
    this.subCoopBtn = q('sub-coop');
    this.btSection = q('bt-section');
    this.btNote = q('bt-note');
    this.btScanBtn = q('bt-scan-btn');
    this.hostCodeBox = q('host-code-box');
    this.hostCodeText = q('host-code-text');
    this.hostQrImg = q('host-qr-img');
    this.hostQrWrap = q('host-qr-wrap');
    this.copyLinkBtn = q('copy-link-btn');
    this.joinInput = q('join-input');
    this.lobbyStatusText = q('lobby-status-text');
    this.lobbyStartRow = q('lobby-start-row');
    this.lobbyStartSimBtn = q('lobby-start-sim-btn');
    this.lobbyStartArBtn = q('lobby-start-ar-btn');
    this.lobbyReconnectBtn = q('lobby-reconnect-btn');
    this.lobbyArCheckbox = q('lobby-ar-checkbox');

    this.goTitle = q('go-title');
    this.goScore = q('go-score');
    this.goScoreLabel = q('go-score-label');
    this.goHighScore = q('go-high-score');
    this.goHighScoreLabel = q('go-high-score-label');
    this.goRecordNote = q('go-record-note');
    this.goWave = q('go-wave');
    this.goWaveLabel = q('go-wave-label');
    this.goKills = q('go-kills');
    this.goDeflections = q('go-deflections');
    this.restartBtn = q('restart-btn');

    const threatLayer = q<HTMLElement>('threat-layer');
    for (let i = 0; i < 10; i++) {
      const el = document.createElement('div');
      el.className = 'fixed left-1/2 top-1/2 w-7 h-7 -ml-3.5 -mt-3.5 pointer-events-none hidden';
      el.innerHTML = `<svg viewBox="0 0 28 28" class="w-full h-full" fill="none">
        <path d="M14 3 L23 21 L14 17 L5 21 Z" fill="#ff2a85" fill-opacity="0.9" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round" />
      </svg>`;
      threatLayer.appendChild(el);
      this.threatPool.push(el);
    }

    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouch) {
      this.touchControls.classList.add('md:hidden');
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    const q = <T extends Element>(role: string): T =>
      this.root.querySelector(`[data-role="${role}"]`) as T;

    // Title screen
    q<HTMLButtonElement>('start-sim-btn').addEventListener('click', () => {
      this.callbacks.onStartSimulator();
    });
    q<HTMLButtonElement>('start-ar-btn').addEventListener('click', () => {
      this.callbacks.onStartAR();
    });
    q<HTMLButtonElement>('title-mode-local').addEventListener('click', () => {
      this.setLobbyTab('local');
      this.callbacks.onOpenLobby('local');
    });
    q<HTMLButtonElement>('title-mode-online').addEventListener('click', () => {
      this.setLobbyTab('online');
      this.callbacks.onOpenLobby('online');
    });

    // Lobby navigation
    q<HTMLButtonElement>('lobby-close-btn').addEventListener('click', () => {
      this.callbacks.onCloseLobby();
    });
    this.tabSolo.addEventListener('click', () => {
      this.callbacks.onCloseLobby();
    });
    this.tabLocal.addEventListener('click', () => {
      this.setLobbyTab('local');
    });
    this.tabOnline.addEventListener('click', () => {
      this.setLobbyTab('online');
    });

    // Sub-mode toggle
    this.subDuelBtn.addEventListener('click', () => {
      this.setSubMode('duel');
      this.callbacks.onLobbySubModeChange('duel');
    });
    this.subCoopBtn.addEventListener('click', () => {
      this.setSubMode('coop');
      this.callbacks.onLobbySubModeChange('coop');
    });

    // Bluetooth scan
    this.btScanBtn.addEventListener('click', () => {
      this.callbacks.onScanBluetooth();
    });

    // Host & Join
    q<HTMLButtonElement>('host-btn').addEventListener('click', () => {
      this.callbacks.onHostGame(this.activeLobbyTab === 'local' ? 'LOCAL' : 'ONLINE', this.activeSubMode);
    });
    q<HTMLButtonElement>('join-btn').addEventListener('click', () => {
      this.callbacks.onJoinGame(this.joinInput.value, this.activeLobbyTab === 'local' ? 'LOCAL' : 'ONLINE');
    });
    this.joinInput.addEventListener('input', () => {
      this.joinInput.value = this.joinInput.value.replace(/\D/g, '').slice(0, 4);
    });
    this.joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.joinInput.value.length === 4) {
        this.callbacks.onJoinGame(this.joinInput.value, this.activeLobbyTab === 'local' ? 'LOCAL' : 'ONLINE');
      }
    });

    this.copyLinkBtn.addEventListener('click', async () => {
      const ok = await this.callbacks.onCopyInviteLink();
      this.copyLinkBtn.textContent = ok ? 'Copied Invite Link' : 'Copy Failed';
      window.setTimeout(() => {
        this.copyLinkBtn.textContent = 'Copy Invite Link';
      }, 1600);
    });

    this.lobbyStartSimBtn.addEventListener('click', () => {
      this.callbacks.onStartHostedMatch(false);
    });
    this.lobbyStartArBtn.addEventListener('click', () => {
      this.callbacks.onStartHostedMatch(true);
    });
    this.lobbyReconnectBtn.addEventListener('click', () => {
      this.callbacks.onReconnect();
    });

    // In-game MP actions
    q<HTMLButtonElement>('mp-leave-btn').addEventListener('click', () => {
      this.callbacks.onDisconnectMP();
    });
    q<HTMLButtonElement>('banner-reconnect-btn').addEventListener('click', () => {
      this.callbacks.onReconnect();
    });

    // Pause / Game Over / Mute
    q<HTMLButtonElement>('pause-btn').addEventListener('click', () => {
      this.callbacks.onPause();
    });
    q<HTMLButtonElement>('resume-btn').addEventListener('click', () => {
      this.callbacks.onResume();
    });
    q<HTMLButtonElement>('pause-restart-btn').addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    q<HTMLButtonElement>('pause-menu-btn').addEventListener('click', () => {
      this.callbacks.onMainMenu();
    });
    this.restartBtn.addEventListener('click', () => {
      if (this.isRematchMode) this.callbacks.onRematch();
      else this.callbacks.onRestart();
    });
    q<HTMLButtonElement>('gameover-menu-btn').addEventListener('click', () => {
      this.callbacks.onMainMenu();
    });
    this.muteBtn.addEventListener('click', () => {
      this.callbacks.onToggleMute();
    });
    this.recenterArBtn.addEventListener('click', () => {
      this.callbacks.onRecenterAR();
    });
    this.exitArBtn.addEventListener('click', () => {
      this.callbacks.onMainMenu();
    });

    // Touch combat buttons
    const stopProp = (e: Event) => e.stopPropagation();

    const touchFire = q<HTMLButtonElement>('touch-fire');
    touchFire.addEventListener('pointerdown', (e) => {
      stopProp(e);
      e.preventDefault();
      this.callbacks.onTouchFireStart();
    });
    touchFire.addEventListener('pointerup', (e) => {
      stopProp(e);
      this.callbacks.onTouchFireEnd();
    });
    touchFire.addEventListener('pointercancel', (e) => {
      stopProp(e);
      this.callbacks.onTouchFireEnd();
    });
    touchFire.addEventListener('pointerleave', () => {
      this.callbacks.onTouchFireEnd();
    });

    const touchBeam = q<HTMLButtonElement>('touch-beam');
    touchBeam.addEventListener('pointerdown', (e) => {
      stopProp(e);
      e.preventDefault();
      this.callbacks.onTouchBeamStart();
    });
    touchBeam.addEventListener('pointerup', (e) => {
      stopProp(e);
      this.callbacks.onTouchBeamEnd();
    });
    touchBeam.addEventListener('pointercancel', (e) => {
      stopProp(e);
      this.callbacks.onTouchBeamEnd();
    });
    touchBeam.addEventListener('pointerleave', () => {
      this.callbacks.onTouchBeamEnd();
    });

    const touchShield = q<HTMLButtonElement>('touch-shield');
    touchShield.addEventListener('pointerdown', (e) => {
      stopProp(e);
      e.preventDefault();
      this.callbacks.onTouchShield();
    });
  }

  public setLobbyTab(tab: 'local' | 'online'): void {
    this.activeLobbyTab = tab;
    const isLocal = tab === 'local';
    this.btSection.classList.toggle('hidden', !isLocal);

    this.tabLocal.className = `flex-1 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
      isLocal ? 'bg-[#00f0ff] text-[#040914]' : 'text-slate-300 hover:text-white'
    }`;
    this.tabOnline.className = `flex-1 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
      !isLocal ? 'bg-[#00f0ff] text-[#040914]' : 'text-slate-300 hover:text-white'
    }`;
  }

  public setSubMode(subMode: MatchSubMode): void {
    this.activeSubMode = subMode;
    const isDuel = subMode === 'duel';
    this.subDuelBtn.className = `px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
      isDuel ? 'bg-[#ff2a85] text-white' : 'text-slate-300 hover:text-white'
    }`;
    this.subCoopBtn.className = `px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
      !isDuel ? 'bg-[#00f0ff] text-[#040914]' : 'text-slate-300 hover:text-white'
    }`;
  }

  public setBluetoothSupport(supported: boolean): void {
    if (supported) {
      this.btNote.textContent =
        'Chromium Web Bluetooth detected. Pair with a BLE host device, or use Local Wi-Fi / Hotspot Room + QR code below.';
      this.btScanBtn.textContent = 'Scan Nearby Bluetooth Device';
      this.btScanBtn.disabled = false;
      this.btScanBtn.classList.remove('opacity-50');
    } else {
      this.btNote.textContent =
        'Apple iOS Safari / Firefox block Web Bluetooth. Use Local Wi-Fi / Hotspot Room + QR Code below to pair instantly.';
      this.btScanBtn.textContent = 'Use QR / Room Code Below';
      this.btScanBtn.disabled = false;
      this.btScanBtn.classList.add('opacity-75');
    }
  }

  public prefillJoinCode(code: string): void {
    this.joinInput.value = code.replace(/\D/g, '').slice(0, 4);
  }

  public prefersARInLobby(): boolean {
    return this.lobbyArCheckbox.checked;
  }

  public setLobbyHostCode(code: string, inviteUrl: string, showQr: boolean): void {
    if (!code) {
      this.hostCodeBox.classList.add('hidden');
      this.hostQrWrap.classList.add('hidden');
      return;
    }
    this.hostCodeText.textContent = code;
    this.hostCodeBox.classList.remove('hidden');

    if (showQr) {
      QRCode.toDataURL(inviteUrl, { width: 160, margin: 1 })
        .then((dataUrl) => {
          this.hostQrImg.src = dataUrl;
          this.hostQrWrap.classList.remove('hidden');
        })
        .catch(() => {
          this.hostQrWrap.classList.add('hidden');
        });
    } else {
      this.hostQrWrap.classList.add('hidden');
    }
  }

  public setLobbyStatus(status: ConnectionStatus, message: string, isHost: boolean): void {
    this.lobbyStatusText.textContent = message;
    if (status === 'error' || status === 'disconnected') {
      this.lobbyStatusText.className = 'text-xs text-rose-300';
      this.lobbyReconnectBtn.classList.remove('hidden');
    } else if (status === 'connected') {
      this.lobbyStatusText.className = 'text-xs text-cyan-300 font-semibold';
      this.lobbyReconnectBtn.classList.add('hidden');
    } else {
      this.lobbyStatusText.className = 'text-xs text-slate-300';
      this.lobbyReconnectBtn.classList.add('hidden');
    }

    // Show launch buttons once connected and player is host (guest waits for MATCH_START)
    const showLaunch = status === 'connected' && isHost;
    this.lobbyStartRow.classList.toggle('hidden', !showLaunch);
  }

  public setARSupportStatus(
    webXRSupported: boolean,
    message?: string,
    cameraARSupported = false,
    isIOS = false
  ): void {
    if (message) {
      this.arStatusNote.textContent = message;
      this.arStatusNote.className = 'text-xs text-amber-300 min-h-[1.25rem] mb-3';
      return;
    }
    if (webXRSupported) {
      this.arStatusNote.textContent = 'WebXR AR supported on this device.';
      this.arStatusNote.className = 'text-xs text-cyan-300 min-h-[1.25rem] mb-3';
    } else if (cameraARSupported && isIOS) {
      this.arStatusNote.textContent = 'iOS Camera AR & Gyroscope mode ready.';
      this.arStatusNote.className = 'text-xs text-cyan-300 min-h-[1.25rem] mb-3';
    } else if (cameraARSupported) {
      this.arStatusNote.textContent = 'Camera AR pass-through ready (WebXR optional).';
      this.arStatusNote.className = 'text-xs text-cyan-300 min-h-[1.25rem] mb-3';
    } else {
      this.arStatusNote.textContent = 'Desktop detected — use Simulator Mode or open on a mobile phone over HTTPS.';
      this.arStatusNote.className = 'text-xs text-slate-400 min-h-[1.25rem] mb-3';
    }
  }

  public setARAnchorBanner(visible: boolean): void {
    this.arBanner.classList.toggle('hidden', !visible);
  }

  public setScreen(state: HudScreenState, highScore = 0): void {
    this.titleModal.classList.toggle('hidden', state !== 'title');
    this.lobbyModal.classList.toggle('hidden', state !== 'lobby');
    this.playingLayer.classList.toggle('hidden', state !== 'playing');
    this.pauseModal.classList.toggle('hidden', state !== 'paused');
    this.gameOverModal.classList.toggle('hidden', state !== 'gameover');

    if (state === 'title') {
      this.titleHighScore.textContent = `Best Score: ${highScore.toLocaleString()}`;
      this.damageVignette.style.opacity = '0';
      this.shieldTint.style.opacity = '0';
      this.mpDisconnectBanner.classList.add('hidden');
      for (const el of this.threatPool) el.classList.add('hidden');
    }
  }

  public setGameOverStats(stats: GameOverStats): void {
    this.isRematchMode = Boolean(stats.isMultiplayer);

    if (stats.isMultiplayer && stats.mpSubMode === 'duel') {
      this.goTitle.textContent = stats.wonMatch ? 'Victory' : stats.wonMatch === false ? 'Defeat' : 'Match Over';
      this.goScoreLabel.textContent = 'Your Score';
      this.goHighScoreLabel.textContent = 'Opponent Score';
      this.goScore.textContent = stats.score.toLocaleString();
      this.goHighScore.textContent = (stats.opponentScore ?? 0).toLocaleString();
      this.goWaveLabel.textContent = 'Opponent HP';
      this.goWave.textContent = String(Math.max(0, Math.ceil(stats.opponentHp ?? 0)));
      this.goRecordNote.classList.add('hidden');
      this.restartBtn.textContent = 'Rematch';
    } else if (stats.isMultiplayer && stats.mpSubMode === 'coop') {
      this.goTitle.textContent = 'Co-op Complete';
      this.goScoreLabel.textContent = 'Your Score';
      this.goHighScoreLabel.textContent = 'Partner Score';
      this.goScore.textContent = stats.score.toLocaleString();
      this.goHighScore.textContent = (stats.opponentScore ?? 0).toLocaleString();
      this.goWaveLabel.textContent = 'Wave Reached';
      this.goWave.textContent = String(stats.wave);
      this.goRecordNote.classList.toggle('hidden', !stats.wonMatch);
      this.goRecordNote.textContent = stats.wonMatch ? 'Top Co-op Scorer' : '';
      this.restartBtn.textContent = 'Rematch';
    } else {
      this.goTitle.textContent = 'Game Over';
      this.goScoreLabel.textContent = 'Final Score';
      this.goHighScoreLabel.textContent = 'Best Score';
      this.goScore.textContent = stats.score.toLocaleString();
      this.goHighScore.textContent = stats.highScore.toLocaleString();
      this.goWaveLabel.textContent = 'Wave Reached';
      this.goWave.textContent = String(stats.wave);
      this.goRecordNote.textContent = 'New High Score';
      this.goRecordNote.classList.toggle('hidden', !stats.isNewRecord);
      this.restartBtn.textContent = 'Play Again';
    }

    this.goKills.textContent = String(stats.kills);
    this.goDeflections.textContent = String(stats.deflections);
  }

  public triggerBannerText(text: string): void {
    this.waveBanner.textContent = text;
    this.waveBanner.style.opacity = '1';
    this.waveBannerTimer = 2.1;
  }

  public triggerWaveBanner(wave: number): void {
    this.triggerBannerText(`WAVE ${wave}`);
  }

  public triggerHitMarker(kill = false): void {
    const color = kill ? '#ff7a18' : '#ff2a85';
    this.hitMarker.querySelectorAll('line').forEach((line) => {
      line.setAttribute('stroke', color);
    });
    this.hitMarker.style.opacity = '1';
    this.hitMarkerTimer = kill ? 0.16 : 0.1;
  }

  public triggerCrosshairRecoil(): void {
    this.crosshairRecoil = Math.min(1.25, this.crosshairRecoil + 0.18);
  }

  public triggerDamageFlash(intensity = 0.85): void {
    this.damageFlashLevel = Math.min(1, Math.max(this.damageFlashLevel, intensity));
  }

  public updateEffects(dt: number): void {
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) {
        this.hitMarker.style.opacity = '0';
      }
    }

    if (this.damageFlashLevel > 0.01) {
      this.damageFlashLevel = Math.max(0, this.damageFlashLevel - dt * 2.6);
      this.damageVignette.style.opacity = String(this.damageFlashLevel);
    } else if (this.damageVignette.style.opacity !== '0') {
      this.damageVignette.style.opacity = '0';
    }

    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer -= dt;
      if (this.waveBannerTimer <= 0) {
        this.waveBanner.style.opacity = '0';
      }
    }

    if (this.crosshairRecoil > 0.005) {
      this.crosshairRecoil = Math.max(0, this.crosshairRecoil - dt * 2.4);
      const scale = 1 + this.crosshairRecoil;
      this.crosshair.style.transform = `scale(${scale.toFixed(3)})`;
    } else if (this.crosshair.style.transform !== 'scale(1)') {
      this.crosshair.style.transform = 'scale(1)';
    }
  }

  public updateStats(data: HudSnapshot): void {
    const hpRatio = Math.max(0, Math.min(1, data.hp / data.maxHp));
    this.hpBar.style.transform = `scaleX(${hpRatio.toFixed(3)})`;
    this.hpBar.className = `h-full transition-transform duration-100 origin-left ${
      hpRatio < 0.3 ? 'bg-[#ff2e4c]' : hpRatio < 0.6 ? 'bg-[#ff7a18]' : 'bg-[#00f0ff]'
    }`;
    this.hpText.textContent = String(Math.ceil(data.hp));

    const enRatio = Math.max(0, Math.min(1, data.energy / data.maxEnergy));
    this.energyBar.style.transform = `scaleX(${enRatio.toFixed(3)})`;
    this.energyBar.className = `h-full transition-transform duration-75 origin-left ${
      data.beamActive ? 'bg-[#ffffff]' : enRatio >= 0.2 ? 'bg-[#00f0ff]' : 'bg-[#ff7a18]'
    }`;
    this.energyText.textContent = `${Math.round(enRatio * 100)}%`;

    const circumference = 138.23;
    this.beamArc.style.strokeDashoffset = String(circumference * (1 - enRatio));
    this.beamArc.setAttribute('stroke', enRatio >= 0.2 ? '#00f0ff' : '#ff7a18');

    this.shieldBar.style.transform = `scaleX(${Math.max(0, Math.min(1, data.shieldCooldownRatio)).toFixed(3)})`;
    if (data.shieldActive) {
      this.shieldLabel.textContent = 'Active';
      this.shieldLabel.className = 'lw-display lw-tabular text-white font-semibold';
      this.shieldTint.style.opacity = '1';
    } else if (data.shieldCooldownRatio >= 0.99) {
      this.shieldLabel.textContent = 'Ready';
      this.shieldLabel.className = 'lw-display lw-tabular text-[#00f0ff] font-semibold';
      this.shieldTint.style.opacity = '0';
    } else {
      this.shieldLabel.textContent = 'Charging';
      this.shieldLabel.className = 'lw-display lw-tabular text-slate-400 font-semibold';
      this.shieldTint.style.opacity = '0';
    }

    this.scoreText.textContent = data.score.toLocaleString();
    if (data.isMultiplayer && data.mpSubMode === 'duel') {
      this.waveText.textContent = '1v1 Duel';
      this.enemiesText.textContent = 'PvP';
    } else {
      this.waveText.textContent = `Wave ${data.wave}`;
      this.enemiesText.textContent = `${data.enemiesRemaining} Left`;
    }

    if (data.multiplier > 1) {
      this.multiplierText.classList.remove('hidden');
      this.multiplierText.textContent = `×${data.multiplier}`;
    } else {
      this.multiplierText.classList.add('hidden');
    }

    // Multiplayer Corner Badge
    this.mpBadge.classList.toggle('hidden', !data.isMultiplayer);
    if (data.isMultiplayer) {
      this.mpTypeTag.textContent = data.mpTransport;
      this.mpPingText.textContent = data.mpPingMs > 0 ? `${data.mpPingMs} ms` : '-- ms';
      if (data.mpSubMode === 'duel') {
        this.mpOppLabel.textContent = 'Opponent HP';
        this.mpOppValue.textContent = String(Math.max(0, Math.ceil(data.mpOpponentHp)));
        this.mpOppBarWrap.classList.remove('hidden');
        this.mpOppBar.style.transform = `scaleX(${Math.max(0, Math.min(1, data.mpOpponentHp / 100)).toFixed(3)})`;
      } else {
        this.mpOppLabel.textContent = 'Partner Score';
        this.mpOppValue.textContent = data.mpOpponentScore.toLocaleString();
        this.mpOppBarWrap.classList.add('hidden');
      }
      this.mpDisconnectBanner.classList.toggle('hidden', data.mpStatus !== 'disconnected');
    } else {
      this.mpDisconnectBanner.classList.add('hidden');
    }

    this.muteIconOn.classList.toggle('hidden', data.muted);
    this.muteIconOff.classList.toggle('hidden', !data.muted);

    this.exitArBtn.classList.toggle('hidden', !data.isAR);
    this.recenterArBtn.classList.toggle('hidden', !data.isCameraAR);
    this.pointerHint.classList.toggle('md:hidden', data.isAR);
  }

  public updateThreatIndicators(threats: ThreatIndicatorData[]): void {
    const rx = Math.min(window.innerWidth * 0.38, 340);
    const ry = Math.min(window.innerHeight * 0.35, 250);

    for (let i = 0; i < this.threatPool.length; i++) {
      const el = this.threatPool[i];
      if (i >= threats.length) {
        el.classList.add('hidden');
        continue;
      }

      const t = threats[i];
      const x = Math.sin(t.angleRad) * rx;
      const y = -Math.cos(t.angleRad) * ry;
      const rotDeg = (t.angleRad * 180) / Math.PI;
      const scale = t.urgent ? 1.2 : 0.92;

      el.classList.remove('hidden');
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rotDeg.toFixed(1)}deg) scale(${scale})`;

      const path = el.querySelector('path');
      if (path) {
        path.setAttribute('fill', t.urgent ? '#ff7a18' : '#ff2a85');
      }
    }
  }

  public dispose(): void {
    this.root.parentNode?.removeChild(this.root);
  }
}
