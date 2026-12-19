# AR ARENA 

A fast-paced **WebAR sci-fi combat game** built with **Vite, TypeScript, and Three.js**. Battle glowing neon drones solo or duel friends in **1v1 PvP** and **Co-op Waves** right inside your physical room—or play from anywhere using the built-in Desktop Simulator Mode.

![Tech Stack](https://img.shields.io/badge/Three.js-black?style=for-the-badge&logo=three.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![WebXR](https://img.shields.io/badge/WebXR-AR-00F0FF?style=for-the-badge)

## Features

- **Dual Mode Support**
  - **AR Mode (WebXR):** Uses camera pass-through (`immersive-ar`) and hit-testing so glowing drones, shields, and light beams appear anchored in your real-world room.
  - **Desktop Simulator Mode:** Automatically falls back to a cyberpunk grid arena with mouse-aim and WASD controls on desktop or unsupported browsers.
- **Multiplayer (Local & Online)**
  - **Online Mode:** Zero-backend peer-to-peer connection via **PeerJS (WebRTC DataChannel)** using shareable 4-digit Room Codes.
  - **Local Mode:** Attempts **Web Bluetooth API** pairing on supported Chromium browsers, with an automatic **Local Wi-Fi / Hotspot Room Code** fallback for iOS Safari, Firefox, and cross-device play.
  - **Game Modes:** Play **Solo**, **1v1 Duel (PvP)**, or **Co-op Waves**.
- **Combat & Mechanics**
  - **Rapid Light Bolts:** Tap or Left Click for fast cyan pulse shots with swept collision detection.
  - **Charged Laser Beam:** Hold or Right Click / `E` to unleash a continuous high-damage beam (consumes energy meter).
  - **Energy Shield:** Press `Spacebar` or tap the shield button to deflect incoming enemy bolts.
  - **Telegraphed Enemy AI:** Orbiting neon drones charge up visually and audibly before firing, giving you time to physically sidestep or block.
- **Procedural Audio & VFX**
  - Synthesized laser zaps, charge risers, shield hums, and explosions via the **Web Audio API** (zero external audio assets required).
  - Additive-blended neon bolts, particle bursts, camera shake, damage vignettes, and off-screen threat indicators.

## Controls

| Action | Mobile / AR Mode | Desktop Simulator |
| :--- | :--- | :--- |
| **Aim** | Move your device physically | Move Mouse (Pointer Lock / Drag) |
| **Move / Dodge** | Physically sidestep | `W` `A` `S` `D` |
| **Primary Fire** | Tap Fire button | Left Click |
| **Charged Beam** | Hold Fire / Beam button | Hold Right Click or `E` |
| **Energy Shield** | Tap Shield button | `Spacebar` |

## Tech Stack

- **Rendering & AR:** [Three.js](https://threejs.org/) & WebXR Device API
- **Language & Build:** TypeScript + [Vite](https://vitejs.dev/)
- **Multiplayer:** [PeerJS](https://peerjs.com/) (WebRTC) + Web Bluetooth API
- **Audio:** Web Audio API (procedural synthesis)

## Project Structure

```text
light-wars-ar/
├── src/
│   ├── game/
│   │   ├── AudioEngine.ts      # Procedural Web Audio synthesizer
│   │   ├── Entities.ts         # Player, drone, bolt, and particle pools
│   │   ├── GameEngine.ts       # Core loop, wave spawning, and collisions
│   │   ├── HUD.ts              # Sci-fi overlay, lobby modal, and touch controls
│   │   ├── NetworkManager.ts   # PeerJS (WebRTC) + Web Bluetooth multiplayer layer
│   │   └── SceneManager.ts     # Three.js renderer, WebXR setup, and Simulator room
│   └── main.ts                 # App entry point
├── index.html
├── package.json
└── tsconfig.json
