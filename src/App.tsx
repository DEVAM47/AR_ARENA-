/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import { GameEngine } from './game/GameEngine';

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const engine = new GameEngine(el);
    return () => {
      engine.dispose();
    };
  }, []);

  return <div ref={containerRef} className="lw-canvas-mount" />;
}
