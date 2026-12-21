import { MAX_NAME_LENGTH } from '@masinute/shared';
import { changePassword, currentAuth, loginAccount, logoutAccount, registerAccount } from '../net/auth';
import { openDialog } from './dialog';
import { el } from './el';
import { button, setButtonStyle, show } from './html';

export interface AccountDialogOptions {
  currentName: string;
  onChanged: () => void;
  onEditGuestName: () => void;
  onOpenAdmin?: () => void;
}

/** Modal to lock/register a nickname with password, log in, change password, or log out (Phaser-free). */
export function openAccountDialog(opts: AccountDialogOptions): void {
  const auth = currentAuth();
  if (auth) {
    openLoggedInView(auth.user.name, auth.user.role === 'admin', opts);
  } else {
    openGuestView(opts);
  }
}

function openGuestView(opts: AccountDialogOptions): void {
  let mode: 'register' | 'login' = 'register';
  const tabRegister = button('🔒 Blochează porecla', () => setMode('register'), 'primary', 'small');
  const tabLogin = button('🔑 Am deja cont', () => setMode('login'), 'secondary', 'small');

  const desc = el('p', { class: 'account-desc' });
  const nameInput = el('input', {
    class: 'field',
    attrs: { placeholder: 'Porecla', autocomplete: 'username', 'aria-label': 'Porecla' },
  });
  nameInput.maxLength = MAX_NAME_LENGTH;
  nameInput.value = opts.currentName;

  const passInput = el('input', {
    class: 'field',
    attrs: { type: 'password', placeholder: 'Parolă (min. 4 caractere)', autocomplete: 'new-password', 'aria-label': 'Parolă' },
  });
  passInput.maxLength = 72;

  const confirmInput = el('input', {
    class: 'field',
    attrs: { type: 'password', placeholder: 'Confirmă parola', autocomplete: 'new-password', 'aria-label': 'Confirmă parola' },
  });
  confirmInput.maxLength = 72;

  const msg = el('p', { class: 'message' });
  const submitBtn = button('Blochează porecla', () => void submit(), 'primary', 'medium');
  submitBtn.classList.add('full-width');

  const setMode = (next: 'register' | 'login') => {
    mode = next;
    setButtonStyle(tabRegister, mode === 'register' ? 'primary' : 'secondary');
    setButtonStyle(tabLogin, mode === 'login' ? 'primary' : 'secondary');
    show(confirmInput, mode === 'register');
    passInput.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    desc.textContent =
      mode === 'register'
        ? 'Blochează-ți porecla cu o parolă ca nimeni altcineva să nu poată juca online cu numele tău.'
        : 'Intră în contul tău protejat cu parolă.';
    submitBtn.textContent = mode === 'register' ? '🔒 Blochează porecla' : '🔑 Autentifică-te';
    msg.textContent = '';
  };

  let busy = false;
  const submit = async () => {
    if (busy) return;
    const name = nameInput.value.trim();
    const pass = passInput.value;
    if (!name) {
      msg.textContent = 'Scrie porecla.';
      nameInput.focus();
      return;
    }
    if (pass.length < 4) {
      msg.textContent = 'Parola trebuie să aibă cel puțin 4 caractere.';
      passInput.focus();
      return;
    }
    if (mode === 'register' && pass !== confirmInput.value) {
      msg.textContent = 'Parolele nu coincid.';
      confirmInput.focus();
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    msg.textContent = mode === 'register' ? 'Se înregistrează contul...' : 'Se autentifică...';
    msg.classList.add('info');
    try {
      if (mode === 'register') await registerAccount(name, pass);
      else await loginAccount(name, pass);
      dialog.close();
      opts.onChanged();
    } catch (err) {
      busy = false;
      submitBtn.disabled = false;
      msg.classList.remove('info');
      msg.textContent = err instanceof Error ? err.message : 'Eroare la autentificare.';
    }
  };

  for (const field of [nameInput, passInput, confirmInput]) {
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void submit();
    });
  }

  const editGuestBtn = button(
    '✎ Schimbă doar porecla (fără parolă)',
    () => {
      dialog.close();
      opts.onEditGuestName();
    },
    'ghost',
    'small',
  );

  const dialog = openDialog(
    [
      el('h2', { text: 'Cont & Poreclă' }),
      el('div', { class: 'seg-group account-tabs' }, [tabRegister, tabLogin]),
      desc,
      el('div', { class: 'account-form' }, [nameInput, passInput, confirmInput, submitBtn]),
      msg,
      el('div', { class: 'btn-row' }, [editGuestBtn, button('Închide', () => dialog.close(), 'secondary', 'small')]),
    ],
    () => dialog.close(),
  );
  setMode('register');
}

function openLoggedInView(name: string, isAdmin: boolean, opts: AccountDialogOptions): void {
  const curPass = el('input', {
    class: 'field',
    attrs: { type: 'password', placeholder: 'Parola actuală', autocomplete: 'current-password', 'aria-label': 'Parola actuală' },
  });
  const newPass = el('input', {
    class: 'field',
    attrs: { type: 'password', placeholder: 'Parola nouă (min. 4 caractere)', autocomplete: 'new-password', 'aria-label': 'Parola nouă' },
  });
  curPass.maxLength = 72;
  newPass.maxLength = 72;
  const msg = el('p', { class: 'message' });
  const savePassBtn = button('Salvează parola nouă', () => void onChangePass(), 'accent', 'small');
  const passForm = el('div', { class: 'account-form' }, [curPass, newPass, savePassBtn]);
  show(passForm, false);

  const togglePassBtn = button(
    '🔑 Schimbă parola',
    () => {
      show(passForm, passForm.hidden);
      if (!passForm.hidden) curPass.focus();
    },
    'ghost',
    'small',
  );

  const onChangePass = async () => {
    if (!curPass.value || newPass.value.length < 4) {
      msg.classList.remove('info');
      msg.textContent = 'Completează parola actuală și o parolă nouă (min. 4 caractere).';
      return;
    }
    savePassBtn.disabled = true;
    msg.classList.add('info');
    msg.textContent = 'Se salvează...';
    try {
      await changePassword(curPass.value, newPass.value);
      curPass.value = '';
      newPass.value = '';
      show(passForm, false);
      msg.classList.add('info');
      msg.textContent = '✓ Parola a fost schimbată!';
    } catch (err) {
      msg.classList.remove('info');
      msg.textContent = err instanceof Error ? err.message : 'Nu s-a putut schimba parola.';
    } finally {
      savePassBtn.disabled = false;
    }
  };

  const adminBtn =
    isAdmin && opts.onOpenAdmin
      ? button(
          '🛡️ Panou Admin (Utilizatori)',
          () => {
            dialog.close();
            opts.onOpenAdmin?.();
          },
          'gold',
          'small',
        )
      : null;

  const logoutBtn = button(
    '🚪 Deconectare',
    () => {
      void logoutAccount().then(() => {
        dialog.close();
        opts.onChanged();
      });
    },
    'danger',
    'small',
  );

  const dialog = openDialog(
    [
      el('span', { class: 'card-badge ' + (isAdmin ? 'badge-gold' : 'badge-emerald'), text: isAdmin ? '👑 ADMINISTRATOR' : '🔒 PORECLĂ PROTEJATĂ' }),
      el('h2', { text: name }),
      el('p', { class: 'account-desc', text: 'Nimeni altcineva nu poate intra online cu porecla ta fără parola ta.' }),
      adminBtn,
      togglePassBtn,
      passForm,
      msg,
      el('div', { class: 'btn-row' }, [logoutBtn, button('Gata', () => dialog.close(), 'primary', 'small')]),
    ],
    () => dialog.close(),
  );
}
