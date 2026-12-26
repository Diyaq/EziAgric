import { normalizePhoneE164 } from "../validators/phone.validators";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { appLogger } from "../middleware/logger";
import { TracingHelper } from "../tracing";
import { SpanStatusCode } from "@opentelemetry/api";

/**
 * Mask a phone number so only the last 4 digits remain visible.
 */
function maskPhone(phone: string): string {
  if (phone.length <= 4) {
    return "****";
  }
  return `${"*".repeat(phone.length - 4)}${phone.slice(-4)}`;
}

/**
 * Send an SMS through the configured provider. The recipient is normalized to
 * E.164 first; numbers that still can't be parsed are skipped with a warning
 * (registration rejects them, so this only catches legacy rows).
 * Falls back to a no-op log when no provider is configured (dev/test).
 */
export async function sendSms(phone: string, message: string): Promise<boolean> {
  return TracingHelper.withSpan("sms.send", async (span) => {
    span.setAttribute("sms.message_length", message.length);

    const to = normalizePhoneE164(phone);
    if (!to) {
      span.setAttribute("sms.recipient_masked", maskPhone(phone ?? ""));
      span.setAttribute("sms.success", false);
      span.addEvent("sms.skipped_invalid_recipient");
      appLogger.warn({ event: "sms.invalid_recipient" }, "Skipping SMS: unrecognised phone number");
      return false;
    }

    span.setAttribute("sms.recipient_masked", maskPhone(to));

    const endpoint = process.env.SMS_PROVIDER_URL;
    const apiKey = process.env.SMS_PROVIDER_API_KEY;
    const providerConfigured = Boolean(endpoint && apiKey);
    span.setAttribute("sms.provider_configured", providerConfigured);

    if (!endpoint || !apiKey) {
      // No provider configured — do not leak the message in production logs.
      span.addEvent("sms.dev_noop_send");
      if (process.env.NODE_ENV !== "production") {
        console.info(`[sms:dev] to=${to} message=${message}`);
      }
      span.setAttribute("sms.success", true);
      return true;
    }

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ to, message }),
      });

      span.setAttribute("sms.http_status", response.status);

      if (!response.ok) {
        const error = new AppError(ErrorCode.INFRA_ERROR, "SMS provider rejected the request", 502);
        span.recordException(error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
        span.setAttribute("sms.success", false);
        throw error;
      }

      span.setAttribute("sms.success", true);
      return true;
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      const error = err instanceof Error ? err : new Error(String(err));
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      span.setAttribute("sms.success", false);
      throw error;
    }
  });
}