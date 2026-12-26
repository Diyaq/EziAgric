"use client";

import React, { useState } from "react";
import type { TradeDetail } from "@/types/trade";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { ConfirmationDialog } from "@/components/ConfirmationDialog";

type PendingAction = "confirmDelivery" | "releaseFunds" | "raiseDispute" | null;

interface ActionBarProps {
  trade: TradeDetail;
  onConfirmDelivery: () => void;
  confirmingDelivery: boolean;
  onRaiseDispute?: () => void;
  onVerifyPoD?: () => void;
  onReleaseFunds?: () => void;
  releasingFunds?: boolean;
}

function Spinner() {
  return (
    <svg
      className="w-4 h-4 animate-spin"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M8 2a6 6 0 016 6" />
    </svg>
  );
}

export function ActionBar({
  trade,
  onConfirmDelivery,
  confirmingDelivery,
  onRaiseDispute,
  onVerifyPoD,
  onReleaseFunds,
  releasingFunds = false,
}: ActionBarProps) {
  const { t } = useTranslation();
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const isPending = confirmingDelivery || releasingFunds;
  const showPoDVerification = trade.status === "IN TRANSIT";
  const showRaiseDispute =
    trade.status === "IN TRANSIT" || trade.status === "PENDING";
  const showReleaseFunds = trade.status === "SETTLED";

  const dialogContent: Record<
    Exclude<PendingAction, null>,
    { title: string; description: string; warning?: string }
  > = {
    confirmDelivery: {
      title: "Confirm Delivery",
      description: "This will mark the trade as delivered and cannot be undone.",
      warning: "This action cannot be undone.",
    },
    releaseFunds: {
      title: "Release Funds",
      description:
        "This will release escrowed funds to the seller and cannot be undone.",
      warning: "This action cannot be undone.",
    },
    raiseDispute: {
      title: "Raise Dispute",
      description: "This will open a dispute and notify the mediator.",
      warning: "This action cannot be undone.",
    },
  };

  const handleConfirm = () => {
    if (!pendingAction) return;
    if (pendingAction === "confirmDelivery") onConfirmDelivery();
    if (pendingAction === "releaseFunds") onReleaseFunds?.();
    if (pendingAction === "raiseDispute") onRaiseDispute?.();
    setPendingAction(null);
  };

  const handleCancel = () => setPendingAction(null);

  return (
    <>
    <div className="fixed bottom-0 left-0 w-full bg-card/90 backdrop-blur-md border-t border-border-default p-4 flex justify-end gap-4 z-50">
      {showRaiseDispute && (
        <button
          type="button"
          onClick={() => setPendingAction("raiseDispute")}
          disabled={!onRaiseDispute}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg border border-status-danger/40 text-status-danger text-sm font-semibold hover:bg-status-danger/10 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <svg
            className="w-4 h-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M8 2v6M8 11v1" strokeLinecap="round" />
            <path d="M2 14L8 2l6 12H2z" />
          </svg>
          {t("tradeActions.raiseDispute")}
        </button>
      )}

      {showPoDVerification && (
        <button
          type="button"
          onClick={onVerifyPoD}
          disabled={!onVerifyPoD}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg border border-border-default text-text-secondary text-sm font-semibold hover:border-border-hover hover:text-text-primary transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <svg
            className="w-4 h-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M3 2h10a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V3a1 1 0 011-1z" />
            <path d="M5 8l2.5 2.5L11 5.5" />
          </svg>
          {t("tradeActions.podVerification")}
        </button>
      )}

      {showPoDVerification && (
        <button
          type="button"
          onClick={() => setPendingAction("confirmDelivery")}
          disabled={confirmingDelivery}
          className="flex items-center gap-2 px-6 py-2.5 rounded-lg bg-gradient-gold-cta text-text-inverse text-sm font-bold hover:shadow-glow-gold transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {confirmingDelivery ? (
            <>
              <Spinner />
              {t("tradeActions.confirming")}
            </>
          ) : (
            <>
              <svg
                className="w-4 h-4"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="8" cy="8" r="7" />
                <path d="M5 8l2.5 2.5L11 5.5" />
              </svg>
              {t("tradeActions.confirmDelivery")}
            </>
          )}
        </button>
      )}

      {showReleaseFunds && (
        <button
          type="button"
          onClick={() => setPendingAction("releaseFunds")}
          disabled={releasingFunds || !onReleaseFunds}
          className="flex items-center gap-2 px-6 py-2.5 rounded-lg bg-emerald text-text-inverse text-sm font-bold hover:shadow-glow-emerald transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {releasingFunds ? (
            <>
              <Spinner />
              {t("tradeActions.releasing")}
            </>
          ) : (
            <>
              <svg
                className="w-4 h-4"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M8 1v8M5 6l3 3 3-3" />
                <path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2" />
              </svg>
              {t("tradeActions.releaseFunds")}
            </>
          )}
        </button>
      )}
    </div>
    {pendingAction && (
      <ConfirmationDialog
        open={pendingAction !== null}
        title={dialogContent[pendingAction].title}
        description={dialogContent[pendingAction].description}
        warning={dialogContent[pendingAction].warning}
        confirmLabel="Confirm"
        cancelLabel="Cancel"
        isPending={isPending}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
      />
    )}
    </>
  );
}
