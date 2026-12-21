import { isTouch } from '../device';
import { el } from '../ui/el';
import { button, onKeyFor, title } from '../ui/html';
import type { MenuData, ScreenHost } from './host';

const HIGHLIGHTS = ['🏎️ Până la 6 jucători', '⚡ Power-up-uri', '🏆 Clasament online'];

/** Title screen. Its click is also the user gesture browsers want before sound. Next: the nickname. */
export function showIntro(host: ScreenHost, next: MenuData): void {
  const enter = () => host.go({ to: 'name', data: next });
  const cta = button('Intră la bâlci', enter, 'primary', 'big');
  cta.classList.add('hero-cta');
  host.mount('intro', [
    title(),
    el('p', { class: 'subtitle', text: 'Mașinuțe tamponate, noaptea, la bâlci' }),
    el('div', { class: 'intro-pills' }, HIGHLIGHTS.map((text) => el('span', { class: 'pill', text }))),
    next.invite ? el('div', { class: 'invite-pill', text: `🎟️ Invitație în camera ${next.invite}` }) : null,
    el('div', { class: 'intro-cta-wrap' }, [
      cta,
      isTouch ? null : el('span', { class: 'key-hint', text: 'sau apasă Enter' }),
    ]),
  ]);
  onKeyFor(host.life, 'Enter', enter);
}
