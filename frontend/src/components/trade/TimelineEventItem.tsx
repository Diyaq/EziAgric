"use client";

import React from "react";
import type { TransactionEvent, TransactionEventStatus } from "@/types/trade";
import type { MessageKey } from "@/lib/i18n";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { Icon, type IconName } from "@/components/ui/Icon";

interface TimelineEventItemProps {
  event: TransactionEvent;
  status: TransactionEventStatus;
  isLast: boolean;
}

const ACTOR_LABELS: Record<TransactionEvent["actor"], MessageKey> = {
  system: "tradeDetail.actorSystem",
  buyer: "tradeDetail.actorBuyer",
  seller: "tradeDetail.actorSeller",
  driver: "tradeDetail.actorDriver",
};

const ACTOR_COLORS: Record<TransactionEvent["actor"], string> = {
  system: "text-status-info",
  buyer: "text-emerald",
  seller: "text-gold",
  driver: "text-teal",
};

const EVENT_ICONS: Record<string, IconName> = {
  funded: "lock",
  evidence: "video",
  disputed: "gavel",
  settled: "check-circle",
};

const EVENT_ICON_LABELS: Record<string, string> = {
  funded: "Funded",
  evidence: "Evidence",
  disputed: "Disputed",
  settled: "Settled",
};

const DEFAULT_EVENT_ICON: IconName = "circle";

function getEventIcon(eventType: string): IconName {
  return EVENT_ICONS[eventType] ?? DEFAULT_EVENT_ICON;
}

function getEventIconLabel(eventType: string): string {
  return EVENT_ICON_LABELS[eventType] ?? "Timeline event";
}

function StatusIcon({
  status,
  eventType,
}: {
  status: TransactionEventStatus;
  eventType: string;
}) {
  const iconName = getEventIcon(eventType);
  const label = getEventIconLabel(eventType);

  if (status === "pending") {
    return (
      <span
        role="img"
        aria-label={label}
        className="w-2 h-2 rounded-full bg-current/30 block"
      />
    );
  }

  return (
    <Icon
      name={iconName}
      size={14}
      aria-label={label}
      className="w-3.5 h-3.5"
    />
  );
}

const NODE_STYLES: Record<TransactionEventStatus, string> = {
  completed: "bg-emerald text-text-inverse border-emerald",
  active:
    "bg-status-warning text-text-inverse border-status-warning ring-4 ring-status-warning/20",
  pending: "bg-elevated text-text-muted border-border-default",
};

export function TimelineEventItem({
  event,
  status,
  isLast,
}: TimelineEventItemProps) {
  const { t } = useTranslation();
  const isActive = status === "active";
  const isPending = status === "pending";

  return (
    <div className="relative flex gap-3 group">
      {/* Connector line */}
      {!isLast && (
        <div className="absolute left-[17px] top-9 bottom-0 w-px bg-border-default" />
      )}

      {/* Status node */}
      <div
        className={`relative z-10 w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 border transition-all duration-200 ${NODE_STYLES[status]}`}
      >
        <StatusIcon status={status} eventType={event.type} />
      </div>

      {/* Content */}
      <div className={`flex-1 pb-6 ${isLast ? "pb-0" : ""}`}>
        <div className="flex items-start justify-between gap-2 pt-1.5 mb-0.5">
          <p
            className={`text-sm font-semibold leading-tight ${
              isPending ? "text-text-muted" : "text-text-primary"
            }`}
          >
            {event.title}
          </p>
          <div className="flex items-center gap-2 flex-shrink-0">
            {isActive && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-status-warning/10 text-status-warning border border-status-warning/20 font-semibold tracking-wide uppercase">
                {t("tradeDetail.eventActive")}
              </span>
            )}
            {event.timestamp && (
              <span className="text-[11px] text-text-muted whitespace-nowrap">
                {event.timestamp}
              </span>
            )}
          </div>
        </div>

        <span
          className={`text-[11px] font-medium uppercase tracking-wide ${ACTOR_COLORS[event.actor]}`}
        >
          {t(ACTOR_LABELS[event.actor])}
        </span>

        {event.description && (
          <p className="text-xs text-text-secondary leading-relaxed mt-1">
            {event.description}
          </p>
        )}
      </div>
    </div>
  );
}
