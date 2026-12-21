import { getSetting, onSettingChange, setSetting } from '../settings';
import { el } from './el';
import { isTyping } from './html';
import { fullscreenAvailable, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen';

// Music, sound and fullscreen toggles in the top-right corner, over every screen from the intro on
// (F also toggles fullscreen). The music one is the "Muzică" setting: only the song, the effects stay.

const SVG_NS = 'http://www.w3.org/2000/svg';

const SPEAKER = '<path d="M4 11h6l6-7v24l-6-7H4z" fill="#fff4d6"/>';
const NOTE = '<path d="M12 23V8l14-3v15" stroke="#fff4d6" stroke-width="2.5" fill="none"/><circle cx="9" cy="23" r="3.5" fill="#fff4d6"/><circle cx="23" cy="20" r="3.5" fill="#fff4d6"/>';
const ICONS = {
  musicOn: NOTE,
  musicOff: `${NOTE}<path d="M5 5l22 22" stroke="#ff8fa3" stroke-width="3"/>`,
  soundOn: `${SPEAKER}<path d="M20 11a7 7 0 0 1 0 10M23 6.5a13 13 0 0 1 0 19" stroke="#fff4d6" stroke-width="2" fill="none"/>`,
  soundOff: `${SPEAKER}<path d="M20 11l9 10M29 11l-9 10" stroke="#ff8fa3" stroke-width="3"/>`,
  // Four corner brackets, at the edges (enter) or folded toward the middle (exit).
  fullscreenOn: '<path d="M6 13V6h7M26 13V6h-7M6 19v7h7M26 19v7h-7" stroke="#fff4d6" stroke-width="3" fill="none"/>',
  fullscreenOff: '<path d="M13 6v7H6M19 6v7h7M13 26v-7H6M19 26v-7h7" stroke="#fff4d6" stroke-width="3" fill="none"/>',
};

function icon(markup: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.innerHTML = markup;
  return svg;
}

/** The mute button's side of the sound (the 3D client has no sound yet: no button). */
export interface SoundToggle {
  isMuted(): boolean;
  toggle(): void;
}

export function initChrome(sound?: SoundToggle): void {
  const bar = el('div', { class: 'chrome' });
  const music = el('button', { class: 'icon-btn', attrs: { type: 'button' } });
  const syncMusic = () => {
    const on = getSetting('music');
    music.replaceChildren(icon(on ? ICONS.musicOn : ICONS.musicOff));
    music.classList.toggle('off', !on);
    music.setAttribute('aria-label', on ? 'Oprește muzica' : 'Pornește muzica');
    music.title = on ? 'Oprește muzica' : 'Pornește muzica';
  };
  music.addEventListener('click', () => {
    setSetting('music', !getSetting('music'));
    music.blur();
  });
  // Also switched from "Setări".
  onSettingChange((key) => {
    if (key === 'music') syncMusic();
  });
  syncMusic();
  bar.append(music);
  if (sound) {
    const mute = el('button', { class: 'icon-btn', attrs: { type: 'button' } });
    const syncMute = () => {
      const muted = sound.isMuted();
      mute.replaceChildren(icon(muted ? ICONS.soundOff : ICONS.soundOn));
      mute.classList.toggle('off', muted);
      mute.setAttribute('aria-label', muted ? 'Pornește sunetul' : 'Oprește sunetul');
      mute.title = muted ? 'Pornește sunetul' : 'Oprește sunetul';
    };
    mute.addEventListener('click', () => {
      sound.toggle();
      syncMute();
      mute.blur();
    });
    syncMute();
    bar.append(mute);
  }

  // Not offered where the browser has no Fullscreen API (Safari on iPhone).
  if (fullscreenAvailable) {
    const full = el('button', { class: 'icon-btn', attrs: { type: 'button' } });
    const syncFull = () => {
      full.replaceChildren(icon(isFullscreen() ? ICONS.fullscreenOff : ICONS.fullscreenOn));
      full.setAttribute('aria-label', isFullscreen() ? 'Ieși din ecran complet' : 'Ecran complet');
    };
    full.addEventListener('click', () => {
      toggleFullscreen();
      full.blur();
    });
    onFullscreenChange(syncFull);
    syncFull();
    bar.append(full);
    window.addEventListener('keydown', (e) => {
      if ((e.key === 'f' || e.key === 'F') && !e.repeat && !isTyping()) toggleFullscreen();
    });
  }
  document.body.append(bar);
}
