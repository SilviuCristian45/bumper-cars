import {
  BOOST_COOLDOWN_TICKS,
  COUNTDOWN_TICKS,
  PLAYER_COLORS,
  PU_NONE,
  RACE_LAPS,
  TICK_RATE,
  fightTicks,
  isRaceMap,
  raceFinishDeadline,
  raceOrder,
  racePositionOf,
  sortedPlayers,
  type GameEvent,
  type GameState,
} from '@masinute/shared';
import { isTouch } from '@client/device';
import { el } from '@client/ui/el';
import { POWERUP_INFO, hexColor } from '@client/render/powerupInfo';

const START_SECONDS = 0.8;

/** Minimal HTML HUD: round, countdown/banner, scores, own boost and power-up. Text is touched only when it changes. */
export class Hud {
  private readonly root: HTMLElement;
  private readonly round: HTMLElement;
  private readonly effect: HTMLElement;
  private readonly scores: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly boost: HTMLElement;
  private readonly boostFill: HTMLElement;
  private readonly cache = new Map<HTMLElement, string>();
  private startShownFor = 0;
  private raceNotice = '';
  private raceNoticeFor = 0;

  constructor(
    private readonly meId: string,
    private readonly showBoostBar: boolean,
  ) {
    this.round = el('div', { class: 'hud-round' });
    this.effect = el('div', { class: 'hud-effect' });
    this.scores = el('div', { class: 'hud-scores' });
    this.banner = el('div', { class: 'hud-banner' });
    this.sub = el('div', { class: 'hud-sub' });
    this.boostFill = el('div', { class: 'fill' });
    this.boost = el('div', { class: 'hud-boost' }, [this.boostFill, el('span', { text: 'BOOST' })]);
    this.boost.hidden = !showBoostBar;
    this.root = el('div', { class: 'hud' }, [
      this.scores,
      el('div', { class: 'hud-top' }, [this.round, this.effect]),
      el('div', { class: 'hud-center' }, [this.banner, this.sub]),
      this.boost,
    ]);
    document.body.append(this.root);
  }

  onEvents(events: readonly GameEvent[]): void {
    for (const e of events) {
      if (e.type === 'go') {
        this.startShownFor = START_SECONDS;
        this.raceNoticeFor = 0;
      } else if (e.type === 'lap' && e.playerId === this.meId) {
        this.raceNotice = e.lap === e.totalLaps ? '🔥 ULTIMA TURĂ!' : `🏁 TURA ${e.lap}/${e.totalLaps}`;
        this.raceNoticeFor = 1.6;
      } else if (e.type === 'finish' && e.playerId === this.meId) {
        this.raceNotice = e.place === 1 ? '🏆 AI CÂȘTIGAT CURSA!' : `🏁 LOCUL ${e.place}!`;
        this.raceNoticeFor = 2.6;
      }
    }
  }

  /** Boost fill 0..1 (1 = ready), also wanted by the touch button. */
  boostReady(state: Readonly<GameState>): number {
    const me = state.players[this.meId];
    return me ? 1 - me.boostCooldown / BOOST_COOLDOWN_TICKS : 1;
  }

  update(state: Readonly<GameState>, dt: number, paused: boolean, spectators: number, online: boolean): void {
    const me = state.players[this.meId];
    const race = isRaceMap(state.arenaMap);
    const audience = spectators === 1 ? ' · 1 spectator' : spectators > 1 ? ` · ${spectators} spectatori` : '';
    if (state.phase === 'lobby') {
      this.text(this.round, '');
    } else if (race) {
      const totalRacers = Object.values(state.players).filter((p) => !p.left).length;
      const pos = me ? racePositionOf(state, me.id) : 0;
      const lap = me ? Math.min(RACE_LAPS, Math.max(1, me.raceLap)) : 1;
      const fight = fightTicks(state.roundTick);
      const sec = Math.floor(fight / TICK_RATE);
      const clock = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      const deadline = raceFinishDeadline(state);
      const grace = deadline > 0 && state.phase === 'playing' ? ` · ⏱ ${Math.max(0, Math.ceil((deadline - fight) / TICK_RATE))}s` : '';
      const posPart = pos > 0 ? `🏁 Loc ${pos}/${totalRacers} · ` : '🏁 ';
      this.text(this.round, `${posPart}Tura ${lap}/${RACE_LAPS} · ${clock}${grace} · R${state.round}/${state.roundsTotal}${audience}`);
    } else {
      this.text(this.round, `Runda ${state.round}/${state.roundsTotal}${audience}`);
    }

    const info = me && me.effect !== PU_NONE ? POWERUP_INFO[me.effect] : undefined;
    this.text(this.effect, info && me ? `${info.name} · ${Math.ceil(me.effectTicks / TICK_RATE)} s` : '');
    if (info) this.effect.style.color = hexColor(info.color);

    this.startShownFor = Math.max(0, this.startShownFor - dt);
    this.raceNoticeFor = Math.max(0, this.raceNoticeFor - dt);
    let banner = '';
    let sub = '';
    if (paused) {
      banner = 'PAUZĂ';
      sub = isTouch ? 'Atinge „Continuă”' : 'P ca să continui';
    } else if (state.phase === 'playing' && state.roundTick < COUNTDOWN_TICKS) {
      banner = String(Math.ceil((COUNTDOWN_TICKS - state.roundTick) / TICK_RATE));
    } else if (state.phase === 'playing' && this.startShownFor > 0) {
      banner = 'START!';
    } else if (state.phase === 'playing' && this.raceNoticeFor > 0) {
      banner = this.raceNotice;
    } else if (race && state.phase === 'playing' && me && me.racePlace > 0) {
      sub = `🏁 Ai terminat pe locul ${me.racePlace}! Aștepți sosirea celorlalți…`;
    } else if (!online && state.phase === 'playing' && me && !me.alive) {
      sub = 'Ai ieșit din ring. Aștepți runda următoare…';
    } else if (state.phase === 'intermission') {
      const winner = state.players[state.roundWinner];
      banner =
        state.roundOutcome === 'win' && winner
          ? winner.id === this.meId
            ? race
              ? '🏆 Ai câștigat cursa!'
              : 'Ai câștigat runda!'
            : race
              ? `🏆 ${winner.name} câștigă cursa`
              : `${winner.name} câștigă runda`
          : state.roundOutcome === 'timeout'
            ? 'Timpul a expirat'
            : 'Remiză';
    }
    // Once the match is over the podium (Podium3D) says the rest.
    this.text(this.banner, banner);
    this.text(this.sub, sub);

    this.updateScores(state);
    const ready = this.boostReady(state);
    this.boostFill.style.transform = `scaleX(${ready.toFixed(3)})`;
    this.boost.classList.toggle('ready', ready >= 1);
    this.boost.hidden = !this.showBoostBar || !me?.alive || (race && me.racePlace > 0) || state.phase === 'finished';
  }

  dispose(): void {
    this.root.remove();
  }

  private updateScores(state: Readonly<GameState>): void {
    const race = isRaceMap(state.arenaMap);
    const rows =
      race && state.phase === 'playing'
        ? raceOrder(state)
        : sortedPlayers(state as GameState)
            .filter((p) => !p.left)
            .sort((a, b) => b.points - a.points || a.slot - b.slot);
    const key = rows
      .map((p, i) => `${i}:${p.id}:${p.points}:${p.alive ? 1 : 0}:${race ? `${p.raceLap}:${p.racePlace}` : ''}`)
      .join('|');
    if (this.cache.get(this.scores) === key) return;
    this.cache.set(this.scores, key);
    this.scores.replaceChildren(
      ...rows.map((p, i) =>
        el('div', { class: `row${p.alive || state.phase !== 'playing' ? '' : ' out'}${p.id === this.meId ? ' me' : ''}` }, [
          el('span', { class: 'dot', attrs: { style: `background:${hexColor(PLAYER_COLORS[p.slot % PLAYER_COLORS.length]!)}` } }),
          el('span', {
            class: 'name',
            text: race && state.phase === 'playing' ? `${i + 1}. ${p.name}` : p.name,
          }),
          el('span', {
            class: 'pts',
            text:
              race && state.phase === 'playing'
                ? p.racePlace > 0
                  ? '🏁'
                  : `T${Math.min(RACE_LAPS, Math.max(1, p.raceLap))}`
                : String(p.points),
          }),
        ]),
      ),
    );
  }

  private text(node: HTMLElement, value: string): void {
    if (this.cache.get(node) === value) return;
    this.cache.set(node, value);
    node.textContent = value;
  }
}
