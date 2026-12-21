import { computeStandings, type GameState } from '@masinute/shared';
import { playSfx } from './audio/sfx';
import { load, save } from './storage';
import { el } from './ui/el';

// Psychological retention loop (Phaser-free, shared by 2D and 3D):
// Career XP, 10 funny Romanian ranks, win streak, daily first-match bonus,
// 3 rotating mini-missions, and 10 unlockable achievements.

const STORAGE_KEY = 'career';
export const DAILY_BONUS_XP = 80;
export const ACHIEVEMENT_BONUS_XP = 75;

export interface RankDef {
  readonly level: number;
  readonly icon: string;
  readonly title: string;
  readonly xp: number;
}

export const RANKS: readonly RankDef[] = [
  { level: 1, icon: '🎟️', title: 'Vizitator la Bâlci', xp: 0 },
  { level: 2, icon: '🚗', title: 'Șofer de Duminică', xp: 100 },
  { level: 3, icon: '💥', title: 'Tamponator Amator', xp: 240 },
  { level: 4, icon: '🌭', title: 'Maestru la Mici', xp: 420 },
  { level: 5, icon: '⚡', title: 'Regele Boost-ului', xp: 650 },
  { level: 6, icon: '🥃', title: 'Veteran de Bâlci', xp: 950 },
  { level: 7, icon: '👑', title: 'Dominatorul Ringului', xp: 1300 },
  { level: 8, icon: '🔥', title: 'Spaima Bâlciului', xp: 1750 },
  { level: 9, icon: '💎', title: 'Legenda Mașinuțelor', xp: 2300 },
  { level: 10, icon: '🏆', title: 'Zeul Tamponărilor', xp: 3000 },
];

export type MissionId = 'ko3' | 'ko6' | 'pu4' | 'win2' | 'play2' | 'clean1' | 'bumps15' | 'streak2';

export interface MissionDef {
  readonly id: MissionId;
  readonly icon: string;
  readonly label: string;
  readonly target: number;
  readonly rewardXp: number;
}

export const MISSIONS: readonly MissionDef[] = [
  { id: 'ko3', icon: '💥', label: 'Scoate 3 rivali din ring', target: 3, rewardXp: 60 },
  { id: 'pu4', icon: '⚡', label: 'Adună 4 power-up-uri', target: 4, rewardXp: 55 },
  { id: 'win2', icon: '🏆', label: 'Câștigă 2 runde', target: 2, rewardXp: 75 },
  { id: 'play2', icon: '🏎️', label: 'Joacă 2 meciuri', target: 2, rewardXp: 50 },
  { id: 'clean1', icon: '🛡️', label: 'Termină un meci fără auto-ieșire', target: 1, rewardXp: 70 },
  { id: 'bumps15', icon: '🔨', label: 'Dă 15 lovituri în ring', target: 15, rewardXp: 55 },
  { id: 'streak2', icon: '👑', label: 'Fă un Dublu KO (2 la rând)', target: 1, rewardXp: 90 },
  { id: 'ko6', icon: '🔥', label: 'Scoate 6 rivali din ring', target: 6, rewardXp: 110 },
];

export type AchievementId =
  | 'firstKo'
  | 'doubleKo'
  | 'dominator'
  | 'fartMaster'
  | 'untouchable'
  | 'collector'
  | 'tripleWin'
  | 'partySoul'
  | 'bumperKing'
  | 'veteran';

export interface AchievementDef {
  readonly id: AchievementId;
  readonly icon: string;
  readonly title: string;
  readonly description: string;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'firstKo', icon: '🎯', title: 'Primul Sânge', description: 'Scoate primul tău rival din ring.' },
  { id: 'doubleKo', icon: '🔥', title: 'Pe Val', description: 'Fă un Dublu KO (2 scoși la rând).' },
  { id: 'dominator', icon: '👑', title: 'Apucături de Dominatoare', description: 'Scoate 3 rivali la rând într-un meci.' },
  { id: 'fartMaster', icon: '💨', title: 'Maestrul Pârțului', description: 'Împuțește situația de 5 ori (taunt sau ulei).' },
  { id: 'untouchable', icon: '🛡️', title: 'Imbatabil', description: 'Câștigă un meci fără nicio auto-ieșire.' },
  { id: 'collector', icon: '⚡', title: 'Vânător de Bonusuri', description: 'Adună 15 power-up-uri în total.' },
  { id: 'tripleWin', icon: '🏆', title: 'Triplă Victorie', description: 'Ajunge la o serie de 3 victorii consecutive.' },
  { id: 'partySoul', icon: '🌐', title: 'Sufletul Petrecerii', description: 'Joacă 3 meciuri online cu prietenii.' },
  { id: 'bumperKing', icon: '🦍', title: 'Regele Ciocnirilor', description: 'Dă 100 de tamponări în total.' },
  { id: 'veteran', icon: '💎', title: 'Veteran de Bâlci', description: 'Ajunge la Nivelul 5 în carieră.' },
];

const MISSION_MAP = new Map<MissionId, MissionDef>(MISSIONS.map((m) => [m.id, m]));
const ACHIEVEMENT_SET = new Set<string>(ACHIEVEMENTS.map((a) => a.id));

export interface ActiveMission {
  id: MissionId;
  progress: number;
}

export interface CareerProfile {
  xp: number;
  matches: number;
  onlineMatches: number;
  matchWins: number;
  winStreak: number;
  bestStreak: number;
  totalKnockouts: number;
  totalPickups: number;
  totalBumps: number;
  totalFarts: number;
  lastDailyDate: string;
  achievements: AchievementId[];
  missions: ActiveMission[];
  nextMissionCursor: number;
}

export interface MatchReward {
  xpEarned: number;
  onlineBonus: boolean;
  dailyBonus: boolean;
  oldRank: RankDef;
  newRank: RankDef;
  leveledUp: boolean;
  completedMissions: MissionDef[];
  unlockedAchievements: AchievementDef[];
  winStreak: number;
  wonMatch: boolean;
  place: number;
  profile: CareerProfile;
}

export function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function hasDailyBonusAvailable(profile: Readonly<CareerProfile>, now = new Date()): boolean {
  return profile.lastDailyDate !== todayKey(now);
}

export function rankForXp(xp: number): { current: RankDef; next: RankDef | null; pct: number; into: number; needed: number } {
  let current = RANKS[0]!;
  for (const r of RANKS) {
    if (xp >= r.xp) current = r;
  }
  const next = RANKS.find((r) => r.level === current.level + 1) ?? null;
  if (!next) return { current, next: null, pct: 100, into: xp - current.xp, needed: 0 };
  const span = next.xp - current.xp;
  const into = Math.max(0, xp - current.xp);
  return { current, next, pct: Math.min(100, Math.round((into / span) * 100)), into, needed: span };
}

function defaultProfile(): CareerProfile {
  return {
    xp: 0,
    matches: 0,
    onlineMatches: 0,
    matchWins: 0,
    winStreak: 0,
    bestStreak: 0,
    totalKnockouts: 0,
    totalPickups: 0,
    totalBumps: 0,
    totalFarts: 0,
    lastDailyDate: '',
    achievements: [],
    missions: [
      { id: 'ko3', progress: 0 },
      { id: 'pu4', progress: 0 },
      { id: 'win2', progress: 0 },
    ],
    nextMissionCursor: 3,
  };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

export function loadCareer(): CareerProfile {
  const raw = load(STORAGE_KEY);
  if (!raw) return defaultProfile();
  try {
    const parsed = JSON.parse(raw) as Partial<CareerProfile>;
    const base = defaultProfile();
    const validMissions = Array.isArray(parsed.missions)
      ? parsed.missions
          .filter((m): m is ActiveMission => !!m && MISSION_MAP.has(m.id as MissionId) && typeof m.progress === 'number')
          .slice(0, 3)
      : [];
    const validAchievements = Array.isArray(parsed.achievements)
      ? [...new Set(parsed.achievements.filter((id): id is AchievementId => typeof id === 'string' && ACHIEVEMENT_SET.has(id)))]
      : [];
    const profile: CareerProfile = {
      xp: num(parsed.xp),
      matches: num(parsed.matches),
      onlineMatches: num(parsed.onlineMatches),
      matchWins: num(parsed.matchWins),
      winStreak: num(parsed.winStreak),
      bestStreak: num(parsed.bestStreak),
      totalKnockouts: num(parsed.totalKnockouts),
      totalPickups: num(parsed.totalPickups),
      totalBumps: num(parsed.totalBumps),
      totalFarts: num(parsed.totalFarts),
      lastDailyDate: typeof parsed.lastDailyDate === 'string' ? parsed.lastDailyDate : '',
      achievements: validAchievements,
      missions: validMissions.length > 0 ? validMissions : base.missions,
      nextMissionCursor: typeof parsed.nextMissionCursor === 'number' ? num(parsed.nextMissionCursor) : base.nextMissionCursor,
    };
    fillMissions(profile);
    return profile;
  } catch {
    return defaultProfile();
  }
}

function saveCareer(profile: CareerProfile): void {
  save(STORAGE_KEY, JSON.stringify(profile));
}

function fillMissions(profile: CareerProfile): void {
  const activeIds = new Set(profile.missions.map((m) => m.id));
  let guard = 0;
  while (profile.missions.length < 3 && guard++ < MISSIONS.length * 2) {
    const pick = MISSIONS[profile.nextMissionCursor % MISSIONS.length]!;
    profile.nextMissionCursor = (profile.nextMissionCursor + 1) % MISSIONS.length;
    if (!activeIds.has(pick.id)) {
      profile.missions.push({ id: pick.id, progress: 0 });
      activeIds.add(pick.id);
    }
  }
}

export function missionDef(id: MissionId): MissionDef {
  return MISSION_MAP.get(id) ?? MISSIONS[0]!;
}

/** Increments the player's lifetime fart counter (taunt / oil puddle) for the Maestrul Pârțului achievement. */
export function recordFartAction(): void {
  const profile = loadCareer();
  profile.totalFarts += 1;
  saveCareer(profile);
}

/** Updates career XP, daily bonus, win streak, missions, and achievements once a real match finishes. */
export function recordMatchResult(
  state: Readonly<GameState>,
  meId: string,
  online: boolean,
  bestKoStreak = 0,
): MatchReward | null {
  const me = state.players[meId];
  if (!me || me.left) return null;

  const profile = loadCareer();
  const oldRank = rankForXp(profile.xp).current;
  const standings = computeStandings(state as GameState);
  const place = Math.max(1, standings.indexOf(meId) + 1);
  const wonMatch = place === 1 && standings.length >= 2;

  profile.matches += 1;
  if (online) profile.onlineMatches += 1;
  profile.totalKnockouts += me.knockouts;
  profile.totalPickups += me.pickups;
  profile.totalBumps += me.bumps;
  if (wonMatch) {
    profile.matchWins += 1;
    profile.winStreak += 1;
    if (profile.winStreak > profile.bestStreak) profile.bestStreak = profile.winStreak;
  } else {
    profile.winStreak = 0;
  }

  // Match base XP: rewards participation, knockouts, round wins, pickups, and podium finish.
  let baseXp = 20 + me.wins * 18 + me.knockouts * 12 + me.pickups * 4;
  if (place === 1) baseXp += 35;
  else if (place === 2) baseXp += 20;
  else if (place === 3) baseXp += 10;
  if (online) baseXp = Math.round(baseXp * 1.5);

  // Daily first-match bonus.
  const today = todayKey();
  const dailyBonus = profile.lastDailyDate !== today;
  if (dailyBonus) {
    profile.lastDailyDate = today;
    baseXp += DAILY_BONUS_XP;
  }

  // Advance active mini-missions.
  const completedMissions: MissionDef[] = [];
  const remaining: ActiveMission[] = [];
  let missionXp = 0;

  for (const m of profile.missions) {
    const def = missionDef(m.id);
    let delta = 0;
    if (m.id === 'ko3' || m.id === 'ko6') delta = me.knockouts;
    else if (m.id === 'pu4') delta = me.pickups;
    else if (m.id === 'win2') delta = me.wins;
    else if (m.id === 'play2') delta = 1;
    else if (m.id === 'clean1') delta = me.selfOuts === 0 ? 1 : 0;
    else if (m.id === 'bumps15') delta = me.bumps;
    else if (m.id === 'streak2') delta = bestKoStreak >= 2 ? 1 : 0;

    const nextProgress = m.progress + delta;
    if (nextProgress >= def.target) {
      completedMissions.push(def);
      missionXp += def.rewardXp;
    } else {
      remaining.push({ id: m.id, progress: nextProgress });
    }
  }

  profile.missions = remaining;
  fillMissions(profile);

  // Evaluate newly unlocked achievements.
  const owned = new Set<AchievementId>(profile.achievements);
  const unlockedAchievements: AchievementDef[] = [];
  const check = (id: AchievementId, condition: boolean) => {
    if (!condition || owned.has(id)) return;
    owned.add(id);
    profile.achievements.push(id);
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (def) unlockedAchievements.push(def);
  };

  check('firstKo', profile.totalKnockouts >= 1);
  check('doubleKo', bestKoStreak >= 2);
  check('dominator', bestKoStreak >= 3);
  check('fartMaster', profile.totalFarts >= 5);
  check('untouchable', wonMatch && me.selfOuts === 0);
  check('collector', profile.totalPickups >= 15);
  check('tripleWin', profile.bestStreak >= 3);
  check('partySoul', profile.onlineMatches >= 3);
  check('bumperKing', profile.totalBumps >= 100);

  let achXp = unlockedAchievements.length * ACHIEVEMENT_BONUS_XP;
  profile.xp += baseXp + missionXp + achXp;

  // Re-check level 5 achievement after XP is granted.
  if (rankForXp(profile.xp).current.level >= 5 && !owned.has('veteran')) {
    check('veteran', true);
    achXp += ACHIEVEMENT_BONUS_XP;
    profile.xp += ACHIEVEMENT_BONUS_XP;
  }

  const xpEarned = baseXp + missionXp + achXp;
  saveCareer(profile);

  const newRank = rankForXp(profile.xp).current;
  const leveledUp = newRank.level > oldRank.level;
  if ((leveledUp || completedMissions.length > 0 || unlockedAchievements.length > 0) && typeof window !== 'undefined') {
    window.setTimeout(() => playSfx('levelup', 0.9), 900);
  }

  return {
    xpEarned,
    onlineBonus: online,
    dailyBonus,
    oldRank,
    newRank,
    leveledUp,
    completedMissions,
    unlockedAchievements,
    winStreak: profile.winStreak,
    wonMatch,
    place,
    profile,
  };
}

/** Compact HTML reward card rendered on the podium (shared by 2D and 3D). */
export function createRewardCard(reward: MatchReward): HTMLElement {
  const info = rankForXp(reward.profile.xp);
  const xpLabel = reward.onlineBonus ? `+${reward.xpEarned} XP (×1.5 ONLINE)` : `+${reward.xpEarned} XP`;

  const badges: HTMLElement[] = [el('span', { class: 'xp-gain-pill', text: xpLabel })];
  if (reward.dailyBonus) {
    badges.push(el('span', { class: 'daily-pill', text: `🎁 Bonusul zilei +${DAILY_BONUS_XP}` }));
  }
  if (reward.winStreak >= 2) {
    badges.push(el('span', { class: 'streak-pill', text: `🔥 Serie: ${reward.winStreak} victorii!` }));
  }

  const levelBanner = reward.leveledUp
    ? el('div', { class: 'levelup-banner', text: `⬆️ RANG NOU: ${reward.newRank.icon} ${reward.newRank.title}!` })
    : null;

  const achievementsDone =
    reward.unlockedAchievements.length > 0
      ? el(
          'div',
          { class: 'reward-missions-done' },
          reward.unlockedAchievements.map((a) =>
            el('div', { class: 'achievement-done-pill', text: `🏅 Realizare nouă: ${a.icon} ${a.title} (+${ACHIEVEMENT_BONUS_XP} XP)` }),
          ),
        )
      : null;

  const missionsDone =
    reward.completedMissions.length > 0
      ? el(
          'div',
          { class: 'reward-missions-done' },
          reward.completedMissions.map((m) =>
            el('div', { class: 'mission-done-pill', text: `🎉 ${m.icon} ${m.label} (+${m.rewardXp} XP)` }),
          ),
        )
      : null;

  const progressText = info.next
    ? `${info.current.icon} Lv.${info.current.level} ${info.current.title} · ${info.into}/${info.needed} XP`
    : `${info.current.icon} Lv.${info.current.level} ${info.current.title} · MAX`;

  const barFill = el('div', { class: 'xp-bar-fill' });
  barFill.style.width = `${info.pct}%`;

  const nextPreview = reward.profile.missions[0];
  const nextMissionLine = nextPreview
    ? el('div', {
        class: 'reward-next-mission',
        text: `Următoarea misiune: ${missionDef(nextPreview.id).icon} ${missionDef(nextPreview.id).label} (${nextPreview.progress}/${missionDef(nextPreview.id).target})`,
      })
    : null;

  return el('div', { class: 'reward-card' }, [
    levelBanner,
    el('div', { class: 'reward-top' }, badges),
    el('div', { class: 'xp-label', text: progressText }),
    el('div', { class: 'xp-bar' }, [barFill]),
    achievementsDone,
    missionsDone,
    nextMissionLine,
  ]);
}
