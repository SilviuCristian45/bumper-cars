import type { AwardId, NewRecord } from '@masinute/shared';

// The end-of-match texts, without Phaser: shared by the 2D podium (ui/Podium.ts) and the 3D one.

export const AWARD_TEXT: Record<AwardId, { title: string; detail: (n: number) => string }> = {
  batausul: { title: '👑 Dominatorul', detail: (n) => `a scos ${n} din ring fără milă` },
  kamikaze: { title: '🤡 Kamikaze de Bâlci', detail: (n) => `a sărit singur de ${n} ${n === 1 ? 'dată' : 'ori'}` },
  neclintitul: { title: '🪨 Neclintitul', detail: (n) => (n === 0 ? 'n-a căzut niciodată din ring!' : `doar ${n} ${n === 1 ? 'ieșire' : 'ieșiri'}`) },
  ciocanarul: { title: '🔨 Ciocănarul', detail: (n) => `${n} tamponări la activ` },
  colectionarul: { title: '🛍️ Vânător de Bonusuri', detail: (n) => `${n} power-up-uri adunate` },
  uriasul: { title: '🦍 Tancul Bâlciului', detail: (n) => `${n} ${n === 1 ? 'strivit' : 'striviți'} cât era uriaș` },
};

/** "★ Ai intrat în top! Locul 4 · Ana: record nou, locul 2 ★" (mine first), '' when nobody set one. */
export function recordsLine(records: readonly NewRecord[], me: string): string {
  const parts = [...records]
    .sort((a, b) => Number(b.playerId === me) - Number(a.playerId === me) || a.place - b.place)
    .map((r) =>
      r.playerId === me
        ? `${r.kind === 'top' ? 'Ai intrat în top!' : 'Record nou!'} Locul ${r.place}`
        : `${r.name}: ${r.kind === 'top' ? 'a intrat în top' : 'record nou'}, locul ${r.place}`,
    );
  return parts.length > 0 ? `★ ${parts.join('  ·  ')} ★` : '';
}
