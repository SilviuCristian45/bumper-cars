import {
  COUNTDOWN_TICKS, PU_GHOST, REACTION_COOLDOWN_TICKS, SPECTATOR_REACTIONS, TICK_RATE,
  roundVariant, sortedPlayers, ticksUntilShrink, type GameEvent, type GameState, type PlayerState, type SpectatorReaction,
} from '@masinute/shared';
import type { GameTransport } from '../net/GameTransport';
import { el } from './el';
import { button, dialogOpen, setText } from './html';

const REACTION_TEXT: Record<SpectatorReaction, { icon: string; label: string }> = {
  horn: { icon: '📣', label: 'Claxon' },
  applause: { icon: '👏', label: 'Aplauze' },
  niceHit: { icon: '💥', label: 'Bună lovitură!' },
};

export function eliminationText(state: Readonly<GameState>, player: PlayerState): string {
  const by = state.players[player.outBy]?.name;
  switch (player.outReason) {
    case 'hit': return by ? `Te-a scos ${by} din ring.` : 'Ai fost împins din ring.';
    case 'oil': return by ? `Ai alunecat pe uleiul lăsat de ${by}.` : 'Ai alunecat pe ulei.';
    case 'shrink': return 'Ringul s-a strâns sub mașina ta.';
    case 'edge': return 'Ai trecut de marginea ringului.';
    default: return 'Ai ieșit din ring.';
  }
}

/** Match callouts, spectator targets and reactions, shared by the two renderers. */
export class MatchExperience {
  private watched = '';
  private candidates: PlayerState[] = [];
  private readonly callout = el('div', { class: 'match-callout', attrs: { role: 'status' } });
  private readonly watchText = el('div', { class: 'watch-text', attrs: { role: 'status' } });
  private readonly previous = button('←', () => this.cycle(-1), 'secondary', 'small');
  private readonly next = button('→', () => this.cycle(1), 'secondary', 'small');
  private readonly reactionButtons = SPECTATOR_REACTIONS.map((kind) =>
    button(REACTION_TEXT[kind].icon, () => this.react(kind), 'secondary', 'small'),
  );
  private readonly reactions = el('div', { class: 'watch-reactions' }, this.reactionButtons);
  private readonly controls = el('div', { class: 'match-watch' }, [
    this.watchText,
    el('div', { class: 'watch-buttons' }, [this.previous, this.reactions, this.next]),
  ]);
  private readonly feed = el('div', { class: 'match-reaction-feed', attrs: { 'aria-live': 'polite' } });
  private readonly root = el('div', {}, [this.callout, this.controls, this.feed]);
  private readonly messages: { node: HTMLElement; until: number }[] = [];
  private nextReactionAt = 0;
  private watchedRound = 0;
  private wasWatching = false;

  constructor(private readonly transport: GameTransport) {
    this.previous.setAttribute('aria-label', 'Mașinuța anterioară');
    this.next.setAttribute('aria-label', 'Mașinuța următoare');
    this.reactionButtons.forEach((b, i) => {
      const { label } = REACTION_TEXT[SPECTATOR_REACTIONS[i]!];
      b.title = label;
      b.setAttribute('aria-label', label);
    });
    this.controls.hidden = true;
    document.body.append(this.root);
    window.addEventListener('keydown', this.onKey);
  }

  update(state: Readonly<GameState>, blocked: boolean): string | null {
    const playing = state.phase === 'playing';
    const me = state.players[this.transport.playerId];
    const watching = this.transport.online && (playing || state.phase === 'intermission') && !me?.alive;
    if (watching) {
      this.candidates = sortedPlayers(state as GameState).filter((p) => p.alive && !p.left && p.effect !== PU_GHOST);
      if (!this.wasWatching || this.watchedRound !== state.round) this.watched = me?.outBy ?? '';
      if (!this.candidates.some((p) => p.id === this.watched)) this.watched = this.candidates[0]?.id ?? '';
      const target = state.players[this.watched];
      const context = me ? eliminationText(state, me) : 'Ești spectator.';
      setText(this.watchText, target ? `${context} Urmărești: ${target.name}` : context);
    } else {
      this.watched = '';
      this.candidates = [];
    }
    this.wasWatching = watching;
    this.watchedRound = state.round;
    this.controls.hidden = !watching || blocked;
    this.previous.hidden = this.next.hidden = this.candidates.length < 2;
    const now = performance.now();
    const coolingDown = now < this.nextReactionAt || this.transport.connectionStatus() !== 'connected';
    for (const b of this.reactionButtons) b.disabled = coolingDown;

    const variant = roundVariant(state);
    const remaining = ticksUntilShrink(state);
    const warning = playing && remaining > 0 && remaining <= 3 * TICK_RATE;
    const rule = variant === 'chaos' ? 'Bâlci haotic · mai multe power-up-uri, ringul se strânge devreme'
      : variant === 'duel' ? 'Duel curat · fără power-up-uri, ringul se strânge rapid'
        : state.arenaMap === 'winter' && state.round === 1 ? 'Poiana de Crăciun · zonele albastre alunecă' : '';
    const text = warning ? `Ringul se strânge în ${Math.ceil(remaining / TICK_RATE)}…`
      : playing && state.roundTick <= COUNTDOWN_TICKS ? rule : '';
    this.callout.classList.toggle('ring-warning', warning);
    setText(this.callout, blocked ? '' : text);
    this.feed.hidden = blocked || state.phase === 'finished';
    while (this.messages[0] && (this.messages[0].until <= now || this.feed.hidden)) this.messages.shift()?.node.remove();
    return watching ? this.watched : null;
  }

  onEvents(events: readonly GameEvent[]): void {
    for (const e of events) {
      if (e.type !== 'reaction') continue;
      const info = REACTION_TEXT[e.reaction];
      const node = el('div', { text: `${info.icon} ${e.name} · ${info.label}` });
      if (this.messages.length === 3) this.messages.shift()?.node.remove();
      this.messages.push({ node, until: performance.now() + 2600 });
      this.feed.append(node);
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.repeat || this.controls.hidden || dialogOpen() || this.candidates.length < 2) return;
    if (e.key === 'ArrowLeft') this.cycle(-1);
    if (e.key === 'ArrowRight') this.cycle(1);
  };

  private cycle(dir: number): void {
    const count = this.candidates.length;
    if (count < 2) return;
    const i = this.candidates.findIndex((p) => p.id === this.watched);
    this.watched = this.candidates[(i + dir + count) % count]!.id;
  }

  private react(reaction: SpectatorReaction): void {
    if (performance.now() < this.nextReactionAt) return;
    this.nextReactionAt = performance.now() + (REACTION_COOLDOWN_TICKS / TICK_RATE) * 1000;
    this.transport.send({ type: 'reaction', reaction });
  }
}
