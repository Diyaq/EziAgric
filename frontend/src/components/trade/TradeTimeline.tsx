"use client";

import React from "react";
import type { TimelineEvent } from "@/types/trade";
import { useTranslation } from "@/lib/i18n/useTranslation";

interface TradeTimelineProps {
  events: TimelineEvent[];
}

const EVENT_ICONS: Record<TimelineEvent["type"], React.ReactNode> = {
  escrow_funded: (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M5 8l2.5 2.5L11 5.5" />
      <circle cx="8" cy="8" r="7" />
    </svg>
  ),
  inspection_passed: (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M7 2H3a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1V9" />
      <path d="M9 1l4 4-6 6H3v-4l6-6z" />
    </svg>
  ),
  dispatched: (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="1" y="5" width="10" height="8" rx="1" />
      <path d="M11 7h2l2 3v3h-4V7z" />
      <circle cx="4" cy="13" r="1.5" />
      <circle cx="12" cy="13" r="1.5" />
    </svg>
  ),
  settlement: (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="8" cy="8" r="7" />
      <path d="M8 5v3l2 2" />
    </svg>
  ),
};

const EVENT_STATUS_STYLES: Record<string, string> = {
  completed: "bg-emerald text-text-inverse",
  current: "bg-status-warning text-text-inverse ring-4 ring-status-warning/20",
  pending: "bg-elevated text-text-muted border border-border-default",
};

export type TradeLifecycleState =
  | "created"
  | "funded"
  | "evidence"
  | "disputed"
  | "resolved"
  | "completed"
  | "cancelled";

type StepStatus = "completed" | "current" | "pending" | "disputed";

interface LifecycleStep {
  key: string;
  labelKey: string;
  status: StepStatus;
  branch?: boolean;
}

const LIFECYCLE_ORDER: TradeLifecycleState[] = [
  "created",
  "funded",
  "evidence",
  "resolved",
];

function mapStateToSteps(state: TradeLifecycleState): LifecycleStep[] {
  const isDisputed = state === "disputed";
  const isResolved = state === "resolved" || state === "completed";
  const isCancelled = state === "cancelled";

  const currentIndex = isDisputed
    ? 2
    : isResolved
      ? 3
      : LIFECYCLE_ORDER.indexOf(state);

  const steps: LifecycleStep[] = LIFECYCLE_ORDER.map((key, index) => {
    let status: StepStatus;
    if (isCancelled) {
      status = index === 0 ? "completed" : "pending";
    } else if (index < currentIndex) {
      status = "completed";
    } else if (index === currentIndex) {
      status = isDisputed && key === "evidence" ? "completed" : "current";
    } else {
      status = "pending";
    }
    return {
      key,
      labelKey: `tradeDetail.steps.${key}`,
      status,
    };
  });

  if (isDisputed) {
    const resolvedIndex = steps.findIndex((s) => s.key === "resolved");
    steps.splice(resolvedIndex, 0, {
      key: "disputed",
      labelKey: "tradeDetail.steps.disputed",
      status: "disputed",
      branch: true,
    });
  }

  return steps;
}

const STEP_NODE_STYLES: Record<StepStatus, string> = {
  completed: "bg-emerald text-text-inverse border-emerald",
  current: "bg-status-warning text-text-inverse border-status-warning ring-4 ring-status-warning/20",
  pending: "bg-elevated text-text-muted border-border-default",
  disputed: "bg-status-error text-text-inverse border-status-error ring-4 ring-status-error/20",
};

const STEP_LABEL_STYLES: Record<StepStatus, string> = {
  completed: "text-text-primary",
  current: "text-text-primary font-semibold",
  pending: "text-text-muted",
  disputed: "text-status-error font-semibold",
};

function StepCheckIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function StepDisputeIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M8 4v5M8 11.5v.5" />
      <circle cx="8" cy="8" r="7" />
    </svg>
  );
}

interface TradeStepIndicatorProps {
  state: TradeLifecycleState;
}

export function TradeStepIndicator({ state }: TradeStepIndicatorProps) {
  const { t } = useTranslation();
  const steps = mapStateToSteps(state);

  return (
    <div
      className="bg-card rounded-xl border border-border-default p-6 shadow-card"
      data-testid="trade-step-indicator"
    >
      <div className="flex items-center gap-2 mb-5">
        <svg className="w-4 h-4 text-gold" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M2 4l6-2 6 2v7l-6 2-6-2V4z" />
          <path d="M8 2v12M2 4l6 2 6-2" />
        </svg>
        <h2 className="text-sm font-semibold text-text-secondary tracking-wide uppercase">
          {t("tradeDetail.lifecycleTitle")}
        </h2>
      </div>

      {/* Vertical on mobile, horizontal on desktop */}
      <ol className="flex flex-col gap-4 md:flex-row md:items-start md:gap-0">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          return (
            <li
              key={step.key}
              className="relative flex items-start gap-3 md:flex-1 md:flex-col md:items-center md:gap-2 md:text-center"
              data-testid={`step-${step.key}`}
              data-status={step.status}
              aria-current={step.status === "current" ? "step" : undefined}
            >
              {/* Connector */}
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute left-4 top-8 w-px h-[calc(100%-1rem)] md:left-1/2 md:top-4 md:h-px md:w-full md:-translate-y-1/2 ${
                    step.status === "completed" ? "bg-emerald" : "bg-border-default"
                  }`}
                />
              )}

              <span
                className={`relative z-10 w-8 h-8 rounded-full border flex items-center justify-center flex-shrink-0 ${
                  STEP_NODE_STYLES[step.status]
                }`}
              >
                {step.status === "completed" ? (
                  <StepCheckIcon />
                ) : step.status === "disputed" ? (
                  <StepDisputeIcon />
                ) : (
                  <span className="text-xs font-semibold">{index + 1}</span>
                )}
              </span>

              <span className={`text-xs md:text-sm ${STEP_LABEL_STYLES[step.status]}`}>
                {t(step.labelKey)}
                {step.branch && (
                  <span className="ml-1 text-[10px] uppercase tracking-wide text-status-error">
                    ({t("tradeDetail.branch")})
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function TradeTimeline({ events }: TradeTimelineProps) {
  const { t } = useTranslation();
  return (
    <div className="bg-card rounded-xl border border-border-default p-6 shadow-card">
      <div className="flex items-center gap-2 mb-5">
        <svg className="w-4 h-4 text-gold" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M2 4l6-2 6 2v7l-6 2-6-2V4z" />
          <path d="M8 2v12M2 4l6 2 6-2" />
        </svg>
        <h2 className="text-sm font-semibold text-text-secondary tracking-wide uppercase">
          {t("tradeDetail.lifecycleTitle")}
        </h2>
      </div>

      <div className="relative">
        {/* Vertical connector line */}
        <div className="absolute left-5 top-5 bottom-5 w-px bg-border-default" />

        <div className="flex flex-col gap-0">
          {events.map((event, index) => (
            <div key={event.id} className="relative flex gap-4">
              {/* Icon node */}
              <div
                className={`relative z-10 w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                  EVENT_STATUS_STYLES[event.status]
                }`}
              >
                {EVENT_ICONS[event.type]}
              </div>

              {/* Content */}
              <div
                className={`flex-1 pb-6 ${
                  index === events.length - 1 ? "pb-0" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <p
                    className={`text-sm font-semibold ${
                      event.status === "pending"
                        ? "text-text-muted"
                        : "text-text-primary"
                    }`}
                  >
                    {event.title}
                  </p>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {event.status === "current" && (
                      <span className="text-xs px-2 py-0.5 rounded bg-status-warning/10 text-status-warning border border-status-warning/20 font-medium">
                        {t("tradeDetail.currentState")}
                      </span>
                    )}
                    {event.timestamp && (
                      <span className="text-xs text-text-muted whitespace-nowrap">
                        {event.timestamp}
                      </span>
                    )}
                  </div>
                </div>

                {event.description && (
                  <p className="text-xs text-text-secondary leading-relaxed">
                    {event.description}
                  </p>
                )}

                {/* Live tracking card */}
                {event.tracking && (
                  <div className="mt-3 flex items-center gap-3 bg-elevated rounded-lg p-3 border border-border-default">
                    <div className="w-12 h-12 rounded-md bg-teal/10 border border-teal/20 flex items-center justify-center flex-shrink-0 overflow-hidden">
                      {event.tracking.imageUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={event.tracking.imageUrl}
                          alt={t("tradeDetail.vesselAlt")}
                          className="w-full h-full object-cover rounded-md"
                        />
                      ) : (
                        <svg className="w-6 h-6 text-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M2 20h20M4 20V10l8-7 8 7v10" />
                        </svg>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-text-muted mb-0.5">
                        {t("tradeDetail.liveTracking")}
                      </p>
                      <p className="text-sm font-semibold text-text-primary">
                        {t("tradeDetail.trackingNumber", { number: event.tracking.trackingNumber })}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
