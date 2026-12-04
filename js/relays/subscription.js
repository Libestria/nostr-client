// Un abonnement (REQ) partagé entre plusieurs relais. Les doublons sont filtrés par abonnement.
// Fin de requête (oneose) : tous les relais ont répondu (EOSE), ou — sans attendre le plus lent —
// la moitié au moins a répondu et plus rien n'arrive depuis QUIET_MS, ou GRACE_MS se sont écoulées depuis le premier EOSE.
// Les relais en retard continuent d'être livrés jusqu'à leur EOSE (ou la fin de l'échéance générale).
const QUIET_MS = 300;
const GRACE_MS = 3000;

export class Subscription {
  constructor({ id, filters, closeOnEose = false, onevent, oneose, onClose, eoseTimeout = 8000, maxEvents = 1000, scope = 'general', relayFilters = null }) {
    Object.assign(this, { id, filters, closeOnEose, onevent, oneose, onClose, maxEvents, scope, relayFilters });
    this.count = 0;
    this.pending = 0;          // événements en cours de vérification
    this.eoseWaiting = false;
    this.seen = new Set();
    this.relays = new Set();
    this.eosed = new Set();
    this.closed = false;
    this.eoseFired = false;
    this.timedOut = false;
    this.startedAt = Date.now();
    this.graceTimer = null;
    this.quietTimer = null;
    this.timer = setTimeout(() => { this.timedOut = true; this._fireEose(); this._finish(); }, eoseTimeout);
    this.timer?.unref?.();
  }
  attach(url) { this.relays.add(url); }
  detach(url) { this.relays.delete(url); this.eosed.delete(url); this._check(); }
  markEose(url) { if (this.relays.has(url)) { this.eosed.add(url); this._check(); } }
  _check() {
    if (this.relays.size === 0 || this.closed) return;
    if (this.eosed.size >= this.relays.size) { this._fireEose(); this._finish(); return; }
    if (this.eoseFired) return;
    if (!this.graceTimer && this.eosed.size >= 1) { this.graceTimer = setTimeout(() => this._fireEose(), GRACE_MS); this.graceTimer?.unref?.(); }
    if (this.eosed.size >= Math.ceil(this.relays.size / 2)) this._quiet();
  }
  _quiet() {
    clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => this._fireEose(), QUIET_MS);
    this.quietTimer?.unref?.();
  }
  touch() { if (this.quietTimer && !this.eoseFired) this._quiet(); }   // un événement vient d'être livré : le calme repart
  _fireEose() {
    if (this.eoseFired || this.closed) return;
    if (this.pending > 0) { this.eoseWaiting = true; return; } // ne jamais fermer avant d'avoir livré les événements en vérification
    this.eoseFired = true;
    clearTimeout(this.graceTimer); clearTimeout(this.quietTimer);
    this.oneose?.();
    this._finish();
  }
  // fermeture (closeOnEose) : quand tous les relais ont répondu, ou à l'échéance générale ; sinon les relais en retard restent écoutés
  _finish() {
    if (this.closeOnEose && this.eoseFired && !this.closed && (this.timedOut || (this.relays.size > 0 && this.eosed.size >= this.relays.size))) this.close();
  }
  settle() {
    if (this.eoseWaiting && this.pending === 0) { this.eoseWaiting = false; this._fireEose(); this._finish(); }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer); clearTimeout(this.graceTimer); clearTimeout(this.quietTimer);
    this.onClose?.(this);
  }
}
