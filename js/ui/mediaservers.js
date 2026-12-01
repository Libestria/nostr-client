// Réglages › Serveurs de médias : liste ordonnée de serveurs Blossom (le premier est utilisé d'abord, les suivants servent de repli).
import { t } from '../i18n.js';
import { state } from '../state.js';
import { updateSettings, mediaServers } from '../storage/settings.js';
import { normalizeServerUrl, serverListTemplate, parseServerList, MAX_SERVERS } from '../nostr/blossom.js';
import { getSigner } from '../auth.js';
import { publishEvent } from '../publish.js';
import { loadReplaceable } from '../replaceable.js';
import { el, publishKind } from './common.js';

export function mediaServersSection() {
  const status = el('p', { class: 'status', role: 'status' });
  const ul = el('ul', { class: 'relays' });
  const say = (kind, text) => { status.className = kind ? `status status-${kind}` : 'status'; status.textContent = text; };
  const save = (list) => { state.set('settings', updateSettings({ mediaServers: list, mediaServersSet: true })); draw(); say('ok', t('settings.saved')); };
  const host = (u) => u.replace(/^https:\/\//, '');

  function draw() {
    const list = mediaServers(state.get('settings'));
    ul.replaceChildren(...list.map((url, i) => {
      const meta = t(i === 0 ? 'media.srv.default' : 'media.srv.fallback', { n: i });
      const body = el('div', { class: 'relay-body' }, el('span', { class: 'ident' }, host(url)), el('span', { class: 'relay-meta' }, meta));
      const li = el('li', { class: 'relay' }, body);
      if (i > 0) {
        const top = el('button', { type: 'button', class: 'btn-row', 'aria-label': t('media.srv.makeDefault.of', { server: host(url) }) }, t('media.srv.makeDefault'));
        top.addEventListener('click', () => save([url, ...list.filter((x) => x !== url)]));
        li.append(top);
      }
      const del = el('button', { type: 'button', class: 'btn-row', 'aria-label': t('lists.remove.of', { relay: host(url) }) }, t('lists.remove'));
      del.addEventListener('click', () => {
        if (list.length === 1) { say('error', t('media.err.last')); return; }
        save(list.filter((x) => x !== url));
      });
      li.append(del);
      return li;
    }));
  }

  const input = el('input', { type: 'text', id: 'add-media-server', name: 'add-media-server', placeholder: 'https://blossom.exemple.com', inputmode: 'url', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' });
  const form = el('form', { class: 'add-relay' }, el('label', { for: input.id }, t('media.srv.add.label')), input, el('button', { type: 'submit', class: 'btn btn-primary' }, t('lists.add')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    const url = normalizeServerUrl(v);
    const list = mediaServers(state.get('settings'));
    if (!url) { say('error', t('media.err.url')); return; }
    if (list.includes(url)) { say('error', t('media.err.dup')); return; }
    if (list.length >= MAX_SERVERS) { say('error', t('media.err.max', { n: MAX_SERVERS })); return; }
    input.value = '';
    save([...list, url]);
  });
  draw();

  // Copie sur les autres serveurs (BUD-04)
  const mirror = el('input', { type: 'checkbox', id: 'mirrorMedia', name: 'mirrorMedia', checked: state.get('settings')?.mirrorMedia === true, 'aria-describedby': 'mirrorMedia-hint' });
  mirror.addEventListener('change', () => { state.set('settings', updateSettings({ mirrorMedia: mirror.checked })); say('ok', t('settings.saved')); });
  const mirrorField = el('div', { class: 'field check' }, mirror, el('label', { for: 'mirrorMedia' }, t('media.srv.mirror')), el('p', { class: 'hint', id: 'mirrorMedia-hint' }, t('media.srv.mirror.hint')));

  // Liste publiée sur Nostr (BUD-03, kind 10063) : publication et récupération, toujours sur action explicite et après confirmation
  const session = state.get('session');
  const confirmBox = el('div', { class: 'media-confirm', role: 'group', hidden: '' });
  const askConfirm = (text, onYes) => {
    const yes = el('button', { type: 'button', class: 'btn btn-primary' }, t('media.srv.confirm'));
    const no = el('button', { type: 'button', class: 'btn' }, t('media.srv.cancel'));
    const close = () => { confirmBox.hidden = true; confirmBox.replaceChildren(); };
    yes.addEventListener('click', () => { close(); onYes(); });
    no.addEventListener('click', close);
    confirmBox.replaceChildren(el('p', {}, text), el('div', { class: 'row' }, yes, no));
    confirmBox.hidden = false;
  };
  const PUB_ERRORS = { NO_SIGNER: 'lists.err.signer', SIGN_FAILED: 'lists.err.sign' };
  const publishBtn = el('button', { type: 'button', class: 'btn' }, t('media.srv.publish'));
  publishBtn.addEventListener('click', () => askConfirm(t('media.srv.publish.confirm'), async () => {
    say('', t('lists.publishing')); publishBtn.disabled = true;
    try {
      const res = await publishEvent(serverListTemplate(mediaServers(state.get('settings'))), { alsoBoot: true });
      if (res.queued) say('', t('compose.queued'));
      else say(publishKind(res), t(res.ok ? 'lists.published' : 'lists.publish.failed', { ok: res.ok, total: res.total }));
    } catch (e) { say('error', t(PUB_ERRORS[e.message] ?? 'lists.err.generic')); } finally { publishBtn.disabled = false; }
  }));
  const fetchBtn = el('button', { type: 'button', class: 'btn' }, t('media.srv.fetch'));
  fetchBtn.addEventListener('click', () => {
    say('', t('media.srv.fetching')); fetchBtn.disabled = true;
    let latest = null;
    loadReplaceable(10063, session.pubkey, (ev) => { latest = ev; }, () => {
      fetchBtn.disabled = false;
      const list = parseServerList(latest);
      if (!list.length) { say('warn', t('media.srv.fetch.none')); return; }
      say('', '');
      askConfirm(t('media.srv.fetch.confirm', { servers: list.map(host).join(', ') }), () => save(list));
    });
  });
  const sync = session ? el('div', { class: 'media-sync' }, el('h3', { class: 'list-title' }, t('media.srv.sync')), el('p', { class: 'hint' }, t(getSigner() ? 'media.srv.sync.hint' : 'media.srv.sync.hint.ro')),
    el('div', { class: 'row' }, ...(getSigner() ? [publishBtn] : []), fetchBtn), confirmBox) : null;
  return el('section', { class: 'relay-list' }, el('p', { class: 'hint' }, t('media.srv.hint')), ul, form, mirrorField, sync, status);
}
