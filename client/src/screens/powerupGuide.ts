import {
  POWERUP_KINDS, RACE_POWERUP_KINDS, WINTER_POWERUP_KINDS,
  PU_GHOST, PU_HORN, PU_LIFEBUOY, PU_MICI, PU_OIL, PU_PROTEIN, PU_SODA, PU_SPRINGS, PU_TUICA,
  PU_WINTER_BELL, PU_WINTER_CHAINS, PU_WINTER_COOKIE,
  type ArenaMap,
} from '@masinute/shared';
import { hexColor, POWERUP_INFO } from '../render/powerupInfo';
import { POWERUP_DRAW, POWERUP_TEX } from '../render/powerupTextures';
import { el } from '../ui/el';
import { button, type Lifetime } from '../ui/html';

export const ARENA_LABELS: Record<ArenaMap, string> = {
  classic: 'Bâlciul clasic',
  winter: 'Poiana de Crăciun',
  salina: 'Salina Turda',
  transfagarasan: 'Transfăgărășan',
};

const descriptions: Record<number, string> = {
  [PU_HORN]: 'O undă de șoc împinge mașinile din jur, mai puternic pe cele mai apropiate. Contează ca lovitură la punctaj.',
  [PU_MICI]: 'Timp de 6 secunde ai masă dublă și mergi puțin mai lent. Ești mai greu de împins și lovești mai tare.',
  [PU_LIFEBUOY]: 'În următoarele 10 secunde, prima ieșire din ring e anulată și mașina e împinsă spre centru.',
  [PU_OIL]: 'Lași în urmă o baltă timp de 8 secunde. Ceilalți alunecă pe ea, iar dacă ies din ring în 3 secunde după derapaj, primești un punct.',
  [PU_TUICA]: 'În următoarele 8 secunde, primul rival pe care îl lovești are direcția de virare inversată timp de 4 secunde.',
  [PU_SPRINGS]: 'Timp de 5 secunde, loviturile tale îi împing de două ori mai tare pe ceilalți.',
  [PU_SODA]: 'Timp de 5 secunde, viteza maximă crește cu 60%, accelerația cu 50%, iar aderența scade.',
  [PU_PROTEIN]: 'Timp de 6 secunde, mașina crește până la 1,7 ori raza normală și are masă triplă. Accelerezi puțin mai lent.',
  [PU_GHOST]: 'Timp de 5 secunde ești aproape invizibil și treci prin alte mașini. Uleiul și marginea ringului te afectează în continuare.',
  [PU_WINTER_CHAINS]: 'Timp de 6 secunde ai aderență mai bună, inclusiv pe gheață.',
  [PU_WINTER_BELL]: 'Pornește imediat un boost fără să consume încărcarea mașinii.',
  [PU_WINTER_COOKIE]: 'Timp de 5 secunde, ciocnirile primite te împing mai puțin.',
};

function powerupRow(kind: number): HTMLElement {
  const size = String(POWERUP_TEX);
  const icon = el('canvas', { attrs: { width: size, height: size, 'aria-hidden': 'true' } });
  const context = icon.getContext('2d');
  if (context) POWERUP_DRAW[kind]!(context);
  const info = POWERUP_INFO[kind]!;
  const item = el('li', {}, [
    icon,
    el('div', {}, [el('strong', { text: info.name }), el('p', { text: descriptions[kind]! })]),
  ]);
  item.style.setProperty('--pu-color', hexColor(info.color));
  return item;
}

function createGuide(): HTMLDialogElement {
  const titleId = 'powerup-guide-title';
  const dialog = el('dialog', { class: 'powerup-guide', attrs: { 'aria-labelledby': titleId } });
  const close = button('✕ Închide', () => dialog.close(), 'secondary', 'small');
  close.autofocus = true;
  const sections = [
    el('section', {}, [
      el('h3', { text: '🎡 Bâlciul clasic & 🧂 Salina Turda' }),
      el('ul', {}, POWERUP_KINDS.map(powerupRow)),
    ]),
    el('section', {}, [
      el('h3', { text: `❄️ ${ARENA_LABELS.winter}` }),
      el('ul', {}, WINTER_POWERUP_KINDS.map(powerupRow)),
    ]),
    el('section', {}, [
      el('h3', { text: `🏔️ ${ARENA_LABELS.transfagarasan} (Racing)` }),
      el('ul', {}, RACE_POWERUP_KINDS.map(powerupRow)),
    ]),
  ];
  dialog.append(
    el('header', {}, [el('h2', { text: '⚡ Ghid de power-up-uri', attrs: { id: titleId } }), close]),
    el('div', { class: 'powerup-guide-body' }, [
      el('p', { class: 'guide-intro', text: 'Treci peste un power-up ca să-l activezi instant. Poți avea un singur efect temporar activ pe mașină.' }),
      el('div', { class: 'powerup-guide-maps' }, sections),
    ]),
  );
  // Backdrop click closes the dialog intuitively.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  return dialog;
}

export function powerupGuideButton(life: Lifetime, label = '⚡ Ghid power-up-uri'): HTMLButtonElement {
  let guide: HTMLDialogElement | undefined;
  life.onEnd(() => guide?.remove());
  const trigger = button(
    label,
    () => {
      guide ??= createGuide();
      guide.querySelector('.powerup-guide-body')!.scrollTop = 0;
      guide.showModal();
    },
    'ghost',
    'small',
  );
  trigger.classList.add('powerup-guide-button');
  trigger.setAttribute('aria-haspopup', 'dialog');
  return trigger;
}
