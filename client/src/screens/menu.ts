import { MAX_PLAYERS, sanitizeName } from '@masinute/shared';
import { isTouch } from '../device';
import { currentAuth, isLoggedInAs, syncAuth } from '../net/auth';
import type { GameTransport } from '../net/GameTransport';
import { abandonResumableRoom, createOfflineRoom, createRoom, joinRoom, onlineEnabled, resumeRoom, RoomError } from '../net/rooms';
import { ACHIEVEMENTS, DAILY_BONUS_XP, hasDailyBonusAvailable, loadCareer, missionDef, rankForXp } from '../progression';
import { load } from '../storage';
import { openAccountDialog } from '../ui/accountDialog';
import { openAdminDialog } from '../ui/adminDialog';
import { openCareerDialog } from '../ui/careerDialog';
import { CodeInput } from '../ui/CodeInput';
import { openDialog } from '../ui/dialog';
import { el } from '../ui/el';
import { button, setButtonStyle, title } from '../ui/html';
import { installHint } from '../ui/installHint';
import { news3dBanner, otherClientButton } from '../ui/otherClient';
import type { MenuData, ScreenHost } from './host';
import { powerupGuideButton } from './powerupGuide';

/** Main hub: prominent top bar (profile + leaderboard + guide + settings + 2D/3D), 2 multiplayer cards, and an instant solo play strip. */
export class MenuScreen {
  private readonly status: HTMLElement;
  private codeProblem!: HTMLElement;
  private codeInput!: CodeInput;
  private createButton!: HTMLButtonElement;
  private readonly offlineButton: HTMLButtonElement;
  private readonly leaderboardButton: HTMLButtonElement | null;
  private busy = false;

  constructor(
    private readonly host: ScreenHost,
    opts: MenuData,
  ) {
    this.status = el('p', { class: 'message status', text: opts.message ?? '' });
    this.offlineButton = button('Joacă offline cu boți', () => this.onPlayOffline(), onlineEnabled ? 'play' : 'primary', 'medium');
    // Prominent trophy pill in the top navigation bar (online builds only).
    this.leaderboardButton = onlineEnabled ? button('🏆 Clasament', () => this.openLeaderboard(), 'gold', 'small') : null;
    if (this.leaderboardButton) this.leaderboardButton.classList.add('nav-leaderboard');
    const guideBtn = powerupGuideButton(host.life, '⚡ Ghid');
    guideBtn.classList.remove('powerup-guide-button');
    const settingsBtn = button('⚙ Setări', () => host.openSettings(), 'ghost', 'small');
    const auth = currentAuth();
    const isAdmin = onlineEnabled && auth?.user.role === 'admin' && isLoggedInAs(this.playerName());
    const adminBtn = isAdmin ? button('🛡️ Admin', () => openAdminDialog(), 'danger', 'small') : null;

    host.mount('menu', [
      title(true),
      el('div', { class: 'menu-topbar' }, [
        this.playingAs(),
        el('nav', { class: 'menu-nav', attrs: { 'aria-label': 'Meniu rapid' } }, [
          adminBtn,
          this.leaderboardButton,
          guideBtn,
          settingsBtn,
          otherClientButton(host.otherClient, opts.invite),
        ]),
      ]),
      host.otherClient === '3d' ? news3dBanner(opts.invite) : null,
      el('div', { class: 'cards' }, [this.createCreateCard(), this.createJoinCard()]),
      this.createSoloStrip(),
      this.createCareerStrip(),
      this.status,
      installHint(),
    ]);

    if (opts.switchFrom !== undefined && opts.invite) this.askSwitch(opts.switchFrom, opts.invite);
    else if (opts.resume) this.resume();
    else if (opts.invite) this.joinInvite(opts.invite);
    else if (!isTouch && onlineEnabled) this.codeInput.focus();

    // Refresh auth session quietly (updates Admin button / clears revoked sessions).
    if (onlineEnabled && auth) {
      const prevRole = auth.user.role;
      void syncAuth().then((fresh) => {
        if (!host.isActive() || this.busy) return;
        if (!fresh || fresh.role !== prevRole) host.go({ to: 'menu', data: {} });
      });
    }
  }

  private resume(): void {
    void this.connect(resumeRoom(), 'Se reconectează la joc...');
  }

  /** A link to another room while this tab still has a game: the link wins, once confirmed. */
  private askSwitch(current: string, invite: string): void {
    const from = current ? ` (${current})` : '';
    const stay = () => {
      dialog.close();
      // Whatever happens, a later reload should not ask again.
      forgetInviteInUrl();
      this.resume();
    };
    const dialog = openDialog(
      [
        el('h2', { text: `Ieși din jocul curent${from}\nși intri în ${invite}?` }),
        el('div', { class: 'btn-row' }, [
          button(
            `Da, intru în ${invite}`,
            () => {
              dialog.close();
              this.setStatus('Ieși din jocul curent...', true);
              void abandonResumableRoom().then(() => this.joinInvite(invite));
            },
            'primary',
          ),
          button('Nu, rămân', stay, 'secondary'),
        ]),
      ],
      stay,
    );
  }

  /** Clickable player profile badge in the top bar: opens Account modal (lock nickname / login / logout) online, or name edit offline. */
  private playingAs(): HTMLElement {
    const career = loadCareer();
    const { current } = rankForXp(career.xp);
    const name = this.playerName();
    const auth = currentAuth();
    const locked = onlineEnabled && isLoggedInAs(name);
    const isAdmin = locked && auth?.user.role === 'admin';
    const actionHint = !onlineEnabled ? '✎' : isAdmin ? '👑' : locked ? '🔒' : '🔓 Blochează';
    const pill = el(
      'button',
      {
        class: `profile-pill${locked ? ' locked' : ''}`,
        attrs: {
          type: 'button',
          title: onlineEnabled
            ? locked
              ? `Cont protejat (${isAdmin ? 'Admin' : 'blocat cu parolă'}) · Clic pentru opțiuni cont`
              : 'Clic ca să îți blochezi porecla cu parolă sau să schimbi numele'
            : 'Schimbă porecla',
        },
        onClick: () => {
          if (this.busy) return;
          if (!onlineEnabled) {
            this.host.go({ to: 'name', data: { edit: true } });
            return;
          }
          openAccountDialog({
            currentName: name,
            onChanged: () => this.host.go({ to: 'menu', data: {} }),
            onEditGuestName: () => this.host.go({ to: 'name', data: { edit: true } }),
            onOpenAdmin: () => openAdminDialog(),
          });
        },
      },
      [
        el('span', { class: 'profile-avatar', text: current.icon, attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'profile-name', text: name }),
        el('span', { class: 'profile-rank', text: `Lv.${current.level}` }),
        career.winStreak >= 2 ? el('span', { class: 'profile-streak', text: `🔥${career.winStreak}`, attrs: { title: `Serie de ${career.winStreak} victorii` } }) : null,
        el('span', { class: 'profile-edit', text: actionHint }),
      ],
    );
    return pill;
  }

  /** Compact Career Rank + 3 active mini-missions strip under the solo bar (Zeigarnik retention hook). */
  private createCareerStrip(): HTMLElement {
    const career = loadCareer();
    const info = rankForXp(career.xp);
    const barFill = el('div', { class: 'xp-bar-fill' });
    barFill.style.width = `${info.pct}%`;
    const rankText = info.next
      ? `${info.current.icon} ${info.current.title} · Lv.${info.current.level} (${info.into}/${info.needed} XP)`
      : `${info.current.icon} ${info.current.title} · Lv.${info.current.level} (MAX)`;

    const chips = career.missions.map((m) => {
      const def = missionDef(m.id);
      const pct = Math.min(100, Math.round((m.progress / def.target) * 100));
      const fill = el('div', { class: 'mission-bar-fill' });
      fill.style.width = `${pct}%`;
      return el('div', { class: 'mission-chip' }, [
        el('div', { class: 'mission-chip-top' }, [
          el('span', { class: 'mission-chip-label', text: `${def.icon} ${def.label}` }),
          el('span', { class: 'mission-chip-count', text: `${m.progress}/${def.target}` }),
        ]),
        el('div', { class: 'mission-bar' }, [fill]),
      ]);
    });

    const dailyBadge = hasDailyBonusAvailable(career)
      ? el('span', { class: 'daily-pill pulse', text: `🎁 Bonus azi +${DAILY_BONUS_XP} XP` })
      : null;
    const achBtn = button(
      `🏅 Realizări ${career.achievements.length}/${ACHIEVEMENTS.length}`,
      () => openCareerDialog(this.playerName()),
      'gold',
      'small',
    );
    achBtn.classList.add('career-open-btn');

    return el('div', { class: 'career-strip panel-card' }, [
      el('div', { class: 'career-head' }, [
        el('div', { class: 'career-head-left' }, [
          el('span', { class: 'career-rank-title', text: rankText }),
          dailyBadge,
        ]),
        el('div', { class: 'career-head-right' }, [
          onlineEnabled ? el('span', { class: 'career-bonus', text: '⚡ +50% XP online' }) : null,
          achBtn,
        ]),
      ]),
      el('div', { class: 'xp-bar compact' }, [barFill]),
      el('div', { class: 'mission-list' }, chips),
    ]);
  }

  private createCreateCard(): HTMLElement {
    this.createButton = button('Creează', () => this.onCreateRoom(), onlineEnabled ? 'primary' : 'secondary', 'medium');
    this.createButton.classList.add('card-action', 'full-width');
    const card = el('div', { class: 'card card-create clickable' }, [
      el('span', { class: 'card-badge badge-gold', text: onlineEnabled ? `ONLINE · PÂNĂ LA ${MAX_PLAYERS}` : 'OFFLINE' }),
      el('h2', { text: 'Creează joc' }),
      el('p', { text: `Invită până la ${MAX_PLAYERS - 1} prieteni cu un cod sau link` }),
      this.createButton,
      onlineEnabled ? null : el('p', { class: 'soon', text: 'Doar offline în această versiune' }),
    ]);
    card.addEventListener('click', (e) => {
      if (e.target !== this.createButton) this.onCreateRoom();
    });
    return card;
  }

  private createJoinCard(): HTMLElement {
    this.codeProblem = el('p', { class: 'problem' });
    this.codeInput = new CodeInput({
      onComplete: (code) => this.join(code),
      onProblem: (message) => (this.codeProblem.textContent = message),
    });
    return el('div', { class: 'card card-join' }, [
      el('span', { class: 'card-badge badge-cyan', text: 'COD DE INVITAȚIE' }),
      el('h2', { text: 'Intră la un prieten' }),
      el('p', { text: 'Scrie codul de 6 caractere sau lipește linkul' }),
      this.codeInput.element,
      this.codeProblem,
    ]);
  }

  private createSoloStrip(): HTMLElement {
    const strip = el('div', { class: 'solo-strip clickable' }, [
      el('div', { class: 'solo-info' }, [
        el('div', { class: 'solo-title-row' }, [
          el('span', { class: 'card-badge badge-emerald', text: 'INSTANT · SOLO' }),
          el('strong', { text: 'Antrenament cu boți' }),
        ]),
        el('p', { text: 'Intri imediat în ring, fără să aștepți prieteni · 3 nivele de dificultate' }),
      ]),
      this.offlineButton,
    ]);
    strip.addEventListener('click', (e) => {
      if (e.target !== this.offlineButton) this.onPlayOffline();
    });
    return strip;
  }

  private playerName(): string {
    return sanitizeName(load('name') ?? '');
  }

  private onCreateRoom(): void {
    void this.connect(createRoom(this.playerName()), 'Se creează jocul...');
  }

  private openLeaderboard(): void {
    if (!this.busy) this.host.go({ to: 'leaderboard' });
  }

  private onPlayOffline(): void {
    void this.connect(createOfflineRoom(this.playerName()), 'Se pregătește jocul offline...');
  }

  private join(code: string): void {
    void this.connect(joinRoom(code, this.playerName()), `Intri în ${code}...`);
  }

  private joinInvite(code: string): void {
    this.codeInput.setCode(code);
    // Whatever happens, a later reload of this page should not retry the invite.
    forgetInviteInUrl();
    this.join(code);
  }

  private async connect(pending: Promise<GameTransport>, message: string): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    this.setStatus(message, true);
    try {
      const transport = await pending;
      this.host.go({ to: 'lobby', transport });
    } catch (err) {
      this.setBusy(false);
      this.setStatus(err instanceof Error ? err.message : 'Nu s-a putut intra în joc.', false);
      // No server (or a full one): highlight "Joacă offline cu boți" right under the message.
      if (err instanceof RoomError && err.offline) setButtonStyle(this.offlineButton, 'primary');
    }
  }

  private setStatus(text: string, info: boolean): void {
    this.status.textContent = text;
    this.status.classList.toggle('info', info);
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.createButton.disabled = busy;
    this.offlineButton.disabled = busy;
    if (this.leaderboardButton) this.leaderboardButton.disabled = busy;
    this.codeInput.setDisabled(busy);
  }
}

function forgetInviteInUrl(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState(null, '', url);
}
