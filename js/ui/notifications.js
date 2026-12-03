// Page Notifications : une rangée d'icônes (mentions, réactions, reposts, zaps, abonnés) avec pastilles de non-lus.
import { t } from '../i18n.js';
import { state } from '../state.js';
import { npubEncode } from '../nostr/nip19.js';
import { noteHref } from '../nostr/content.js';
import { getCached, onProfiles, requestProfile } from '../profiles.js';
import { seenAt, markNotificationsSeen } from '../notifications.js';
import { GROUPS, groupOf, groupNotifs } from '../nostr/notif.js';
import { fetchRef } from '../embed.js';
import { avatarNode, updateAuthors } from './note.js';
import { formatSats } from '../nostr/nip57.js';
import { el, pageTitle, stateBlock, shortNpub, timeAgo } from './common.js';
import { icon } from './icons.js';

const nameOf = (pk) => { const p = getCached(pk); return p?.displayName || p?.name || shortNpub(pk); };
const TAB_ICON = { mentions: 'reply', reactions: 'like', reposts: 'repost', zaps: 'zap', follows: 'users' };
const TYPE_ICON = { mention: 'reply', reply: 'reply', reaction: 'like', repost: 'repost', zap: 'zap', follow: 'users' };

const MAX_AVATARS = 5;
const EXCERPT = 140;
const targets = new Map();   // id de note -> événement déjà récupéré (null = introuvable)

function whoText(actors) {
  const [a, b] = actors.map(nameOf);
  if (actors.length === 1) return a;
  if (actors.length === 2) return t('notif.who.two', { a, b });
  if (actors.length === 3) return t('notif.who.three', { a, b });
  return t('notif.who.many', { a, b, n: actors.length - 2 });
}
const excerptOf = (ev) => {
  const txt = String(ev.content ?? '').replace(/https?:\/\/\S+/g, '').replace(/nostr:\S+/g, '').replace(/\s+/g, ' ').trim();
  return txt.length > EXCERPT ? `${txt.slice(0, EXCERPT)}…` : txt;
};
function titleOf(g) {
  const first = g.items[0];
  const emojis = [...new Set(g.items.map((n) => n.emoji).filter(Boolean))].slice(0, 4).join(' ');
  if (g.actors.length === 1 && g.items.length === 1) {
    return t(`notif.${g.type}`, { name: nameOf(first.actor), emoji: first.emoji ?? '', n: first.sats != null ? formatSats(first.sats) : '' });
  }
  return t(`notif.g.${g.type}`, { who: whoText(g.actors), emoji: emojis, n: formatSats(g.sats) });
}

export function renderNotifications(main, params = []) {
  const first = GROUPS.find((g) => state.get('notif').by?.[g] > 0) ?? GROUPS[0];
  const group = GROUPS.includes(params[0]) ? params[0] : first;
  const seenBefore = seenAt(group);   // pour surligner ce qui est nouveau dans cet onglet
  const tabs = el('nav', { class: 'tabs tabs-icons', 'aria-label': t('notif.tabs') });
  const list = el('ul', { class: 'notif-list' });

  const paintTabs = () => {
    const by = state.get('notif').by ?? {};
    tabs.replaceChildren(...GROUPS.map((g) => {
      const n = g === group ? 0 : by[g] ?? 0;
      const label = t(`notif.tab.${g}`);
      return el('a', { class: 'tab tab-icon', href: `#/notifications/${g}`, 'aria-current': g === group ? 'page' : false, 'aria-label': n ? `${label} (${n})` : label, title: label },
        el('span', { class: 'tab-ico' }, icon(TAB_ICON[g], 20), n ? el('span', { class: 'pill' }, n > 99 ? '99+' : String(n)) : null));
    }));
  };
  let alive = true;
  const card = (g) => {
    const n = g.items[0];
    const href = g.type === 'mention' || g.type === 'reply' ? noteHref(n.id) : g.target ? noteHref(g.target) : `#/profile/${npubEncode(n.actor)}`;
    const shown = g.actors.slice(0, MAX_AVATARS);
    const more = g.actors.length - shown.length;
    let quote = null;
    if (g.target && ['reaction', 'repost', 'zap'].includes(g.type)) {
      if (!targets.has(g.target)) fetchRef({ id: g.target }).then((ev) => { targets.set(g.target, ev ?? null); if (alive) paint(); });
      const ev = targets.get(g.target);
      const text = ev ? excerptOf(ev) : '';
      if (text) quote = el('blockquote', { class: 'notif-target' }, text);
    }
    const text = n.content && !quote ? (n.content.length > 160 ? `${n.content.slice(0, 160)}…` : n.content) : null;
    return el('li', { class: `card notif notif-${g.type}${g.created_at > seenBefore ? ' notif-new' : ''}` },
      el('a', { href, class: 'notif-main' },
        el('span', { class: 'notif-ico' }, icon(TYPE_ICON[g.type] ?? 'bell', 18)),
        el('span', { class: 'notif-body' },
          el('span', { class: 'notif-avs' }, ...shown.map(avatarNode), more > 0 ? el('span', { class: 'notif-more' }, `+${more}`) : null),
          el('strong', { class: 'notif-title' }, titleOf(g)),
          text ? el('span', { class: 'notif-text' }, text) : null,
          quote,
          el('time', { datetime: new Date(g.created_at * 1000).toISOString() }, timeAgo(g.created_at)))));
  };
  const paint = () => {
    const items = state.get('notif').items.filter((n) => groupOf(n.type) === group);
    items.forEach((n) => requestProfile(n.actor));
    paintTabs();
    if (!items.length) { list.replaceChildren(el('li', {}, stateBlock('empty', 'notif.emptyTab'))); return; }
    list.replaceChildren(...groupNotifs(items).map(card));
    updateAuthors(list);
  };
  main.replaceChildren(pageTitle('nav.notifications'), tabs, list);
  paint();
  markNotificationsSeen(group);
  const stops = [state.on('notif', () => { paint(); markNotificationsSeen(group); }), onProfiles(paint)];
  return () => { alive = false; stops.forEach((s) => s()); };
}
