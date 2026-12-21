import { el, type Child } from './el';

// A modal box over everything else, closed by its own buttons (or Esc when it has a cancel action).

export interface Dialog {
  close(): void;
}

export function openDialog(content: Child[], onEscape?: () => void): Dialog {
  const modal = el('div', { class: 'modal', attrs: { role: 'dialog', 'aria-modal': 'true' } }, content);
  const backdrop = el('div', { class: 'modal-backdrop' }, [modal]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && onEscape) onEscape();
  };
  if (onEscape) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) onEscape();
    });
  }
  window.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  return {
    close: () => {
      window.removeEventListener('keydown', onKey);
      backdrop.remove();
    },
  };
}
