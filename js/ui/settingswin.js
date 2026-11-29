// Réglages du compte : un seul cadre « verre ». Le menu liste les rubriques ; chacune (et ses sous-menus) remplace le contenu du cadre,
// avec « retour » à gauche et « ✕ » à droite (même mécanique que le menu d'une note : pushPage).
import { t } from '../i18n.js';
import { el } from './common.js';
import { icon } from './icons.js';
import { openSheet } from './listwindow.js';
import { subMenuRow, pushPage } from './sheetnav.js';
import { SECTIONS, available, buildSection } from './settings.js';

const wrap = (node) => el('div', { class: 'settings-body' }, ...(Array.isArray(node) ? node : [node]));
const menu = (rows) => el('ul', { class: 'drawer-list nm-list' }, ...rows.map((b) => el('li', {}, b)));

// path : ['wallet'] ouvre directement la rubrique, ['relays', 'search'] une sous-rubrique (le retour mène au menu de la rubrique) ; opener : bouton à refocaliser à la fermeture
export function openSettings(path = [], opener = null) {
  const stops = [];
  let dlg = null;
  const openRubric = (sec, from, subId = null) => {
    const built = buildSection(sec.id);
    if (built.stop) stops.push(built.stop);
    const title = t(`settings.sec.${sec.id}`);
    const instant = !from;   // ouverture directe par adresse ou bouton : pas d'animation intermédiaire
    if (!built.subs) { pushPage(dlg, { title, body: wrap(built.node), opener: from, instant }); return; }
    const openSub = (sub, b, direct = false) => {
      const r = sub.build();
      if (r.stop) stops.push(r.stop);
      pushPage(dlg, { title: sub.label, body: wrap(r.node), opener: b, instant: direct, noBack: direct });
    };
    const rows = built.subs.map((sub) => subMenuRow(null, sub.label, (b) => openSub(sub, b)));
    pushPage(dlg, { title, body: [wrap(built.node), menu(rows)], opener: from, instant });
    const direct = subId && built.subs.find((x) => x.id === subId);
    if (direct) openSub(direct, null, true);
  };
  const rows = SECTIONS.filter(available).map((sec) => subMenuRow(sec.icon, t(`settings.sec.${sec.id}`), (b) => openRubric(sec, b)));
  dlg = openSheet({ title: t('nav.settings'), body: menu(rows), opener, cls: 'settings-win', onClose: () => stops.forEach((f) => f()) });
  const first = SECTIONS.find((x) => x.id === path[0] && available(x));
  if (first) openRubric(first, null, path[1] ?? null);
  return dlg;
}
