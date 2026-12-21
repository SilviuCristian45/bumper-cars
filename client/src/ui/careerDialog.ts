import {
  ACHIEVEMENTS,
  ACHIEVEMENT_BONUS_XP,
  DAILY_BONUS_XP,
  hasDailyBonusAvailable,
  loadCareer,
  rankForXp,
} from '../progression';
import { openDialog } from './dialog';
import { el } from './el';
import { button } from './html';

/** Full Career Profile, Lifetime Stats & 10 Unlockable Achievements modal (Phaser-free, shared by 2D and 3D). */
export function openCareerDialog(playerName: string): void {
  const career = loadCareer();
  const info = rankForXp(career.xp);
  const owned = new Set(career.achievements);
  const winRate = career.matches > 0 ? Math.round((career.matchWins / career.matches) * 100) : 0;

  const barFill = el('div', { class: 'xp-bar-fill' });
  barFill.style.width = `${info.pct}%`;
  const nextLine = info.next
    ? `${info.into} / ${info.needed} XP până la ${info.next.icon} ${info.next.title}`
    : 'Ai atins rangul maxim! Ești legendă la bâlci.';

  const stats = [
    ['Meciuri', String(career.matches)],
    ['Victorii', `${career.matchWins} (${winRate}%)`],
    ['Scoși din ring', String(career.totalKnockouts)],
    ['Serie maximă', `🔥 ${career.bestStreak}`],
    ['Power-up-uri', String(career.totalPickups)],
    ['Pârțuri date', `💨 ${career.totalFarts}`],
  ].map(([label, value]) =>
    el('div', { class: 'career-stat' }, [
      el('strong', { text: value }),
      el('span', { text: label }),
    ]),
  );

  const achItems = ACHIEVEMENTS.map((a) => {
    const unlocked = owned.has(a.id);
    return el('div', { class: `ach-card${unlocked ? ' unlocked' : ''}` }, [
      el('div', { class: 'ach-icon', text: unlocked ? a.icon : '🔒', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'ach-info' }, [
        el('strong', { text: a.title }),
        el('p', { text: a.description }),
      ]),
      el('span', { class: 'ach-xp', text: unlocked ? '✓' : `+${ACHIEVEMENT_BONUS_XP}` }),
    ]);
  });

  const dailyNote = hasDailyBonusAvailable(career)
    ? el('div', { class: 'daily-banner', text: `🎁 Bonusul zilei disponibil! Joacă un meci azi pentru +${DAILY_BONUS_XP} XP!` })
    : el('div', { class: 'daily-banner claimed', text: '✓ Bonusul zilei a fost încasat azi. Revino mâine!' });

  const dialog = openDialog(
    [
      el('div', { class: 'career-modal-head' }, [
        el('span', { class: 'eyebrow', text: `PROFIL · ${playerName.toUpperCase()}` }),
        el('h2', { text: `${info.current.icon} Lv.${info.current.level} · ${info.current.title}` }),
        el('div', { class: 'xp-bar' }, [barFill]),
        el('p', { class: 'career-next', text: nextLine }),
      ]),
      dailyNote,
      el('div', { class: 'career-stats-grid' }, stats),
      el('div', { class: 'ach-section-head' }, [
        el('strong', { text: '🏅 Realizări' }),
        el('span', { text: `${career.achievements.length} / ${ACHIEVEMENTS.length} deblocate` }),
      ]),
      el('div', { class: 'ach-grid' }, achItems),
      button('Gata', () => dialog.close(), 'primary', 'medium'),
    ],
    () => dialog.close(),
  );
}
