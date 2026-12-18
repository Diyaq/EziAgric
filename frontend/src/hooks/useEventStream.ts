import { useCallback, useEffect, useRef, useState } from 'react';

export type TradeEventType = 'funded' | 'disputed' | 'settled' | string;

export interface TradeEvent {
  id: string;
  tradeId: string;
  eventType: TradeEventType;
  actor: string;
  timestamp: string;
  payload?: Record<string, unknown>;
}

export type EventStreamStatus = 'connected' | 'reconnecting' | 'disconnected';

export interface UseEventStreamOptions {
  /** Maximum number of events retained in memory. Defaults to 200. */
  maxEvents?: number;
  /** Base delay (ms) for reconnect backoff. Defaults to 1000. */
  baseReconnectDelay?: number;
  /** Maximum delay (ms) for reconnect backoff. Defaults to 30000. */
  maxReconnectDelay?: number;
  /** Whether the stream should be active. Defaults to true. */
  enabled?: boolean;
}

export interface UseEventStreamResult {
  events: TradeEvent[];
  status: EventStreamStatus;
  error: string | null;
  reconnectAttempt: number;
  clearEvents: () => void;
  reconnect: () => void;
}

const DEFAULT_MAX_EVENTS = 200;
const DEFAULT_BASE_DELAY = 1000;
const DEFAULT_MAX_DELAY = 30000;

function getApiBaseUrl(): string {
  const envBase = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL;
  if (envBase) {
    return envBase.replace(/\/+$/, '');
  }
  return '';
}

function getAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const direct =
      window.localStorage.getItem('admin_token') ??
      window.localStorage.getItem('token') ??
      window.localStorage.getItem('access_token');
    if (direct) return direct;
  } catch {
    // localStorage may be unavailable
  }
  return null;
}

function parseEvent(raw: MessageEvent): TradeEvent | null {
  if (typeof raw.data !== 'string' || raw.data.length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.data);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const tradeId =
    (record.tradeId as string | undefined) ??
    (record.trade_id as string | undefined) ??
    (record.id as string | undefined) ??
    '';
  const eventType =
    (record.eventType as string | undefined) ??
    (record.event_type as string | undefined) ??
    (record.type as string | undefined) ??
    raw.type ??
    'unknown';
  const actor =
    (record.actor as string | undefined) ??
    (record.actorId as string | undefined) ??
    (record.actor_id as string | undefined) ??
    (record.user as string | undefined) ??
    'system';
  const timestamp =
    (record.timestamp as string | undefined) ??
    (record.createdAt as string | undefined) ??
    (record.created_at as string | undefined) ??
    new Date().toISOString();

  const id =
    (record.id as string | undefined) ??
    `${tradeId}-${eventType}-${timestamp}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id: String(id),
    tradeId: String(tradeId),
    eventType: String(eventType),
    actor: String(actor),
    timestamp: String(timestamp),
    payload: record,
  };
}

export function useEventStream(options: UseEventStreamOptions = {}): UseEventStreamResult {
  const {
    maxEvents = DEFAULT_MAX_EVENTS,
    baseReconnectDelay = DEFAULT_BASE_DELAY,
    maxReconnectDelay = DEFAULT_MAX_DELAY,
    enabled = true,
  } = options;

  const [events, setEvents] = useState<TradeEvent[]>([]);
  const [status, setStatus] = useState<EventStreamStatus>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const sourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const mountedRef = useRef(true);
  const manualReconnectRef = useRef(false);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeSource = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.onopen = null;
      sourceRef.current.onmessage = null;
      sourceRef.current.onerror = null;
      sourceRef.current.close();
      sourceRef.current = null;
    }
  }, []);

  const clearEvents = useCallback(() => {
    setEvents([]);
  }, []);

  const connect = useCallback(() => {
    if (!enabled || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      setStatus('disconnected');
      return;
    }

    closeSource();
    clearReconnectTimer();

    const token = getAdminToken();
    const base = getApiBaseUrl();
    const url = `${base}/admin/events/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    let source: EventSource;
    try {
      source = new EventSource(url, { withCredentials: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open event stream');
      setStatus('reconnecting');
      return;
    }

    sourceRef.current = source;

    source.onopen = () => {
      if (!mountedRef.current) return;
      attemptRef.current = 0;
      setReconnectAttempt(0);
      setError(null);
      setStatus('connected');
    };

    source.onmessage = (raw) => {
      if (!mountedRef.current) return;
      const event = parseEvent(raw);
      if (!event) return;
      setEvents((prev) => {
        const next = [event, ...prev];
        return next.length > maxEvents ? next.slice(0, maxEvents) : next;
      });
    };

    source.onerror = () => {
      if (!mountedRef.current) return;
      closeSource();
      setStatus('reconnecting');

      const attempt = attemptRef.current + 1;
      attemptRef.current = attempt;
      setReconnectAttempt(attempt);

      const delay = Math.min(baseReconnectDelay * 2 ** (attempt - 1), maxReconnectDelay);
      const jitter = Math.floor(Math.random() * Math.min(500, delay * 0.2));
      setError('Connection lost. Reconnecting…');

      clearReconnectTimer();
      reconnectTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        connect();
      }, delay + jitter);
    };
  }, [
    enabled,
    closeSource,
    clearReconnectTimer,
    maxEvents,
    baseReconnectDelay,
    maxReconnectDelay,
  ]);

  const reconnect = useCallback(() => {
    manualReconnectRef.current = true;
    attemptRef.current = 0;
    setReconnectAttempt(0);
    setError(null);
    setStatus('reconnecting');
    connect();
  }, [connect]);

  useEffect(() => {
    mountedRef.current = true;

    if (enabled) {
      connect();
    } else {
      closeSource();
      clearReconnectTimer();
      setStatus('disconnected');
    }

    return () => {
      mountedRef.current = false;
      closeSource();
      clearReconnectTimer();
    };
  }, [enabled, connect, closeSource, clearReconnectTimer]);

  return {
    events,
    status,
    error,
    reconnectAttempt,
    clearEvents,
    reconnect,
  };
}

export default useEventStream;