import Phaser from 'phaser';
import type { GameTransport } from '../net/GameTransport';
import { drawSalinaBackdrop } from '../render/SalinaArena';
import { ensureTextures } from '../render/textures';
import { drawWinterBackdrop } from '../render/WinterArena';
import { LobbyScreen } from '../screens/lobby';
import { drawBackdrop } from '../ui/backdrop';
import { phaserHost } from './phaserHost';

export interface LobbySceneData {
  transport: GameTransport;
}

/** The room's lobby (screens/lobby.ts) over the selected arena's scenery. */
export class LobbyScene extends Phaser.Scene {
  private transport!: GameTransport;
  private screen!: LobbyScreen;
  private classic: Phaser.GameObjects.Layer | undefined;
  private winter: Phaser.GameObjects.Layer | undefined;
  private salina: Phaser.GameObjects.Layer | undefined;

  constructor() {
    super('lobby');
  }

  init(data: LobbySceneData): void {
    this.transport = data.transport;
  }

  create(): void {
    ensureTextures(this);
    this.classic = this.winter = this.salina = undefined;
    this.syncBackdrop();
    this.screen = new LobbyScreen(phaserHost(this), this.transport);
  }

  update(time: number, delta: number): void {
    this.screen.update(time, delta);
    if (this.transport.getState().phase === 'lobby') this.syncBackdrop();
  }

  private syncBackdrop(): void {
    const map = this.transport.getState().arenaMap;
    if (map === 'winter') this.winter ??= drawWinterBackdrop(this);
    else if (map === 'salina') this.salina ??= drawSalinaBackdrop(this);
    else this.classic ??= drawBackdrop(this);
    this.winter?.setVisible(map === 'winter');
    this.salina?.setVisible(map === 'salina');
    this.classic?.setVisible(map === 'classic');
  }
}
