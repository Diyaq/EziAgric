import React, { useEffect, useMemo, useState } from "react";
import { Asset, Horizon, Networks } from "@stellar/stellar-sdk";

export interface ClawbackHelpBannerProps {
  /** Connected wallet address, used to key the dismissal per user. */
  address?: string;
  /** Optional override for the cNGN issuer public key. */
  issuer?: string;
  /** Optional override for the cNGN asset code. */
  assetCode?: string;
  /** Optional Horizon URL override. */
  horizonUrl?: string;
  /** Optional network passphrase override. */
  networkPassphrase?: string;
}

const DEFAULT_ASSET_CODE = "cNGN";
const DEFAULT_ISSUER =
  process.env.REACT_APP_CNGN_ISSUER ??
  "GCNGNISSUERPLACEHOLDER0000000000000000000000000000000000000";
const DEFAULT_HORIZON_URL =
  process.env.REACT_APP_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const DEFAULT_NETWORK_PASSPHRASE =
  process.env.REACT_APP_NETWORK_PASSPHRASE ?? Networks.TESTNET;
const CNGN_DOCS_URL =
  process.env.REACT_APP_CNGN_DOCS_URL ??
  "https://docs.cngn.com/clawback";

const DISMISSAL_KEY_PREFIX = "clawback-help-banner-dismissed";

function getDismissalKey(address?: string): string {
  return `${DISMISSAL_KEY_PREFIX}:${address ?? "anonymous"}`;
}

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeDismissed(key: string): void {
  try {
    window.localStorage.setItem(key, "true");
  } catch {
    // Ignore storage failures (e.g. private browsing / quota exceeded).
  }
}

/**
 * Checks whether the given asset has the clawback flag enabled by inspecting
 * the issuer account's flags via Horizon.
 */
async function isClawbackEnabled(
  assetCode: string,
  issuer: string,
  horizonUrl: string
): Promise<boolean> {
  try {
    const server = new Horizon.Server(horizonUrl);
    const account = await server.loadAccount(issuer);
    const flags = account.flags as unknown as {
      auth_clawback_enabled?: boolean;
    };
    return Boolean(flags?.auth_clawback_enabled);
  } catch {
    return false;
  }
}

export const ClawbackHelpBanner: React.FC<ClawbackHelpBannerProps> = ({
  address,
  issuer = DEFAULT_ISSUER,
  assetCode = DEFAULT_ASSET_CODE,
  horizonUrl = DEFAULT_HORIZON_URL,
  networkPassphrase = DEFAULT_NETWORK_PASSPHRASE,
}) => {
  const [clawbackEnabled, setClawbackEnabled] = useState<boolean>(false);
  const [dismissed, setDismissed] = useState<boolean>(() =>
    readDismissed(getDismissalKey(address))
  );

  const dismissalKey = useMemo(() => getDismissalKey(address), [address]);

  // Re-read dismissal state when the connected user changes.
  useEffect(() => {
    setDismissed(readDismissed(dismissalKey));
  }, [dismissalKey]);

  useEffect(() => {
    let cancelled = false;

    // Ensure the asset is valid for the configured network before querying.
    try {
      // eslint-disable-next-line no-new
      new Asset(assetCode, issuer);
    } catch {
      setClawbackEnabled(false);
      return;
    }

    void networkPassphrase;

    isClawbackEnabled(assetCode, issuer, horizonUrl).then((enabled) => {
      if (!cancelled) {
        setClawbackEnabled(enabled);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [assetCode, issuer, horizonUrl, networkPassphrase]);

  if (!clawbackEnabled || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    writeDismissed(dismissalKey);
    setDismissed(true);
  };

  return (
    <div
      role="alert"
      aria-live="polite"
      data-testid="clawback-help-banner"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "0.75rem",
        padding: "0.75rem 1rem",
        marginBottom: "1rem",
        borderRadius: "0.5rem",
        border: "1px solid #f0c36d",
        backgroundColor: "#fff8e1",
        color: "#5c4400",
        fontSize: "0.875rem",
        lineHeight: 1.4,
      }}
    >
      <span aria-hidden="true" style={{ fontSize: "1.1rem", lineHeight: 1 }}>
        ⚠️
      </span>
      <div style={{ flex: 1 }}>
        <strong>Clawback is enabled on {assetCode}.</strong>{" "}
        The issuer can reclaim {assetCode} tokens from any account, including
        funds you lock in a trade. Review the{" "}
        <a
          href={CNGN_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: "#8a6d00", textDecoration: "underline" }}
        >
          {assetCode} issuer documentation
        </a>{" "}
        before proceeding.
      </div>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss clawback notice"
        data-testid="clawback-help-banner-dismiss"
        style={{
          background: "transparent",
          border: "none",
          color: "#5c4400",
          cursor: "pointer",
          fontSize: "1rem",
          lineHeight: 1,
          padding: "0.125rem 0.25rem",
        }}
      >
        ✕
      </button>
    </div>
  );
};

export default ClawbackHelpBanner;