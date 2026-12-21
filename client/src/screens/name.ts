import { MAX_NAME_LENGTH, sanitizeName } from '@masinute/shared';
import { isTouch } from '../device';
import { checkNickname, isLoggedInAs, loginAccount } from '../net/auth';
import { onlineEnabled } from '../net/rooms';
import { load, save } from '../storage';
import { el } from '../ui/el';
import { button, keepInViewOnFocus, onKeyFor, show, title } from '../ui/html';
import type { MenuData, NameData, ScreenHost } from './host';

const EMPTY_MESSAGE = 'Scrie-ți porecla ca să continui.';
const RANDOM_NAMES = [
  'Fulger', 'Vârtej', 'Scânteie', 'Turbo', 'Zmeu', 'Săgeată', 'Tunet', 'Rachetă',
  'Steluță', 'Vijelie', 'Bolid', 'Cometă', 'Furtună', 'Spirex', 'Neon', 'Aventurier',
];

function randomNickname(current: string): string {
  const pool = RANDOM_NAMES.filter((n) => n.toLowerCase() !== current.trim().toLowerCase());
  return pool[Math.floor(Math.random() * pool.length)] ?? 'Fulger';
}

/** "Cum te cheamă?" — the first step after the intro. Locked nicknames prompt for their password. */
export function showName(host: ScreenHost, opts: NameData): void {
  const next = () => {
    const data: MenuData = { invite: opts.invite, message: opts.message };
    host.go({ to: 'menu', data });
  };
  const inviteLine = () => (opts.invite ? el('div', { class: 'invite-pill', text: `🎟️ Intri în jocul ${opts.invite}` }) : null);

  const saved = load('name')?.trim();
  if (saved && !opts.edit) {
    // Returning player: "Salut, {nume}!" with Continuă / Schimbă numele.
    const lockedBadge = isLoggedInAs(saved) ? el('span', { class: 'card-badge badge-emerald', text: '🔒 Cont autentificat' }) : null;
    const continueBtn = button('Continuă', next, 'primary', 'medium');
    continueBtn.classList.add('full-width');
    host.mount('name-screen', [
      title(true),
      el('div', { class: 'panel-card name-card' }, [
        el('span', { class: 'eyebrow', text: 'BINE AI REVENIT' }),
        el('h2', { text: `Salut, ${sanitizeName(saved)}!` }),
        lockedBadge,
        inviteLine(),
        el('div', { class: 'actions' }, [
          continueBtn,
          button('Schimbă numele', () => host.go({ to: 'name', data: { ...opts, edit: true } }), 'ghost', 'small'),
        ]),
      ]),
    ]);
    onKeyFor(host.life, 'Enter', next);
    return;
  }

  const input = el('input', {
    class: 'field big',
    attrs: { placeholder: 'Porecla ta', autocomplete: 'username', autocapitalize: 'words', enterkeyhint: 'done', 'aria-label': 'Porecla ta' },
  });
  input.maxLength = MAX_NAME_LENGTH;
  input.spellcheck = false;
  input.value = saved ?? '';
  keepInViewOnFocus(input);

  const passInput = el('input', {
    class: 'field',
    attrs: { type: 'password', placeholder: 'Parola contului', autocomplete: 'current-password', enterkeyhint: 'go', 'aria-label': 'Parola contului' },
  });
  passInput.maxLength = 72;
  keepInViewOnFocus(passInput);

  const lockPrompt = el('div', { class: 'lock-prompt' }, [
    el('p', { class: 'lock-prompt-title', text: '🔒 Această poreclă este protejată cu parolă' }),
    passInput,
  ]);
  show(lockPrompt, false);

  const counter = el('div', { class: 'counter' });
  const message = el('p', { class: 'message' });
  const submitButton = button('Continuă', () => void submit(), 'primary', 'medium');
  submitButton.classList.add('full-width');
  const randomButton = button('🎲 Nume aleatoriu', () => {
    input.value = randomNickname(input.value);
    needPasswordFor = '';
    passInput.value = '';
    show(lockPrompt, false);
    refresh();
    input.focus();
  }, 'ghost', 'small');

  host.mount('name-screen', [
    title(true),
    el('div', { class: 'panel-card name-card' }, [
      el('span', { class: 'eyebrow', text: 'INTRĂ ÎN RING' }),
      el('h2', { text: 'Cum te cheamă?' }),
      el('div', { class: 'field-wrap' }, [
        input,
        el('div', { class: 'field-meta' }, [randomButton, counter]),
      ]),
      lockPrompt,
      inviteLine(),
      el('div', { class: 'actions' }, [submitButton]),
      message,
    ]),
  ]);

  let needPasswordFor = '';
  let busy = false;

  const valid = () => input.value.trim().length > 0;
  const refresh = () => {
    counter.textContent = `${[...input.value].length}/${MAX_NAME_LENGTH}`;
    submitButton.classList.toggle('dim', !valid());
    if (valid()) message.textContent = '';
  };

  const setBusy = (state: boolean) => {
    busy = state;
    submitButton.disabled = state;
    input.disabled = state;
    passInput.disabled = state;
  };

  const submit = async () => {
    if (busy) return;
    if (!valid()) {
      message.textContent = EMPTY_MESSAGE;
      input.focus();
      return;
    }
    const clean = input.value.trim();

    // Already authenticated as this nickname: go straight through.
    if (isLoggedInAs(clean)) {
      save('name', clean);
      next();
      return;
    }

    // If we already know this nickname is locked, authenticate with the password.
    if (needPasswordFor === clean.toLowerCase()) {
      if (!passInput.value) {
        message.textContent = 'Scrie parola pentru a intra cu această poreclă.';
        passInput.focus();
        return;
      }
      setBusy(true);
      message.textContent = 'Se verifică parola...';
      message.classList.add('info');
      try {
        await loginAccount(clean, passInput.value);
        if (!host.isActive()) return;
        next();
      } catch (err) {
        if (!host.isActive()) return;
        setBusy(false);
        message.classList.remove('info');
        message.textContent = err instanceof Error ? err.message : 'Autentificare eșuată.';
        passInput.focus();
        passInput.select();
      }
      return;
    }

    // Check online whether someone reserved/banned this nickname.
    if (onlineEnabled) {
      setBusy(true);
      const check = await checkNickname(clean);
      if (!host.isActive()) return;
      setBusy(false);
      if (check?.available) {
        if (check.banned) {
          message.classList.remove('info');
          message.textContent = 'Această poreclă este blocată de un administrator.';
          input.focus();
          return;
        }
        if (check.locked) {
          needPasswordFor = clean.toLowerCase();
          show(lockPrompt, true);
          message.classList.remove('info');
          message.textContent = 'Introdu parola sau alege altă poreclă.';
          passInput.focus();
          return;
        }
      }
    }

    save('name', clean);
    next();
  };

  input.addEventListener('input', () => {
    if (needPasswordFor && input.value.trim().toLowerCase() !== needPasswordFor) {
      needPasswordFor = '';
      passInput.value = '';
      show(lockPrompt, false);
    }
    refresh();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void submit();
  });
  passInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void submit();
  });
  refresh();
  // A phone would pop its keyboard over the screen before the player has even looked at it.
  if (!isTouch) {
    input.focus();
    input.select();
  }
}
