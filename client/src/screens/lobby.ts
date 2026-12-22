import {
  ARENA_MAPS,
  BOT_LEVELS,
  canStart,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  nextBotLevel,
  PLAYER_COLORS,
  POINTS_KNOCKOUT,
  POINTS_ROUND_WIN,
  POINTS_SELF_OUT,
  POWERUP_FREQ_MAX,
  POWERUP_FREQ_MIN,
  RACE_PLACE_POINTS,
  ROUND_OPTIONS,
  isRaceMap,
  sortedPlayers,
  type ArenaMap,
  type GameState,
} from '@masinute/shared';
import { BOT_LEVEL_LABELS } from '../botLevels';
import { keepScreenOn } from '../device-apis';
import { isTouch } from '../device';
import type { GameTransport } from '../net/GameTransport';
import { hexColor } from '../render/powerupInfo';
import { ConnectionBanner } from '../ui/ConnectionBanner';
import { el } from '../ui/el';
import { button, setButtonStyle, setText, show } from '../ui/html';
import { fullscreenOnFirstTap } from '../ui/fullscreen';
import { requireLandscape } from '../ui/orientation';
import { notifyPresence } from '../ui/presence';
import type { ScreenHost } from './host';
import { ARENA_LABELS, powerupGuideButton } from './powerupGuide';

interface PlayerRow {
  row: HTMLElement;
  avatar: HTMLImageElement;
  name: HTMLElement;
  meTag: HTMLElement;
  host: HTMLElement;
  /** The bot's level; the host cycles it with a click. */
  level: HTMLButtonElement;
  /** Id of the bot shown in this row ('' = not a bot). */
  botId: string;
}

const COPIED_MS = 1500;
/** Phones share the invite through the system sheet (WhatsApp...); desktops copy the link. */
const SHARE_LABEL = isTouch ? '📤 Trimite invitația' : '🔗 Copiază link';
const ARENA_ICONS: Record<ArenaMap, string> = { classic: '🎡', winter: '❄️', salina: '🧂', transfagarasan: '🏔️' };

interface ModePreset {
  id: string;
  label: string;
  rounds: number;
  powerups: boolean;
  puFreq: number;
  specialRounds: boolean;
}

const MODE_PRESETS: readonly ModePreset[] = [
  { id: 'classic', label: '🎡 Clasic', rounds: 3, powerups: true, puFreq: 3, specialRounds: false },
  { id: 'chaos', label: '🔥 Haos Total', rounds: 5, powerups: true, puFreq: 5, specialRounds: true },
  { id: 'duel', label: '⚔️ Duel Pur', rounds: 5, powerups: false, puFreq: 3, specialRounds: false },
];

const LOBBY_TIPS: readonly string[] = [
  '🏔️ NOU! Încearcă Transfăgărășan (Racing Mode): 3 ture pe circuit montan nocturn cu benzi turbo și power-up-uri!',
  '🧂 Încearcă harta Salina Turda: stâlpii de sare te aruncă ca la pinball, iar jeturile verzi te accelerează!',
  '💨 Apasă T (sau 1) în timpul meciului ca să împutești situația cu un pârț!',
  '🎅 În modul 3D îi poți alege ca șoferi pe Moș Crăciun și Frosty!',
  '👑 Scoate 3 rivali la rând și toată arena află că ai apucături de dominatoare!',
  '⚡ Meciurile online cu prietenii dau +50% XP și contează în Clasamentul Top 15!',
  '🥃 Țuica de prună inversează direcția primului rival pe care îl lovești!',
  '🔥 Încearcă stilul „Haos Total” pentru 5 runde pline de power-up-uri!',
];

/** Room hub: top invite & utility bar, players card with inline bot controls, and compact match settings with hero Start CTA. */
export class LobbyScreen {
  private rows: PlayerRow[] = [];
  private presetButtons: { preset: ModePreset; btn: HTMLButtonElement }[] = [];
  private arenaButtons: { map: ArenaMap; btn: HTMLButtonElement }[] = [];
  private roundButtons: HTMLButtonElement[] = [];
  private levelButtons: HTMLButtonElement[] = [];
  /** Power-ups "Da" / "Nu". */
  private powerupButtons: HTMLButtonElement[] = [];
  /** How often power-ups appear (1..5), host only. */
  private freqSlider!: HTMLInputElement;
  private freqText!: HTMLElement;
  private freqWrap!: HTMLElement;
  private specialRoundsButton: HTMLButtonElement | undefined;
  private specialRoundsHint: HTMLElement | undefined;
  private addBotButton!: HTMLButtonElement;
  private removeBotButton!: HTMLButtonElement;
  private botControlsWrap!: HTMLElement;
  private startButton!: HTMLButtonElement;
  private shareButton!: HTMLButtonElement;
  private copyToast!: HTMLElement;
  private roleBadge!: HTMLElement;
  private copyReset = 0;
  /** The switch to the game is under way. */
  private leaving = false;
  private hint!: HTMLElement;
  private countText!: HTMLElement;
  private spectatorBadge!: HTMLElement;
  private scoringChips!: HTMLElement;
  private lastScoringRace: boolean | null = null;
  private readonly banner: ConnectionBanner;

  constructor(
    private readonly host: ScreenHost,
    private readonly transport: GameTransport,
  ) {
    const life = host.life;
    requireLandscape(life);
    keepScreenOn(life);
    life.onEnd(fullscreenOnFirstTap());

    host.mount('lobby', [
      el('div', { class: 'lobby-grid' }, [
        this.createHead(),
        this.createPlayers(),
        this.createSide(),
        this.createTipTicker(),
      ]),
    ]);
    this.banner = new ConnectionBanner(life, (message) => host.go({ to: 'menu', data: { message } }));
    // A match started while the page was in the background: switch as soon as it is shown again,
    // not only from update() (no frames run while hidden).
    document.addEventListener('visibilitychange', this.onVisible);
    life.onEnd(() => {
      document.removeEventListener('visibilitychange', this.onVisible);
      window.clearTimeout(this.copyReset);
    });
  }

  private readonly onVisible = () => {
    if (!document.hidden && this.host.isActive()) this.enterGameIfStarted();
  };

  /** True (and the game starting) once the room has left the lobby. */
  private enterGameIfStarted(): boolean {
    if (this.leaving) return true;
    if (this.transport.getState().phase === 'lobby') return false;
    this.leaving = true; // the handler and update() may both see it before the switch happens
    this.host.go({ to: 'game', transport: this.transport });
    return true;
  }

  /** Rotating fairground hype & discovery tip bar across the bottom of the lobby. */
  private createTipTicker(): HTMLElement {
    let idx = Math.floor(Math.random() * LOBBY_TIPS.length);
    const text = el('span', { class: 'tip-text', text: LOBBY_TIPS[idx]! });
    const nextTip = () => {
      idx = (idx + 1) % LOBBY_TIPS.length;
      text.textContent = LOBBY_TIPS[idx]!;
    };
    const timer = window.setInterval(nextTip, 6500);
    this.host.life.onEnd(() => window.clearInterval(timer));
    return el(
      'button',
      { class: 'lobby-tip', attrs: { type: 'button', title: 'Clic pentru alt sfat' }, onClick: nextTip },
      [el('span', { class: 'tip-badge', text: 'SFAT' }), text],
    );
  }

  /** Top room bar: clickable room code + invite button on left, quick utility actions (guide, settings, leave) on right. */
  private createHead(): HTMLElement {
    const online = this.transport.online;
    this.shareButton = button(SHARE_LABEL, () => void this.share(), 'accent', 'small');
    show(this.shareButton, online);
    this.copyToast = el('span', { class: 'copy-feedback', text: '✓ Copiat!' });
    show(this.copyToast, false);

    const codeNode = el('span', { class: 'room-code', text: online ? this.transport.getState().code : 'cu boți' });
    const codeBox = online
      ? el(
          'button',
          {
            class: 'code-pill',
            attrs: { type: 'button', title: 'Clic ca să copiezi linkul camerei' },
            onClick: () => void this.share(),
          },
          [el('span', { class: 'code-eyebrow', text: 'COD' }), codeNode, el('span', { class: 'code-copy-icon', text: '📋', attrs: { 'aria-hidden': 'true' } })],
        )
      : el('div', { class: 'code-pill offline-pill' }, [el('span', { class: 'code-eyebrow', text: 'MOD SOLO' }), codeNode]);

    const guideBtn = powerupGuideButton(this.host.life, '⚡ Ghid');
    guideBtn.classList.remove('powerup-guide-button');
    const settingsBtn = button('⚙ Setări', () => this.host.openSettings(), 'ghost', 'small');
    const leaveBtn = button('← Ieși din joc', () => this.leave(), 'danger', 'small');

    return el('div', { class: 'lobby-head' }, [
      el('div', { class: 'lobby-invite' }, [
        codeBox,
        this.shareButton,
        this.copyToast,
      ]),
      el('div', { class: 'lobby-nav-actions' }, [
        guideBtn,
        settingsBtn,
        leaveBtn,
      ]),
    ]);
  }

  private createPlayers(): HTMLElement {
    this.countText = el('div', { class: 'count' });
    this.spectatorBadge = el('span', { class: 'spectator-pill' });
    show(this.spectatorBadge, false);
    this.addBotButton = button('+ Bot', () => this.transport.send({ type: 'addBot' }), 'play', 'small');
    this.removeBotButton = button('− Bot', () => this.transport.send({ type: 'removeBot' }), 'ghost', 'small');
    this.botControlsWrap = el('div', { class: 'bot-controls' }, [this.addBotButton, this.removeBotButton]);

    const list = el('ul', { class: 'player-rows' });
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const avatar = el('img', { attrs: { alt: '' } });
      const name = el('span', { class: 'name' });
      const meTag = el('span', { class: 'me-tag', text: 'tu' });
      const host = el('span', { class: 'host-tag', text: '👑 host' });
      const level = el('button', { class: 'bot-level', attrs: { type: 'button' } });
      const row = el('li', { class: 'player-row' }, [avatar, name, meTag, host, level]);
      list.append(row);
      const entry: PlayerRow = { row, avatar, name, meTag, host, level, botId: '' };
      level.addEventListener('click', () => this.cycleBotLevel(entry.botId));
      this.rows.push(entry);
    }

    this.scoringChips = el('div', { class: 'rules-chips' });
    this.syncScoringChips(false);

    const picker = this.host.driverPicker?.(this.transport) ?? null;

    return el('div', { class: 'lobby-players panel-card' }, [
      el('div', { class: 'lobby-card-header' }, [
        el('div', { class: 'count-group' }, [this.countText, this.spectatorBadge]),
        this.botControlsWrap,
      ]),
      list,
      picker,
      this.scoringChips,
    ]);
  }

  private createSide(): HTMLElement {
    this.roleBadge = el('span', { class: 'role-badge' });

    this.presetButtons = MODE_PRESETS.map((preset) => {
      const btn = button(preset.label, () => this.applyPreset(preset), 'secondary', 'small');
      btn.classList.add('seg-btn', 'preset-btn');
      return { preset, btn };
    });

    this.arenaButtons = ARENA_MAPS.map((map) => {
      const btn = button(`${ARENA_ICONS[map]} ${ARENA_LABELS[map]}`, () => this.transport.send({ type: 'arenaMap', map }), 'secondary', 'small');
      btn.classList.add('seg-btn', 'arena-btn');
      return { map, btn };
    });

    this.roundButtons = ROUND_OPTIONS.map((rounds) => {
      const b = button(String(rounds), () => this.transport.send({ type: 'rounds', rounds }), 'secondary', 'small');
      b.classList.add('seg-btn', 'round-btn');
      return b;
    });

    this.powerupButtons = [true, false].map((on) => {
      const b = button(on ? 'Da' : 'Nu', () => this.transport.send({ type: 'powerups', on }), 'secondary', 'small');
      b.classList.add('seg-btn');
      return b;
    });

    this.freqSlider = el('input', {
      class: 'freq-slider',
      attrs: { type: 'range', min: String(POWERUP_FREQ_MIN), max: String(POWERUP_FREQ_MAX), step: '1', 'aria-label': 'Cât de des apar power-up-urile' },
    });
    this.freqSlider.addEventListener('input', () => this.transport.send({ type: 'powerupFreq', level: Number(this.freqSlider.value) }));
    this.freqText = el('div', { class: 'freq-text' });
    this.freqWrap = el('div', { class: 'freq' }, [this.freqText, this.freqSlider]);

    if (this.transport.online) {
      this.specialRoundsButton = button('✨ Runde speciale', () => {
        this.transport.send({ type: 'specialRounds', on: !this.transport.getState().specialRounds });
      }, 'secondary', 'small');
      this.specialRoundsButton.classList.add('special-btn');
      this.specialRoundsHint = el('div', { class: 'special-hint', text: 'R2: Bâlci haotic · R3: Duel curat' });
    }

    this.levelButtons = BOT_LEVELS.map((level) => {
      const b = button(BOT_LEVEL_LABELS[level]!, () => this.transport.send({ type: 'botLevel', level }), 'secondary', 'small');
      b.classList.add('seg-btn', 'level-btn', `lvl-choice-${level}`);
      return b;
    });

    this.startButton = button('Start', () => this.transport.send({ type: 'start' }), 'primary', 'big');
    this.startButton.classList.add('start-cta', 'full-width');
    this.hint = el('div', { class: 'hint' });

    return el('div', { class: 'lobby-side panel-card' }, [
      el('div', { class: 'lobby-card-header' }, [
        el('span', { class: 'card-title', text: 'Setări meci' }),
        this.roleBadge,
      ]),
      el('div', { class: 'setting-block' }, [
        el('span', { class: 'setting-label', text: 'Stil de joc' }),
        el('div', { class: 'seg-group preset-group' }, this.presetButtons.map((p) => p.btn)),
      ]),
      el('div', { class: 'setting-block' }, [
        el('span', { class: 'setting-label', text: 'Hartă' }),
        el('div', { class: 'seg-group arena-group' }, this.arenaButtons.map((a) => a.btn)),
      ]),
      el('div', { class: 'setting-row' }, [
        el('span', { class: 'setting-label', text: 'Runde' }),
        el('div', { class: 'seg-group' }, this.roundButtons),
      ]),
      el('div', { class: 'setting-block' }, [
        el('div', { class: 'setting-row' }, [
          el('span', { class: 'setting-label', text: 'Power-up-uri' }),
          el('div', { class: 'seg-group' }, this.powerupButtons),
        ]),
        this.freqWrap,
        this.specialRoundsButton ? el('div', { class: 'special-row' }, [this.specialRoundsButton, this.specialRoundsHint]) : null,
      ]),
      el('div', { class: 'setting-row' }, [
        el('span', { class: 'setting-label', text: 'Nivel boți' }),
        el('div', { class: 'seg-group' }, this.levelButtons),
      ]),
      el('div', { class: 'lobby-launch' }, [
        this.startButton,
        this.hint,
      ]),
    ]);
  }

  /** Every frame: the time (ms, for the reconnecting dots) and the frame's duration. */
  update(time: number, delta: number): void {
    if (!this.banner.update(this.transport, time)) return;
    this.transport.update(delta);
    notifyPresence(this.transport);
    if (this.enterGameIfStarted()) return;
    const state = this.transport.getState();
    this.syncPlayers(state);
    this.syncControls(state);
  }

  private syncPlayers(state: Readonly<GameState>): void {
    const players = sortedPlayers(state as GameState);
    const spectators = this.transport.spectators?.() ?? 0;
    setText(this.countText, `Jucători ${players.length}/${MAX_PLAYERS}`);
    show(this.spectatorBadge, spectators > 0);
    if (spectators > 0) setText(this.spectatorBadge, spectators === 1 ? '👁 1 spectator' : `👁 ${spectators} spectatori`);

    this.rows.forEach((row, i) => {
      const p = players[i];
      const isMe = !!p && p.id === this.transport.playerId;
      row.avatar.style.visibility = p ? 'visible' : 'hidden';
      show(row.meTag, isMe);
      show(row.host, !!p && p.id === state.hostId);
      row.row.classList.toggle('empty', !p);
      row.row.classList.toggle('me', isMe);
      row.row.classList.toggle('away', !!p && !p.connected);
      if (p) row.row.style.setProperty('--slot-color', hexColor(PLAYER_COLORS[p.slot % PLAYER_COLORS.length]!));
      else row.row.style.removeProperty('--slot-color');

      row.botId = p?.isBot ? p.id : '';
      show(row.level, !!row.botId);
      if (!p) {
        setText(row.name, 'loc liber');
        return;
      }
      const src = this.host.avatarUrl(p.slot);
      if (row.avatar.getAttribute('src') !== src) row.avatar.src = src;
      setText(row.name, p.name);
      if (p.isBot) this.syncLevelTag(row.level, p.botLevel, state.hostId === this.transport.playerId);
    });
  }

  private syncControls(state: Readonly<GameState>): void {
    const me = this.transport.playerId;
    const isHost = state.hostId === me;

    setText(this.roleBadge, isHost ? '👑 Ești host' : '👀 Aștepți hostul');
    this.roleBadge.classList.toggle('is-host', isHost);

    this.presetButtons.forEach(({ preset, btn }) => {
      const specialMatches = !this.transport.online || state.specialRounds === preset.specialRounds;
      const freqMatches = !preset.powerups || state.puFreq === preset.puFreq;
      const active = state.roundsTotal === preset.rounds && state.powerups === preset.powerups && freqMatches && specialMatches;
      setButtonStyle(btn, active ? 'accent' : 'secondary');
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = !isHost && !active;
    });

    this.arenaButtons.forEach(({ map, btn }) => {
      const active = state.arenaMap === map;
      setButtonStyle(btn, active ? 'primary' : 'secondary');
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = !isHost && !active;
    });
    this.syncScoringChips(isRaceMap(state.arenaMap));

    if (this.specialRoundsButton && this.specialRoundsHint) {
      const on = state.specialRounds;
      this.specialRoundsButton.disabled = !isHost;
      this.specialRoundsButton.setAttribute('aria-pressed', String(on));
      setButtonStyle(this.specialRoundsButton, on ? 'accent' : 'secondary');
      show(this.specialRoundsHint, on);
    }

    ROUND_OPTIONS.forEach((rounds, i) => {
      const b = this.roundButtons[i]!;
      const active = state.roundsTotal === rounds;
      setButtonStyle(b, active ? 'primary' : 'secondary');
      b.setAttribute('aria-pressed', String(active));
      b.disabled = !isHost && !active;
    });

    [true, false].forEach((on, i) => {
      const b = this.powerupButtons[i]!;
      const active = state.powerups === on;
      setButtonStyle(b, active ? 'primary' : 'secondary');
      b.setAttribute('aria-pressed', String(active));
      b.disabled = !isHost && !active;
    });

    // The host's own drag wins while it is in flight; everyone else follows the state.
    if (!(isHost && document.activeElement === this.freqSlider)) this.freqSlider.value = String(state.puFreq);
    this.freqSlider.disabled = !isHost || !state.powerups;
    this.freqWrap.classList.toggle('disabled', !state.powerups);
    setText(
      this.freqText,
      state.powerups ? `Frecvență: ${FREQ_LABELS[state.puFreq] ?? state.puFreq} (${state.puFreq}/${POWERUP_FREQ_MAX})` : 'Power-up-uri oprite',
    );

    BOT_LEVELS.forEach((level, i) => {
      const b = this.levelButtons[i]!;
      const active = state.botLevel === level;
      setButtonStyle(b, active ? 'primary' : 'secondary');
      b.setAttribute('aria-pressed', String(active));
      b.disabled = !isHost && !active;
    });

    const players = Object.values(state.players);
    show(this.botControlsWrap, isHost);
    this.addBotButton.disabled = players.length >= MAX_PLAYERS;
    this.removeBotButton.disabled = !players.some((p) => p.isBot);

    show(this.startButton, isHost);
    const readyToStart = canStart(state as GameState, me);
    this.startButton.disabled = !readyToStart;
    this.startButton.classList.toggle('hero-cta', isHost && readyToStart);

    if (!state.players[me]) setText(this.hint, 'Jocul e plin: ești spectator și intri când se eliberează un loc.');
    else if (!isHost) setText(this.hint, 'Așteaptă ca hostul să pornească meciul.');
    else if (players.length < MIN_PLAYERS_TO_START) setText(this.hint, `Adaugă cel puțin un bot (+ Bot) sau așteaptă un prieten.`);
    else setText(this.hint, '');
  }

  private syncScoringChips(race: boolean): void {
    if (this.lastScoringRace === race) return;
    this.lastScoringRace = race;
    if (race) {
      this.scoringChips.title = 'Cursă pe 3 ture cu checkpoint-uri, benzi turbo și power-up-uri.';
      this.scoringChips.replaceChildren(
        el('span', { class: 'rule-chip chip-win', text: `🥇 Loc 1 +${RACE_PLACE_POINTS[0]}` }),
        el('span', { class: 'rule-chip chip-ko', text: `🥈 Loc 2 +${RACE_PLACE_POINTS[1]}` }),
        el('span', { class: 'rule-chip chip-self', text: `🥉 Loc 3 +${RACE_PLACE_POINTS[2]} · Loc 4 +${RACE_PLACE_POINTS[3]}` }),
      );
    } else {
      this.scoringChips.title = 'Punctul de scos e al celui care l-a lovit ultimul (în 3 secunde).';
      this.scoringChips.replaceChildren(
        el('span', { class: 'rule-chip chip-win', text: `🏆 Ultimul +${POINTS_ROUND_WIN}` }),
        el('span', { class: 'rule-chip chip-ko', text: `💥 Scos +${POINTS_KNOCKOUT}` }),
        el('span', { class: 'rule-chip chip-self', text: `💨 Singur ${POINTS_SELF_OUT}` }),
      );
    }
  }

  private syncLevelTag(tag: HTMLButtonElement, botLevel: number, isHost: boolean): void {
    const label = BOT_LEVEL_LABELS[botLevel] ?? '';
    setText(tag, isHost ? `${label} ↻` : label);
    for (const level of BOT_LEVELS) tag.classList.toggle(`lvl-${level}`, botLevel === level);
    tag.disabled = !isHost;
    tag.title = isHost ? `Bot ${label}: clic ca să schimbi nivelul` : `Bot, nivel ${label}`;
  }

  /** Easy -> medium -> hard -> easy; the server checks that we are the host and still in the lobby. */
  private cycleBotLevel(botId: string): void {
    const bot = this.transport.getState().players[botId];
    if (bot?.isBot) this.transport.send({ type: 'setBotLevel', botId, level: nextBotLevel(bot.botLevel) });
  }

  /** Applies a 1-click lobby mode preset using the standard host lobby messages. */
  private applyPreset(preset: ModePreset): void {
    this.transport.send({ type: 'rounds', rounds: preset.rounds });
    this.transport.send({ type: 'powerups', on: preset.powerups });
    if (preset.powerups) this.transport.send({ type: 'powerupFreq', level: preset.puFreq });
    if (this.transport.online) this.transport.send({ type: 'specialRounds', on: preset.specialRounds });
  }

  private async share(): Promise<void> {
    const url = new URL(window.location.href);
    const code = this.transport.getState().code;
    url.search = `?room=${code}`;
    url.hash = '';
    if (isTouch && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Mașinuțe de Bâlci', text: `Hai la bâlci! Intră în jocul meu (cod ${code}):`, url: url.toString() });
        return;
      } catch (err) {
        // Closing the share sheet is a choice, not a failure; anything else falls back to copying.
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url.toString());
    this.shareButton.textContent = ok ? '✓ Link copiat!' : 'Nu s-a putut copia';
    show(this.copyToast, ok);
    window.clearTimeout(this.copyReset);
    this.copyReset = window.setTimeout(() => {
      this.shareButton.textContent = SHARE_LABEL;
      show(this.copyToast, false);
    }, COPIED_MS);
  }

  /** For good, no confirmation: the seat is freed at once. */
  private leave(): void {
    this.transport.dispose();
    this.host.go({ to: 'menu', data: {} });
  }
}

/** The power-up frequency levels as the lobby names them. */
const FREQ_LABELS: Record<number, string> = { 1: 'rar', 2: 'din când în când', 3: 'des', 4: 'foarte des', 5: 'haos' };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API needs a secure context; fall back to the legacy copy command.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}
