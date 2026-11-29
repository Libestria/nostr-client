import { t } from '../i18n.js';
import { el } from './common.js';
import { openSheet } from './listwindow.js';

// Fenêtre de confirmation avant d'ouvrir le flux d'un hashtag (#/feed/tag/<tag>)
export function confirmTagFeed(tag, opener) {
  const name = String(tag).toLowerCase();
  const go = el('button', { type: 'button', class: 'btn btn-primary' }, t('feed.tag.go'));
  const cancel = el('button', { type: 'button', class: 'btn' }, t('feed.tag.cancel'));
  const body = el('div', { class: 'confirm-body' },
    el('p', {}, t('feed.tag.text')),
    el('p', {}, t('feed.tag.ip')),
    el('div', { class: 'confirm-actions' }, cancel, go));
  const dlg = openSheet({ title: t('feed.tag.confirm', { tag: name }), body, opener, cls: 'confirm-window' });
  cancel.addEventListener('click', () => dlg.close());
  go.addEventListener('click', () => {
    dlg.close();
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    location.hash = `#/feed/tag/${encodeURIComponent(name)}`;
  });
  return dlg;
}
