import './index.css';
import { GameEngine } from './game/GameEngine';

let activeEngine: GameEngine | null = null;

export function mountLightWars(container: HTMLElement): () => void {
  if (activeEngine) {
    activeEngine.dispose();
    activeEngine = null;
  }

  const mount = document.createElement('div');
  mount.className = 'lw-canvas-mount';
  container.innerHTML = '';
  container.appendChild(mount);

  const engine = new GameEngine(mount);
  activeEngine = engine;

  return () => {
    engine.dispose();
    if (activeEngine === engine) {
      activeEngine = null;
    }
    if (mount.parentNode === container) {
      container.removeChild(mount);
    }
  };
}

const rootEl = document.getElementById('root');
if (rootEl) {
  mountLightWars(rootEl);
}
