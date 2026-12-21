import { LEADERBOARD_MIN_HUMANS, LEADERBOARD_SIZE, nameKey, type LeaderboardEntry } from '@masinute/shared';
import { fetchLeaderboard, formatRecordDate } from '../net/leaderboard';
import { load } from '../storage';
import { el } from '../ui/el';
import { button, onKeyFor, title } from '../ui/html';
import type { ScreenHost } from './host';

const MEDALS = [
  { cls: 'gold', icon: '🥇', rank: '#1' },
  { cls: 'silver', icon: '🥈', rank: '#2' },
  { cls: 'bronze', icon: '🥉', rank: '#3' },
] as const;

/** "Clasament": the all-time top, opened from the menu's top navigation bar. */
export function showLeaderboard(host: ScreenHost): void {
  const back = () => host.go({ to: 'menu', data: {} });
  const content = el('div', { class: 'leaderboard-body' }, [el('p', { class: 'message info', text: 'Se încarcă clasamentul...' })]);
  const refreshBtn = button('↻ Actualizează', () => void loadRows(), 'ghost', 'small');
  const backTopBtn = button('← Înapoi', back, 'secondary', 'small');

  const loadRows = async () => {
    refreshBtn.disabled = true;
    content.replaceChildren(el('p', { class: 'message info', text: 'Se încarcă clasamentul...' }));
    await fetchRows(host, content, () => void loadRows(), back);
    if (host.isActive()) refreshBtn.disabled = false;
  };

  host.mount('leaderboard', [
    title(true),
    el('div', { class: 'lb-header' }, [
      backTopBtn,
      el('div', { class: 'lb-title-group' }, [
        el('h2', { text: '🏆 Clasament' }),
        el('span', { class: 'card-badge badge-gold', text: `TOP ${LEADERBOARD_SIZE}` }),
      ]),
      refreshBtn,
    ]),
    content,
    el('p', {
      class: 'note',
      text: `Intră doar meciurile online cu cel puțin ${LEADERBOARD_MIN_HUMANS} jucători (boții nu contează): cel mai bun meci al fiecărei porecle, după puncte, apoi runde câștigate.`,
    }),
  ]);
  onKeyFor(host.life, 'Escape', back);
  void loadRows();
}

async function fetchRows(host: ScreenHost, content: HTMLElement, onRetry: () => void, onBack: () => void): Promise<void> {
  const entries = await fetchLeaderboard();
  // The player may have gone back while the request was out.
  if (!host.isActive()) return;
  if (entries === null) {
    content.replaceChildren(
      el('div', { class: 'panel-card lb-empty' }, [
        el('p', { class: 'message', text: 'Clasamentul nu e disponibil acum: serverul nu răspunde.' }),
        el('div', { class: 'btn-row' }, [
          button('↻ Încearcă din nou', onRetry, 'primary', 'small'),
          button('Înapoi la meniu', onBack, 'secondary', 'small'),
        ]),
      ]),
    );
  } else if (entries.length === 0) {
    content.replaceChildren(
      el('div', { class: 'panel-card lb-empty' }, [
        el('p', { class: 'message info', text: 'Încă nu e niciun meci în clasament. Fii primul care intră în Top!' }),
        button('Creează un joc', onBack, 'primary', 'small'),
      ]),
    );
  } else {
    const me = nameKey(load('name') ?? '');
    const mine = me ? entries.find((e) => nameKey(e.name) === me) : undefined;
    const banner = mine
      ? el('div', { class: 'lb-me-banner ranked', text: `🌟 Ești pe locul #${mine.place} cu ${mine.points} puncte (${mine.matches} ${mine.matches === 1 ? 'meci' : 'meciuri'})!` })
      : el('div', { class: 'lb-me-banner', text: `🎯 Joacă un meci online cu cel puțin ${LEADERBOARD_MIN_HUMANS} jucători ca să intri în Top ${LEADERBOARD_SIZE}!` });

    const top3 = entries.slice(0, 3);
    const rest = entries.slice(3);
    const parts: HTMLElement[] = [banner, podiumCards(top3, me)];
    if (rest.length > 0) parts.push(table(rest, me));
    content.replaceChildren(el('div', { class: 'lb-stack' }, parts));
  }
}

function podiumCards(entries: LeaderboardEntry[], me: string): HTMLElement {
  const cards = entries.map((e, i) => {
    const medal = MEDALS[i]!;
    const isMe = !!me && nameKey(e.name) === me;
    return el('div', { class: `lb-podium-card ${medal.cls}${isMe ? ' me' : ''}` }, [
      el('div', { class: 'lb-podium-top' }, [
        el('span', { class: 'lb-medal', text: medal.icon, attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'lb-rank', text: medal.rank }),
        isMe ? el('span', { class: 'me-tag', text: 'tu' }) : null,
      ]),
      el('div', { class: 'lb-podium-name', text: e.name, attrs: { title: e.name } }),
      el('div', { class: 'lb-podium-pts' }, [
        el('strong', { text: String(e.points) }),
        el('span', { text: ' pct' }),
      ]),
      el('div', { class: 'lb-podium-meta', text: `Runde ${e.wins}/${e.rounds} · 💥 ${e.knockouts} · ${e.matches}m` }),
      el('div', { class: 'lb-podium-date', text: formatRecordDate(e.endedAt) }),
    ]);
  });
  return el('div', { class: 'lb-podium' }, cards);
}

function table(entries: LeaderboardEntry[], me: string): HTMLElement {
  const head = el(
    'tr',
    {},
    [
      ['Loc', ''],
      ['Porecla', ''],
      ['Puncte', ''],
      ['Runde', 'Runde câștigate / runde în meci'],
      ['Scoși', 'Mașinuțe scoase din ring'],
      ['Meciuri', 'Meciuri jucate'],
      ['Data', 'Data celui mai bun meci'],
    ].map(([text, hint]) => el('th', { text, attrs: hint ? { title: hint } : {} })),
  );
  const rows = entries.map((e) => {
    const isMe = !!me && nameKey(e.name) === me;
    return el('tr', { class: isMe ? 'me' : '' }, [
      el('td', { class: 'place', text: `#${e.place}` }),
      el('td', { class: 'name' }, [e.name, isMe ? el('span', { class: 'me-tag inline', text: 'tu' }) : null]),
      el('td', { class: 'points', text: String(e.points) }),
      el('td', { text: `${e.wins}/${e.rounds}` }),
      el('td', { text: String(e.knockouts) }),
      el('td', { text: String(e.matches) }),
      el('td', { class: 'date', text: formatRecordDate(e.endedAt) }),
    ]);
  });
  const tableNode = el('table', { class: 'leaderboard-table' }, [el('thead', {}, [head]), el('tbody', {}, rows)]);
  // A narrow phone scrolls the table sideways instead of squeezing it.
  return el('div', { class: 'table-scroll' }, [tableNode]);
}
