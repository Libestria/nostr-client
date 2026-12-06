// js/nostr/verify-worker.js
import * as lib from "./vendor/nostr-tools-2.26.0.bundle.js";
self.onmessage = ({ data: { id, event } }) => {
  let ok = false;
  try {
    ok = typeof lib.verifyEvent === "function" && lib.verifyEvent(event) === true;
  } catch {
    ok = false;
  }
  self.postMessage({ id, ok });
};
