import {
  COUNTDOWN_TICKS,
  PU_GHOST,
  PU_MICI,
  PU_OIL,
  PU_PROTEIN,
  PU_SODA,
  REACTION_COOLDOWN_TICKS,
  SPECTATOR_REACTIONS,
  TAUNT_COOLDOWN_TICKS,
  TAUNT_KINDS,
  TICK_RATE,
  roundVariant,
  sortedPlayers,
  ticksUntilShrink,
  type GameEvent,
  type GameState,
  type PlayerState,
  type SpectatorReaction,
  type TauntKind,
} from '@masinute/shared';
import { playSfx } from '../audio/sfx';
import { isTouch } from '../device';
import type { GameTransport } from '../net/GameTransport';
import { recordFartAction } from '../progression';
import { el } from './el';
import { button, dialogOpen, isTyping, setText } from './html';

type AnnouncerMood = 'comedy' | 'fart' | 'streak' | 'domination' | 'revenge' | 'roast';

const REACTION_INFO: Record<SpectatorReaction, { icon: string; label: string; feed: (name: string) => string }> = {
  fart: { icon: '💨', label: 'Pârț! Împuțește situația', feed: (n) => `💨 ${n} a împuțit situația!` },
  laugh: { icon: '😂', label: 'Haha!', feed: (n) => `😂 ${n} râde cu lacrimi!` },
  horn: { icon: '📣', label: 'Claxon', feed: (n) => `📣 ${n} claxonează din tribună!` },
  applause: { icon: '👏', label: 'Aplauze', feed: (n) => `👏 ${n} aplaudă!` },
  niceHit: { icon: '💥', label: 'Bună lovitură!', feed: (n) => `💥 ${n}: Bună lovitură!` },
};

const TAUNT_INFO: Record<TauntKind, { icon: string; key: string; label: string; line: (name: string) => string; mood: AnnouncerMood }> = {
  fart: {
    icon: '💨',
    key: 'T',
    label: 'Pârț (T / 1)',
    line: (n) => `💨 ${n} a împuțit situația!`,
    mood: 'fart',
  },
  flex: {
    icon: '👑',
    key: '2',
    label: 'Dominatoare (2)',
    line: (n) => `👑 ${n} are apucături de dominatoare!`,
    mood: 'domination',
  },
  laugh: {
    icon: '😂',
    key: '3',
    label: 'Râs (3)',
    line: (n) => `😂 ${n} râde de toată arena!`,
    mood: 'comedy',
  },
};

const SELF_OUT_ROASTS: readonly ((name: string) => string)[] = [
  (n) => `💨 ${n} a împuțit situația și a ieșit singur!`,
  (n) => `🤡 ${n} a vrut să vadă ce e sub ring...`,
  (n) => `🫣 ${n} a uitat unde e frâna! Gravitația: 1 - 0.`,
  (n) => `🪂 ${n} a plecat acasă mai devreme!`,
];

const ANNOUNCER_MS = 3200;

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

/** Match callouts, live arcade announcer, kill streaks, driver taunts, spectator targets & reactions, shared by 2D and 3D. */
export class MatchExperience {
  private watched = '';
  private candidates: PlayerState[] = [];
  private readonly callout = el('div', { class: 'match-callout', attrs: { role: 'status' } });
  private readonly announcer = el('div', { class: 'match-announcer', attrs: { role: 'status', 'aria-live': 'polite' } });
  private readonly watchText = el('div', { class: 'watch-text', attrs: { role: 'status' } });
  private readonly previous = button('←', () => this.cycle(-1), 'secondary', 'small');
  private readonly next = button('→', () => this.cycle(1), 'secondary', 'small');
  private readonly reactionButtons = SPECTATOR_REACTIONS.map((kind) =>
    button(REACTION_INFO[kind].icon, () => this.react(kind), 'secondary', 'small'),
  );
  private readonly reactions = el('div', { class: 'watch-reactions' }, this.reactionButtons);
  private readonly controls = el('div', { class: 'match-watch' }, [
    this.watchText,
    el('div', { class: 'watch-buttons' }, [this.previous, this.reactions, this.next]),
  ]);
  private readonly tauntButtons = TAUNT_KINDS.map((kind) => {
    const info = TAUNT_INFO[kind];
    const btn = button(isTouch ? info.icon : `${info.icon} ${info.key}`, () => this.taunt(kind), 'ghost', 'small');
    btn.title = info.label;
    btn.setAttribute('aria-label', info.label);
    return btn;
  });
  private readonly tauntBar = el('div', { class: 'match-taunts', attrs: { 'aria-label': 'Reacții rapide' } }, this.tauntButtons);
  private readonly feed = el('div', { class: 'match-reaction-feed', attrs: { 'aria-live': 'polite' } });
  private readonly root = el('div', {}, [this.callout, this.announcer, this.tauntBar, this.controls, this.feed]);
  private readonly messages: { node: HTMLElement; until: number }[] = [];
  private announcerUntil = 0;
  private nextReactionAt = 0;
  private nextTauntAt = 0;
  private watchedRound = 0;
  private wasWatching = false;

  // Match comedy & streak state (client-side only, driven by GameEvents).
  private readonly koStreak = new Map<string, number>();
  private readonly lastOutBy = new Map<string, string>();
  private roundWinStreak = { id: '', count: 0 };
  private roundFirstBlood = false;
  private roastIndex = 0;

  constructor(private readonly transport: GameTransport) {
    this.previous.setAttribute('aria-label', 'Mașinuța anterioară');
    this.next.setAttribute('aria-label', 'Mașinuța următoare');
    this.reactionButtons.forEach((b, i) => {
      const { label } = REACTION_INFO[SPECTATOR_REACTIONS[i]!];
      b.title = label;
      b.setAttribute('aria-label', label);
    });
    this.controls.hidden = true;
    this.tauntBar.hidden = true;
    this.announcer.hidden = true;
    document.body.append(this.root);
    window.addEventListener('keydown', this.onKey);
  }

  /** Highest KO streak achieved by a given player in this match (for mission tracking). */
  bestStreak(playerId: string): number {
    return this.bestStreaks.get(playerId) ?? 0;
  }

  private readonly bestStreaks = new Map<string, number>();

  update(state: Readonly<GameState>, blocked: boolean): string | null {
    const playing = state.phase === 'playing';
    const activePhase = playing || state.phase === 'intermission';
    const me = state.players[this.transport.playerId];
    const watching = this.transport.online && activePhase && !me?.alive;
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
    const disconnected = this.transport.connectionStatus() !== 'connected';
    const reactionCooling = now < this.nextReactionAt || disconnected;
    for (const b of this.reactionButtons) b.disabled = reactionCooling;

    const canTaunt = activePhase && !!me?.alive && !me.left && !blocked;
    this.tauntBar.hidden = !canTaunt;
    const tauntCooling = now < this.nextTauntAt || disconnected;
    for (const b of this.tauntButtons) b.disabled = tauntCooling;

    const variant = roundVariant(state);
    const remaining = ticksUntilShrink(state);
    const warning = playing && remaining > 0 && remaining <= 3 * TICK_RATE;
    const rule =
      variant === 'chaos'
        ? 'Bâlci haotic · mai multe power-up-uri, ringul se strânge devreme'
        : variant === 'duel'
          ? 'Duel curat · fără power-up-uri, ringul se strânge rapid'
          : state.arenaMap === 'winter' && state.round === 1
            ? 'Poiana de Crăciun · zonele albastre alunecă'
            : state.arenaMap === 'salina' && state.round === 1
              ? '🧂 Salina Turda · stâlpii de sare aruncă ca la pinball, jeturile verzi accelerează!'
              : state.arenaMap === 'transfagarasan' && state.round === 1
                ? '🏔️ Transfăgărășan · cursă pe 3 ture, benzi turbo și power-up-uri! Loc 1 = +5!'
                : '';
    const text = warning
      ? `Ringul se strânge în ${Math.ceil(remaining / TICK_RATE)}…`
      : playing && state.roundTick <= COUNTDOWN_TICKS
        ? rule
        : '';
    this.callout.classList.toggle('ring-warning', warning);
    setText(this.callout, blocked ? '' : text);

    if (blocked || state.phase === 'finished' || now >= this.announcerUntil) {
      this.announcer.hidden = true;
    }

    this.feed.hidden = blocked || state.phase === 'finished';
    while (this.messages[0] && (this.messages[0].until <= now || this.feed.hidden)) this.messages.shift()?.node.remove();
    return watching ? this.watched : null;
  }

  onEvents(events: readonly GameEvent[], state: Readonly<GameState> = this.transport.getState()): void {
    for (const e of events) {
      if (e.type === 'roundStart') {
        this.roundFirstBlood = false;
        if (e.round === 1) {
          this.koStreak.clear();
          this.bestStreaks.clear();
          this.lastOutBy.clear();
          this.roundWinStreak = { id: '', count: 0 };
        }
      } else if (e.type === 'reaction') {
        const info = REACTION_INFO[e.reaction];
        this.pushFeed(info.feed(e.name));
        if (e.reaction === 'fart') {
          playSfx('part', 0.85);
          this.announce(info.feed(e.name), 'fart');
        } else if (e.reaction === 'laugh') {
          playSfx('ras', 0.7);
        } else if (e.reaction === 'applause') {
          playSfx('aplauze', 0.65);
        } else if (e.reaction === 'horn') {
          playSfx('claxon', 0.35);
        } else if (e.reaction === 'niceHit') {
          playSfx('boing', 0.45);
        }
      } else if (e.type === 'taunt') {
        const info = TAUNT_INFO[e.kind];
        const line = info.line(e.name);
        this.announce(line, info.mood);
        this.pushFeed(line);
        if (e.kind === 'fart') {
          playSfx('part', 0.95);
          if (e.playerId === this.transport.playerId) recordFartAction();
        } else if (e.kind === 'flex') playSfx('dominare', 0.7);
        else if (e.kind === 'laugh') playSfx('ras', 0.8);
      } else if (e.type === 'pickup') {
        const p = state.players[e.playerId];
        if (!p) continue;
        if (e.kind === PU_OIL) {
          playSfx('part', 0.75);
          if (e.playerId === this.transport.playerId) recordFartAction();
          this.announce(`💨 ${p.name} a împuțit situația! (Ulei pe ring!)`, 'fart');
        } else if (e.kind === PU_MICI) {
          this.announce(`🌭 ${p.name} a băgat 4 mici cu muștar — e tanc!`, 'comedy');
        } else if (e.kind === PU_GHOST) {
          this.announce(`👻 ${p.name} a dispărut ca salariul pe 15!`, 'comedy');
        }
      } else if (e.type === 'confused') {
        const victim = state.players[e.playerId];
        const by = state.players[e.byId];
        if (victim && by) {
          this.announce(`🥃 ${victim.name} a gustat țuica lui ${by.name} și vede dublu!`, 'comedy');
        }
      } else if (e.type === 'lap') {
        const p = state.players[e.playerId];
        if (p && e.lap === e.totalLaps) {
          this.announce(`🔥 ULTIMA TURĂ pentru ${p.name}!`, 'streak');
        }
      } else if (e.type === 'finish') {
        const p = state.players[e.playerId];
        if (p && e.place === 1) {
          this.announce(`🏁 ${p.name} a trecut primul linia de sosire! (+5)`, 'domination');
        }
      } else if (e.type === 'saved') {
        const p = state.players[e.playerId];
        if (p) this.announce(`🛟 ${p.name} a scăpat ca prin urechile acului!`, 'comedy');
      } else if (e.type === 'effectEnd' && e.kind === PU_SODA) {
        const p = state.players[e.playerId];
        if (p) this.announce(`🫧 ${p.name} a tras o râgâială de s-a cutremurat bâlciul!`, 'fart');
      } else if (e.type === 'out') {
        this.onOutEvent(state, e.playerId, e.byId);
      } else if (e.type === 'roundEnd' && e.outcome === 'win' && e.winnerId) {
        const winner = state.players[e.winnerId];
        if (!winner) continue;
        if (this.roundWinStreak.id === e.winnerId) this.roundWinStreak.count++;
        else this.roundWinStreak = { id: e.winnerId, count: 1 };
        if (this.roundWinStreak.count >= 2) {
          playSfx('dominare', 0.85);
          this.announce(`👑 ${winner.name} are apucături de dominatoare! (${this.roundWinStreak.count} runde la rând!)`, 'domination');
        }
      }
    }
  }

  private onOutEvent(state: Readonly<GameState>, victimId: string, byId: string): void {
    const victim = state.players[victimId];
    if (!victim || victim.left) return;
    // Victim's active KO streak resets.
    this.koStreak.set(victimId, 0);

    if (!byId) {
      const idx = this.roastIndex++ % SELF_OUT_ROASTS.length;
      const line = SELF_OUT_ROASTS[idx]!(victim.name);
      if (idx === 0) playSfx('part', 0.8);
      this.announce(line, idx === 0 ? 'fart' : 'roast');
      return;
    }

    const killer = state.players[byId];
    if (!killer) return;
    const streak = (this.koStreak.get(byId) ?? 0) + 1;
    this.koStreak.set(byId, streak);
    if (streak > (this.bestStreaks.get(byId) ?? 0)) this.bestStreaks.set(byId, streak);

    const isRevenge = this.lastOutBy.get(byId) === victimId;
    this.lastOutBy.set(victimId, byId);
    if (isRevenge) this.lastOutBy.delete(byId);

    const isFirstBlood = !this.roundFirstBlood;
    this.roundFirstBlood = true;

    if (streak >= 4) {
      playSfx('dominare', 0.95);
      this.announce(`⚡ ${killer.name} E ZEU LA BÂLCI! (${streak} scoși la rând!)`, 'domination');
    } else if (streak === 3) {
      playSfx('dominare', 0.9);
      this.announce(`👑 ${killer.name} are apucături de dominatoare! (3 la rând!)`, 'domination');
    } else if (streak === 2) {
      playSfx('streak', 0.85);
      this.announce(`🔥 DUBLU KO! ${killer.name} e pe val!`, 'streak');
    } else if (isRevenge) {
      playSfx('streak', 0.85);
      this.announce(`😈 RĂZBUNARE! ${killer.name} i-a plătit-o lui ${victim.name}!`, 'revenge');
    } else if (victim.outReason === 'oil') {
      playSfx('part', 0.8);
      this.announce(`🛢️ ${victim.name} a alunecat în „cadoul” lui ${killer.name}!`, 'fart');
    } else if (killer.effect === PU_PROTEIN) {
      this.announce(`💪 ${killer.name} l-a strivit pe ${victim.name} ca pe o doză!`, 'streak');
    } else if (isFirstBlood) {
      this.announce(`💥 PRIMUL SCOS! ${killer.name} l-a zburat pe ${victim.name}!`, 'streak');
    }
  }

  private announce(text: string, mood: AnnouncerMood): void {
    this.announcer.textContent = text;
    this.announcer.className = `match-announcer mood-${mood}`;
    this.announcer.hidden = false;
    // Restart pop-in animation cleanly.
    void this.announcer.offsetWidth;
    this.announcer.classList.add('pop');
    this.announcerUntil = performance.now() + ANNOUNCER_MS;
  }

  private pushFeed(text: string): void {
    const node = el('div', { text });
    if (this.messages.length === 3) this.messages.shift()?.node.remove();
    this.messages.push({ node, until: performance.now() + 2800 });
    this.feed.append(node);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.repeat || dialogOpen() || isTyping()) return;
    if (!this.controls.hidden && this.candidates.length >= 2) {
      if (e.key === 'ArrowLeft') this.cycle(-1);
      if (e.key === 'ArrowRight') this.cycle(1);
    }
    if (!this.tauntBar.hidden) {
      if (e.key === 't' || e.key === 'T' || e.key === '1') this.taunt('fart');
      else if (e.key === '2') this.taunt('flex');
      else if (e.key === '3') this.taunt('laugh');
    }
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

  private taunt(kind: TauntKind): void {
    if (performance.now() < this.nextTauntAt) return;
    this.nextTauntAt = performance.now() + (TAUNT_COOLDOWN_TICKS / TICK_RATE) * 1000;
    this.transport.send({ type: 'taunt', kind });
  }
}
