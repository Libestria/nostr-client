// Reprise automatique de la liste de serveurs de médias publiée sur Nostr (kind 10063), uniquement tant que l'utilisateur
// n'a jamais modifié la liste sur cet appareil : on n'écrase jamais un réglage local.
import { state } from './state.js';
import { t } from './i18n.js';
import { loadReplaceable } from './replaceable.js';
import { parseServerList } from './nostr/blossom.js';
import { updateSettings } from './storage/settings.js';
import { toast } from './ui/toast.js';

export function initMediaSync() {
  let handle = null, doneFor = null;
  const check = (session) => {
    handle?.close(); handle = null;
    if (!session || doneFor === session.pubkey || state.get('settings')?.mediaServersSet) return;
    doneFor = session.pubkey;
    handle = loadReplaceable(10063, session.pubkey, () => {}, (ev) => {
      if (state.get('settings')?.mediaServersSet) return;   // modifiée entre-temps
      const list = parseServerList(ev);
      if (!list.length) return;
      state.set('settings', updateSettings({ mediaServers: list, mediaServersSet: true }));
      toast(t('media.srv.imported', { n: list.length }), { kind: 'ok' });
    });
  };
  state.on('session', check);
  check(state.get('session'));
}
