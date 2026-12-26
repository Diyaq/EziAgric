import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useAdmin } from '../../hooks/useAdmin';
import {
  adminApi,
  AdminApiError,
  ContractParameters,
  ContractParameterChange,
} from '../../lib/adminApi';

type ParameterKey = 'feeBps' | 'maxTradeAmount' | 'mediatorTimeout';

interface ParameterMeta {
  key: ParameterKey;
  label: string;
  description: string;
  unit: string;
  inputType: 'integer' | 'decimal';
  min: number;
  max?: number;
  step: string;
  placeholder: string;
  validate: (raw: string) => string | null;
}

const PARAMETER_META: ParameterMeta[] = [
  {
    key: 'feeBps',
    label: 'Fee basis points',
    description: 'Platform fee applied to each trade, expressed in basis points (1 bps = 0.01%).',
    unit: 'bps',
    inputType: 'integer',
    min: 0,
    max: 10000,
    step: '1',
    placeholder: 'e.g. 250',
    validate: (raw: string) => {
      const trimmed = raw.trim();
      if (trimmed === '') return 'Fee basis points is required.';
      if (!/^\d+$/.test(trimmed)) return 'Fee basis points must be a whole number.';
      const value = Number(trimmed);
      if (!Number.isSafeInteger(value)) return 'Fee basis points is out of range.';
      if (value < 0 || value > 10000) return 'Fee basis points must be between 0 and 10000.';
      return null;
    },
  },
  {
    key: 'maxTradeAmount',
    label: 'Max trade amount',
    description: 'Maximum amount allowed for a single trade.',
    unit: 'tokens',
    inputType: 'decimal',
    min: 0,
    step: 'any',
    placeholder: 'e.g. 100000',
    validate: (raw: string) => {
      const trimmed = raw.trim();
      if (trimmed === '') return 'Max trade amount is required.';
      if (!/^\d+(\.\d+)?$/.test(trimmed)) return 'Max trade amount must be a positive number.';
      const value = Number(trimmed);
      if (!Number.isFinite(value)) return 'Max trade amount must be a valid number.';
      if (value <= 0) return 'Max trade amount must be greater than zero.';
      return null;
    },
  },
  {
    key: 'mediatorTimeout',
    label: 'Mediator timeout',
    description: 'Time a mediator has to respond before a dispute can be escalated.',
    unit: 'seconds',
    inputType: 'integer',
    min: 1,
    step: '1',
    placeholder: 'e.g. 86400',
    validate: (raw: string) => {
      const trimmed = raw.trim();
      if (trimmed === '') return 'Mediator timeout is required.';
      if (!/^\d+$/.test(trimmed)) return 'Mediator timeout must be a whole number of seconds.';
      const value = Number(trimmed);
      if (!Number.isSafeInteger(value)) return 'Mediator timeout is out of range.';
      if (value <= 0) return 'Mediator timeout must be greater than zero.';
      return null;
    },
  },
];

const PARAMETER_KEYS = PARAMETER_META.map((meta) => meta.key);

function formatParameterValue(key: ParameterKey, value: number | string | undefined | null): string {
  if (value === undefined || value === null) return '—';
  if (key === 'feeBps') {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(value);
    return `${numeric} bps (${(numeric / 100).toFixed(2)}%)`;
  }
  if (key === 'maxTradeAmount') {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(value);
    return numeric.toLocaleString(undefined, { maximumFractionDigits: 8 });
  }
  if (key === 'mediatorTimeout') {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(value);
    return `${numeric.toLocaleString()} s`;
  }
  return String(value);
}

function formatTimestamp(timestamp: string | number | undefined | null): string {
  if (timestamp === undefined || timestamp === null) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return String(timestamp);
  return date.toLocaleString();
}

function shortenAddress(address: string | undefined | null): string {
  if (!address) return '—';
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function describeAdminApiError(error: unknown): string {
  if (error instanceof AdminApiError) {
    switch (error.reason) {
      case 'unauthorized':
        return 'Your admin session is not authorized. Please sign in again.';
      case 'forbidden':
        return 'You do not have permission to manage contract parameters.';
      case 'not_found':
        return 'The requested contract parameter resource was not found.';
      case 'validation':
        return error.message || 'The submitted parameter value failed validation.';
      case 'rate_limited':
        return 'Too many requests. Please wait a moment and try again.';
      case 'network':
        return 'Unable to reach the admin API. Check your connection and try again.';
      case 'server':
        return 'The admin API encountered a server error. Please try again later.';
      default:
        return error.message || 'An unexpected admin API error occurred.';
    }
  }
  if (error instanceof Error) return error.message;
  return 'An unexpected error occurred.';
}

interface ParameterFormProps {
  meta: ParameterMeta;
  currentValue: number | string | undefined | null;
  disabled: boolean;
  onSubmit: (key: ParameterKey, value: number) => void;
}

const ParameterForm: React.FC<ParameterFormProps> = ({
  meta,
  currentValue,
  disabled,
  onSubmit,
}) => {
  const [rawValue, setRawValue] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (currentValue !== undefined && currentValue !== null) {
      setRawValue(String(currentValue));
    }
  }, [currentValue]);

  const error = useMemo(() => meta.validate(rawValue), [meta, rawValue]);
  const showError = (touched || submitted) && error !== null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setTouched(true);
    if (error !== null) return;
    onSubmit(meta.key, Number(rawValue.trim()));
  };

  return (
    <form
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
      onSubmit={handleSubmit}
      noValidate
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <label
            htmlFor={`param-${meta.key}`}
            className="block text-sm font-semibold text-gray-900"
          >
            {meta.label}
          </label>
          <p className="mt-1 text-xs text-gray-500">{meta.description}</p>
        </div>
        <span className="whitespace-nowrap rounded bg-gray-100 px-2 py-1 text-xs font-medium text-gray-600">
          {meta.unit}
        </span>
      </div>

      <p className="mt-3 text-xs text-gray-500">
        Current value:{' '}
        <span className="font-medium text-gray-800">
          {formatParameterValue(meta.key, currentValue)}
        </span>
      </p>

      <div className="mt-3">
        <input
          id={`param-${meta.key}`}
          name={meta.key}
          type="text"
          inputMode={meta.inputType === 'integer' ? 'numeric' : 'decimal'}
          value={rawValue}
          placeholder={meta.placeholder}
          disabled={disabled}
          aria-invalid={showError}
          aria-describedby={showError ? `param-${meta.key}-error` : undefined}
          onChange={(event) => setRawValue(event.target.value)}
          onBlur={() => setTouched(true)}
          className={`w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-gray-50 ${
            showError
              ? 'border-red-400 focus:ring-red-300'
              : 'border-gray-300 focus:border-indigo-500 focus:ring-indigo-200'
          }`}
        />
        {showError && (
          <p id={`param-${meta.key}-error`} className="mt-1 text-xs text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="submit"
          disabled={disabled || error !== null}
          className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          Update {meta.label.toLowerCase()}
        </button>
      </div>
    </form>
  );
};

interface TwoFactorModalProps {
  open: boolean;
  parameterLabel: string;
  currentDisplay: string;
  nextDisplay: string;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (code: string) => void;
}

const TwoFactorModal: React.FC<TwoFactorModalProps> = ({
  open,
  parameterLabel,
  currentDisplay,
  nextDisplay,
  submitting,
  error,
  onCancel,
  onConfirm,
}) => {
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setCode('');
      setTouched(false);
    }
  }, [open]);

  if (!open) return null;

  const codeError = useMemo(() => {
    const trimmed = code.trim();
    if (trimmed === '') return 'Enter your 2FA code.';
    if (!/^\d{6}$/.test(trimmed)) return '2FA code must be 6 digits.';
    return null;
  }, [code]);

  const showError = touched && codeError !== null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (codeError !== null) return;
    onConfirm(code.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="two-factor-modal-title"
    >
      <form
        className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl"
        onSubmit={handleSubmit}
        noValidate
      >
        <h2 id="two-factor-modal-title" className="text-lg font-semibold text-gray-900">
          Confirm contract parameter change
        </h2>
        <p className="mt-2 text-sm text-gray-600">
          You are about to update <span className="font-medium">{parameterLabel}</span> from{' '}
          <span className="font-medium">{currentDisplay}</span> to{' '}
          <span className="font-medium">{nextDisplay}</span>. Enter your 2FA code to confirm.
        </p>

        <div className="mt-4">
          <label htmlFor="two-factor-code" className="block text-sm font-medium text-gray-700">
            2FA code
          </label>
          <input
            id="two-factor-code"
            name="twoFactorCode"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            disabled={submitting}
            aria-invalid={showError}
            aria-describedby={showError ? 'two-factor-code-error' : undefined}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            onBlur={() => setTouched(true)}
            className={`mt-1 w-full rounded-md border px-3 py-2 text-sm tracking-widest shadow-sm focus:outline-none focus:ring-2 disabled:bg-gray-50 ${
              showError
                ? 'border-red-400 focus:ring-red-300'
                : 'border-gray-300 focus:border-indigo-500 focus:ring-indigo-200'
            }`}
            placeholder="123456"
          />
          {showError && (
            <p id="two-factor-code-error" className="mt-1 text-xs text-red-600" role="alert">
              {codeError}
            </p>
          )}
        </div>

        {error && (
          <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || codeError !== null}
            className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {submitting ? 'Submitting…' : 'Confirm update'}
          </button>
        </div>
      </form>
    </div>
  );
};

const AdminContractScreen: React.FC = () => {
  const router = useRouter();
  const { canAccessAdmin, isLoading: authLoading } = useAdmin();

  const [parameters, setParameters] = useState<ContractParameters | null>(null);
  const [parametersLoading, setParametersLoading] = useState(true);
  const [parametersError, setParametersError] = useState<string | null>(null);

  const [history, setHistory] = useState<ContractParameterChange[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [pendingChange, setPendingChange] = useState<{
    key: ParameterKey;
    value: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadParameters = useCallback(async () => {
    setParametersLoading(true);
    setParametersError(null);
    try {
      const result = await adminApi.getContractParameters();
      setParameters(result);
    } catch (error) {
      setParametersError(describeAdminApiError(error));
    } finally {
      setParametersLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const result = await adminApi.getContractParameterHistory();
      setHistory(result ?? []);
    } catch (error) {
      setHistoryError(describeAdminApiError(error));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!canAccessAdmin) {
      void router.replace('/admin');
      return;
    }
    void loadParameters();
    void loadHistory();
  }, [authLoading, canAccessAdmin, router, loadParameters, loadHistory]);

  const handleRequestUpdate = (key: ParameterKey, value: number) => {
    setSuccessMessage(null);
    setSubmitError(null);
    setPendingChange({ key, value });
  };

  const handleCancelUpdate = () => {
    if (submitting) return;
    setPendingChange(null);
    setSubmitError(null);
  };

  const handleConfirmUpdate = async (code: string) => {
    if (!pendingChange) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await adminApi.updateContractParameter(pendingChange.key, pendingChange.value, code);
      const meta = PARAMETER_META.find((item) => item.key === pendingChange.key);
      setSuccessMessage(
        `${meta?.label ?? pendingChange.key} updated to ${formatParameterValue(
          pendingChange.key,
          pendingChange.value,
        )}.`,
      );
      setPendingChange(null);
      await Promise.all([loadParameters(), loadHistory()]);
    } catch (error) {
      setSubmitError(describeAdminApiError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const pendingMeta = pendingChange
    ? PARAMETER_META.find((item) => item.key === pendingChange.key) ?? null
    : null;

  if (authLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-gray-500">Checking admin access…</p>
      </div>
    );
  }

  if (!canAccessAdmin) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-red-600">
          You do not have permission to access contract administration.
        </p>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>Contract Parameters · Admin</title>
      </Head>
      <div className="mx-auto max-w-5xl px-4 py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Contract Parameters</h1>
            <p className="mt-1 text-sm text-gray-600">
              View and update admin-configurable contract settings. Every change requires 2FA
              confirmation.
            </p>
          </div>
          <Link
            href="/admin"
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Back to admin
          </Link>
        </div>

        {successMessage && (
          <div
            className="mb-4 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"
            role="status"
          >
            {successMessage}
          </div>
        )}

        <section aria-labelledby="current-values-heading" className="mb-8">
          <h2 id="current-values-heading" className="mb-3 text-lg font-semibold text-gray-900">
            Current values
          </h2>

          {parametersLoading ? (
            <p className="text-sm text-gray-500">Loading contract parameters…</p>
          ) : parametersError ? (
            <div
              className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              role="alert"
            >
              <p>{parametersError}</p>
              <button
                type="button"
                onClick={() => void loadParameters()}
                className="mt-2 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                Retry
              </button>
            </div>
          ) : !parameters ? (
            <p className="text-sm text-gray-500">No contract parameters available.</p>
          ) : (
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {PARAMETER_META.map((meta) => (
                <div
                  key={meta.key}
                  className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
                >
                  <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    {meta.label}
                  </dt>
                  <dd className="mt-1 text-lg font-semibold text-gray-900">
                    {formatParameterValue(meta.key, parameters[meta.key])}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section aria-labelledby="update-parameters-heading" className="mb-8">
          <h2 id="update-parameters-heading" className="mb-3 text-lg font-semibold text-gray-900">
            Update parameters
          </h2>

          {parametersLoading ? (
            <p className="text-sm text-gray-500">Loading forms…</p>
          ) : parametersError ? (
            <p className="text-sm text-gray-500">
              Parameter forms are unavailable until the current values load successfully.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {PARAMETER_META.map((meta) => (
                <ParameterForm
                  key={meta.key}
                  meta={meta}
                  currentValue={parameters ? parameters[meta.key] : null}
                  disabled={submitting}
                  onSubmit={handleRequestUpdate}
                />
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="change-history-heading">
          <h2 id="change-history-heading" className="mb-3 text-lg font-semibold text-gray-900">
            Change history
          </h2>

          {historyLoading ? (
            <p className="text-sm text-gray-500">Loading change history…</p>
          ) : historyError ? (
            <div
              className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              role="alert"
            >
              <p>{historyError}</p>
              <button
                type="button"
                onClick={() => void loadHistory()}
                className="mt-2 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                Retry
              </button>
            </div>
          ) : history.length === 0 ? (
            <p className="text-sm text-gray-500">No contract parameter changes have been recorded.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th
                      scope="col"
                      className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                    >
                      Parameter
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                    >
                      Previous
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                    >
                      New
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                    >
                      Actor
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                    >
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {history.map((change, index) => {
                    const key = change.parameter as ParameterKey;
                    const meta = PARAMETER_META.find((item) => item.key === key);
                    const label = meta?.label ?? change.parameter;
                    return (
                      <tr key={`${change.parameter}-${change.timestamp}-${index}`}>
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-gray-900">
                          {label}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                          {formatParameterValue(key, change.previousValue)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-900">
                          {formatParameterValue(key, change.newValue)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                          <span title={change.actor ?? undefined}>
                            {shortenAddress(change.actor)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                          {formatTimestamp(change.timestamp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <TwoFactorModal
        open={pendingChange !== null}
        parameterLabel={pendingMeta?.label ?? pendingChange?.key ?? ''}
        currentDisplay={
          pendingChange && parameters
            ? formatParameterValue(pendingChange.key, parameters[pendingChange.key])
            : '—'
        }
        nextDisplay={
          pendingChange ? formatParameterValue(pendingChange.key, pendingChange.value) : '—'
        }
        submitting={submitting}
        error={submitError}
        onCancel={handleCancelUpdate}
        onConfirm={(code) => void handleConfirmUpdate(code)}
      />
    </>
  );
};

export default AdminContractScreen;