/**
 * Decides when to show the first-time wallet guide (`WalletConnectModal`).
 *
 * The connect functions ask for the guide before they open Freighter. It only
 * appears while the modal is mounted and the visitor has never connected a
 * wallet in this browser; otherwise connecting goes straight to the extension.
 */
export const WALLET_CONNECTED_STORAGE_KEY = "amana:wallet-connected-before";

/** Shows the guide. Resolves to true when the visitor wants to connect now. */
type WalletGuideHost = () => Promise<boolean>;

let host: WalletGuideHost | null = null;

/** Called by the modal on mount. Returns a function that unregisters it. */
export function registerWalletGuideHost(next: WalletGuideHost): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

function hasConnectedBefore(): boolean {
  try {
    return localStorage.getItem(WALLET_CONNECTED_STORAGE_KEY) === "true";
  } catch {
    // Storage is blocked, so the answer could never be remembered. Skip the
    // guide instead of showing it on every attempt.
    return true;
  }
}

/** Stop showing the guide in this browser. */
export function markWalletConnected(): void {
  try {
    localStorage.setItem(WALLET_CONNECTED_STORAGE_KEY, "true");
  } catch {}
}

export function needsWalletGuide(): boolean {
  return host !== null && !hasConnectedBefore();
}

/** Shows the guide if it is mounted. Resolves to false when it is dismissed. */
export function requestWalletGuide(): Promise<boolean> {
  return host ? host() : Promise.resolve(true);
}
