import { canRematch, type GameState } from '@masinute/shared';
import type { GameTransport } from '../net/GameTransport';
import { el } from './el';
import { button, setButtonStyle, setText } from './html';
import { eliminationText } from './MatchExperience';

export class RematchControls {
  private readonly elimination = el('div', { class: 'rematch-elimination' });
  private readonly status = el('div', { class: 'rematch-status', attrs: { role: 'status' } });
  private readonly ready = button('🔄 Revanșă', () => {
    const me = this.transport.getState().players[this.transport.playerId];
    if (me) this.transport.send({ type: 'rematchReady', ready: !me.rematchReady });
  }, 'primary', 'medium');
  private readonly start = button('▶ Începe revanșa', () => this.transport.send({ type: 'rematch' }), 'play', 'medium');
  private readonly lobby = button('Înapoi în lobby', () => this.transport.send({ type: 'lobby' }), 'ghost', 'small');
  readonly root = el('div', { class: 'rematch-controls' }, [
    this.elimination,
    this.status,
    el('div', { class: 'rematch-buttons' }, [this.ready, this.start, this.lobby]),
  ]);

  constructor(private readonly transport: GameTransport) {}

  update(state: Readonly<GameState>): void {
    const me = state.players[this.transport.playerId];
    const host = state.hostId === this.transport.playerId;
    const pending = Object.values(state.players).filter((p) => !p.isBot && !p.left && !p.rematchReady);
    const allReady = canRematch(state, state.hostId);
    const connected = this.transport.connectionStatus() === 'connected';
    const isReady = !!me?.rematchReady;
    this.ready.hidden = !me || me.left;
    this.ready.disabled = !connected;
    setButtonStyle(this.ready, isReady ? 'play' : 'primary');
    setText(this.ready, isReady ? '✓ Gata · Anulează' : '🔄 Revanșă');
    this.start.hidden = !host || !allReady;
    this.start.disabled = !connected;
    this.lobby.hidden = !host;
    this.lobby.disabled = !connected;
    setText(this.elimination, me?.outReason ? eliminationText(state, me) : '');
    setText(
      this.status,
      !me
        ? 'Intri la revanșă dacă se eliberează un loc.'
        : pending.length
          ? `Mai așteptăm: ${pending.map((p) => p.name).join(', ')}`
          : allReady
            ? 'Toți jucătorii sunt gata de revanșă!'
            : 'E nevoie de cel puțin două mașinuțe. Revino în lobby.',
    );
  }
}
