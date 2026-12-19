import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { env } from "../config/env";

let supabase: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to enable profile operations.",
    );
  }

  if (!supabase) {
    supabase = createClient(url, key);
  }

  return supabase;
}

const tracer = trace.getTracer("backend.supabase");

export interface SupabaseSpanOptions {
  /** Logical name of the query, e.g. "profiles.select_by_id". */
  queryName: string;
  /** Database operation, e.g. "select", "insert", "update", "delete", "rpc". */
  operation?: string;
  /** Table being queried, when applicable. */
  table?: string;
  /** Additional attributes to attach to the span. */
  attributes?: Record<string, string | number | boolean | undefined>;
}

function buildAttributes(options: SupabaseSpanOptions): Record<string, string | number | boolean> {
  const attributes: Record<string, string | number | boolean> = {
    "db.system": "supabase",
    "db.operation": options.operation ?? "query",
    "db.supabase.query_name": options.queryName,
  };

  if (options.table) {
    attributes["db.supabase.table"] = options.table;
  }

  if (options.attributes) {
    for (const [key, value] of Object.entries(options.attributes)) {
      if (value !== undefined) {
        attributes[key] = value;
      }
    }
  }

  return attributes;
}

/**
 * Wraps a Supabase query execution in an OpenTelemetry span.
 *
 * Usage:
 *   const { data, error } = await withSupabaseSpan(
 *     { queryName: "profiles.select_by_id", operation: "select", table: "profiles" },
 *     () => getSupabaseClient().from("profiles").select("*").eq("id", id),
 *   );
 */
export async function withSupabaseSpan<T>(
  options: SupabaseSpanOptions,
  fn: () => PromiseLike<T> | T,
): Promise<T> {
  return tracer.startActiveSpan("supabase.query", { attributes: buildAttributes(options) }, async (span) => {
    try {
      const result = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      span.setAttribute("error.message", err.message);
      if (err.stack) {
        span.setAttribute("error.stack", err.stack);
      }
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * Convenience wrapper for executing a Supabase query builder and surfacing
 * its `error` field as a recorded span exception.
 */
export async function tracedQuery<T extends { error: unknown }>(
  options: SupabaseSpanOptions,
  fn: () => PromiseLike<T> | T,
): Promise<T> {
  return withSupabaseSpan(options, async () => {
    const result = await fn();
    if (result && result.error) {
      const err =
        result.error instanceof Error
          ? result.error
          : new Error(
              typeof result.error === "object" && result.error !== null && "message" in result.error
                ? String((result.error as { message: unknown }).message)
                : String(result.error),
            );
      throw err;
    }
    return result;
  });
}