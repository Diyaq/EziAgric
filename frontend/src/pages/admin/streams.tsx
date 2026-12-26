import { useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useEventStream, TradeEvent, TradeEventType } from '../../hooks/useEventStream';

const EVENT_TYPE_LABELS: Record<TradeEventType, string> = {
  funded: 'Funded',
  disputed: 'Disputed',
  settled: 'Settled',
};

const EVENT_TYPE_STYLES: Record<TradeEventType, string> = {
  funded: 'bg-emerald-100 text-emerald-800',
  disputed: 'bg-amber-100 text-amber-800',
  settled: 'bg-sky-100 text-sky-800',
};

const FILTER_OPTIONS: TradeEventType[] = ['funded', 'disputed', 'settled'];

function formatTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return timestamp;
  }
  return date.toLocaleString();
}

function ConnectionIndicator({ status }: { status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' }) {
  const config: Record<typeof status, { label: string; dot: string; text: string }> = {
    connecting: {
      label: 'Connecting…',
      dot: 'bg-gray-400 animate-pulse',
      text: 'text-gray-600',
    },
    connected: {
      label: 'Live',
      dot: 'bg-emerald-500',
      text: 'text-emerald-700',
    },
    reconnecting: {
      label: 'Reconnecting…',
      dot: 'bg-amber-500 animate-pulse',
      text: 'text-amber-700',
    },
    disconnected: {
      label: 'Disconnected',
      dot: 'bg-red-500',
      text: 'text-red-700',
    },
  };

  const { label, dot, text } = config[status];

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1 text-sm font-medium ${text}`}
      role="status"
      aria-live="polite"
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}

function EventRow({ event }: { event: TradeEvent }) {
  return (
    <li className="relative pl-8">
      <span
        className="absolute left-2 top-2 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white bg-indigo-500"
        aria-hidden="true"
      />
      <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-gray-900">
              Trade #{event.tradeId}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                EVENT_TYPE_STYLES[event.type] ?? 'bg-gray-100 text-gray-800'
              }`}
            >
              {EVENT_TYPE_LABELS[event.type] ?? event.type}
            </span>
          </div>
          <time
            className="text-xs text-gray-500"
            dateTime={event.timestamp}
            title={event.timestamp}
          >
            {formatTimestamp(event.timestamp)}
          </time>
        </div>
        <p className="mt-2 text-sm text-gray-600">
          Actor: <span className="font-medium text-gray-900">{event.actor || 'Unknown'}</span>
        </p>
      </div>
    </li>
  );
}

export default function AdminStreamsOverview() {
  const { events, status, error } = useEventStream();
  const [activeFilters, setActiveFilters] = useState<TradeEventType[]>([]);

  const filteredEvents = useMemo(() => {
    if (activeFilters.length === 0) {
      return events;
    }
    return events.filter((event) => activeFilters.includes(event.type));
  }, [events, activeFilters]);

  const toggleFilter = (type: TradeEventType) => {
    setActiveFilters((current) =>
      current.includes(type) ? current.filter((item) => item !== type) : [...current, type],
    );
  };

  const isLoading = status === 'connecting' && events.length === 0;

  return (
    <>
      <Head>
        <title>Admin · Event Streams</title>
      </Head>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Event Streams</h1>
            <p className="mt-1 text-sm text-gray-600">
              Real-time feed of trade state changes across the platform.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <ConnectionIndicator status={status} />
            <Link
              href="/admin"
              className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
            >
              Back to admin
            </Link>
          </div>
        </div>

        <div className="mb-6 flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-gray-700">Filter by type:</span>
          {FILTER_OPTIONS.map((type) => {
            const isActive = activeFilters.includes(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleFilter(type)}
                aria-pressed={isActive}
                className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${
                  isActive
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                {EVENT_TYPE_LABELS[type]}
              </button>
            );
          })}
          {activeFilters.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveFilters([])}
              className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
            >
              Clear filters
            </button>
          )}
        </div>

        {status === 'reconnecting' && (
          <div
            className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
            role="alert"
          >
            Connection to the event stream was lost. Attempting to reconnect…
          </div>
        )}

        {status === 'disconnected' && (
          <div
            className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            role="alert"
          >
            Disconnected from the event stream. Please refresh the page to try again.
          </div>
        )}

        {error && status !== 'disconnected' && (
          <div
            className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            role="alert"
          >
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="rounded-lg border border-gray-200 bg-white p-8 text-center">
            <div
              className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-indigo-600"
              aria-hidden="true"
            />
            <p className="mt-3 text-sm text-gray-600">Connecting to the event stream…</p>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
            <p className="text-sm font-medium text-gray-900">No events to display</p>
            <p className="mt-1 text-sm text-gray-600">
              {events.length === 0
                ? 'Waiting for trade events to arrive. New activity will appear here automatically.'
                : 'No events match the selected filters.'}
            </p>
          </div>
        ) : (
          <ol className="relative space-y-4 border-l border-gray-200 pl-2">
            {filteredEvents.map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </ol>
        )}
      </div>
    </>
  );
}