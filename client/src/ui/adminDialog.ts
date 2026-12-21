import type { AdminUserRow } from '@masinute/shared';
import { adminDeleteUser, adminResetPassword, adminSetBan, adminSetRole, currentAuth, fetchAdminUsers } from '../net/auth';
import { formatRecordDate } from '../net/leaderboard';
import { el } from './el';
import { button } from './html';

/** Opens a small native top-layer sub-dialog so it always stacks above the admin <dialog>. */
function openSubDialog(content: (Node | string)[]): HTMLDialogElement {
  const sub = el('dialog', { class: 'modal sub-dialog' }, content);
  sub.addEventListener('click', (e) => {
    if (e.target === sub) sub.close();
  });
  sub.addEventListener('close', () => sub.remove());
  document.body.append(sub);
  sub.showModal();
  return sub;
}

/** Admin-only users table modal: search, ban/unban, role toggle, password reset, delete account (Phaser-free). */
export function openAdminDialog(): void {
  const titleId = 'admin-users-title';
  const dialog = el('dialog', { class: 'powerup-guide admin-dialog', attrs: { 'aria-labelledby': titleId } });
  const statusEl = el('p', { class: 'message info admin-status' });
  const summaryEl = el('div', { class: 'admin-summary' });
  const searchInput = el('input', {
    class: 'field admin-search',
    attrs: { placeholder: '🔍 Caută poreclă...', autocomplete: 'off', 'aria-label': 'Caută poreclă' },
  });
  const tableWrap = el('div', { class: 'admin-table-wrap' });
  const refreshBtn = button('↻ Actualizează', () => void loadUsers(), 'ghost', 'small');
  const closeBtn = button('✕ Închide', () => dialog.close(), 'secondary', 'small');

  let users: AdminUserRow[] = [];
  const myId = currentAuth()?.user.id ?? -1;

  const setStatus = (text: string, isError = false) => {
    statusEl.textContent = text;
    statusEl.classList.toggle('info', !isError);
  };

  const render = () => {
    const q = searchInput.value.trim().toLowerCase();
    const filtered = q ? users.filter((u) => u.name.toLowerCase().includes(q)) : users;
    const admins = users.filter((u) => u.role === 'admin').length;
    const banned = users.filter((u) => u.banned).length;

    summaryEl.replaceChildren(
      el('span', { class: 'card-badge badge-cyan', text: `👥 Total: ${users.length}` }),
      el('span', { class: 'card-badge badge-gold', text: `👑 Admini: ${admins}` }),
      el('span', { class: 'card-badge badge-red', text: `🚫 Blocați: ${banned}` }),
    );

    if (filtered.length === 0) {
      tableWrap.replaceChildren(el('p', { class: 'message info', text: users.length === 0 ? 'Nu există încă niciun cont înregistrat.' : 'Niciun utilizator nu corespunde căutării.' }));
      return;
    }

    const head = el('tr', {}, ['ID', 'Poreclă', 'Rol', 'Meciuri / Best', 'Ultima logare', 'Acțiuni'].map((t) => el('th', { text: t })));
    const rows = filtered.map((u) => {
      const isMe = u.id === myId;
      const roleBadge = el('span', {
        class: `card-badge ${u.role === 'admin' ? 'badge-gold' : 'badge-cyan'}`,
        text: u.role === 'admin' ? '👑 Admin' : 'User',
      });
      const banBadge = u.banned ? el('span', { class: 'card-badge badge-red', text: '🚫 Blocat' }) : null;
      const statsText = u.matches > 0 ? `${u.matches}m · ${u.bestPoints ?? 0} pct` : '0 meciuri';

      const banBtn = button(
        u.banned ? '✅ Deblochează' : '🚫 Blochează',
        () => void runAction(() => adminSetBan(u.id, !u.banned), u.banned ? `✓ ${u.name} a fost deblocat.` : `✓ ${u.name} a fost blocat.`),
        u.banned ? 'play' : 'danger',
        'small',
      );
      banBtn.disabled = isMe;

      const roleBtn = button(
        u.role === 'admin' ? '👤 Fă user' : '👑 Fă admin',
        () => void runAction(() => adminSetRole(u.id, u.role === 'admin' ? 'user' : 'admin'), `✓ Rol actualizat pentru ${u.name}.`),
        'ghost',
        'small',
      );
      roleBtn.disabled = isMe;

      const passBtn = button('🔑 Parolă', () => promptResetPassword(u), 'ghost', 'small');

      const delBtn = button('🗑️', () => promptDelete(u), 'danger', 'small');
      delBtn.title = `Șterge contul ${u.name} (eliberează porecla)`;
      delBtn.setAttribute('aria-label', `Șterge ${u.name}`);
      delBtn.disabled = isMe;

      return el('tr', { class: `${u.banned ? 'is-banned' : ''}${isMe ? ' me' : ''}`.trim() }, [
        el('td', { class: 'place', text: `#${u.id}` }),
        el('td', { class: 'name' }, [u.name, isMe ? el('span', { class: 'me-tag inline', text: 'tu' }) : null, banBadge ? ' ' : null, banBadge]),
        el('td', {}, [roleBadge]),
        el('td', { text: statsText }),
        el('td', { class: 'date', text: formatRecordDate(u.lastLoginAt) || formatRecordDate(u.createdAt) }),
        el('td', { class: 'admin-actions' }, [banBtn, roleBtn, passBtn, delBtn]),
      ]);
    });

    tableWrap.replaceChildren(
      el('div', { class: 'table-scroll' }, [
        el('table', { class: 'leaderboard-table admin-table' }, [el('thead', {}, [head]), el('tbody', {}, rows)]),
      ]),
    );
  };

  const runAction = async (fn: () => Promise<void>, successText: string) => {
    setStatus('Se aplică...');
    try {
      await fn();
      setStatus(successText);
      await loadUsers(true);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Operațiunea a eșuat.', true);
    }
  };

  const promptResetPassword = (u: AdminUserRow) => {
    const input = el('input', {
      class: 'field',
      attrs: { type: 'password', placeholder: 'Parolă nouă (min. 4 caractere)', autocomplete: 'new-password' },
    });
    input.maxLength = 72;
    const errEl = el('p', { class: 'message' });
    const confirm = openSubDialog([
      el('h2', { text: `Resetează parola pentru ${u.name}` }),
      input,
      errEl,
      el('div', { class: 'btn-row' }, [
        button(
          'Salvează parola',
          () => {
            if (input.value.length < 4) {
              errEl.textContent = 'Minim 4 caractere.';
              input.focus();
              return;
            }
            const pw = input.value;
            confirm.close();
            void runAction(() => adminResetPassword(u.id, pw), `✓ Parola lui ${u.name} a fost resetată.`);
          },
          'primary',
          'small',
        ),
        button('Anulează', () => confirm.close(), 'secondary', 'small'),
      ]),
    ]);
    input.focus();
  };

  const promptDelete = (u: AdminUserRow) => {
    const confirm = openSubDialog([
      el('h2', { text: `Ștergi contul „${u.name}”?\nPorecla va deveni liberă.` }),
      el('div', { class: 'btn-row' }, [
        button(
          'Da, șterge contul',
          () => {
            confirm.close();
            void runAction(() => adminDeleteUser(u.id), `✓ Contul ${u.name} a fost șters.`);
          },
          'danger',
          'small',
        ),
        button('Anulează', () => confirm.close(), 'primary', 'small'),
      ]),
    ]);
  };

  const loadUsers = async (keepStatus = false) => {
    refreshBtn.disabled = true;
    if (!keepStatus) setStatus('Se încarcă utilizatorii...');
    try {
      users = await fetchAdminUsers();
      if (!keepStatus) setStatus('');
      render();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Nu s-a putut încărca lista.', true);
    } finally {
      refreshBtn.disabled = false;
    }
  };

  searchInput.addEventListener('input', render);

  dialog.append(
    el('header', {}, [
      el('h2', { text: '🛡️ Administrare Utilizatori', attrs: { id: titleId } }),
      el('div', { class: 'btn-row' }, [refreshBtn, closeBtn]),
    ]),
    el('div', { class: 'powerup-guide-body admin-body' }, [
      el('div', { class: 'admin-toolbar' }, [summaryEl, searchInput]),
      statusEl,
      tableWrap,
    ]),
  );

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  void loadUsers();
}
