import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { adminApi } from '@/lib/api/admin';
import { tradesApi } from '@/lib/api/trades';
import type { Trade } from '@/types/trade';
import {
  BulkAction,
  BULK_ACTIONS,
  getActionLabel,
  getActionDescription,
  getSelectableIds,
  toggleSelection,
  toggleSelectAll,
  isAllSelected,
  isIndeterminate,
  filterExpiredTrades,
  buildBatchStatusPayload,
  getAffectedCount,
  formatTradeAmount,
  formatTradeDate,
  getTradeStatusBadgeClass,
} from './trades-batch.helpers';

type ProgressState = {
  active: boolean;
  processed: number;
  total: number;
  message: string;
};

const INITIAL_PROGRESS: ProgressState = {
  active: false,
  processed: 0,
  total: 0,
  message: '',
};

export default function AdminTradesBatchScreen() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [action, setAction] = useState<BulkAction | ''>('');
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [progress, setProgress] = useState<ProgressState>(INITIAL_PROGRESS);
  const [resultMessage, setResultMessage] = useState<string | null>(null);

  const loadTrades = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await tradesApi.list({ limit: 100 });
      const list: Trade[] = Array.isArray(response)
        ? response
        : (response as { data?: Trade[] })?.data ?? [];
      setTrades(list);
      setSelectedIds(new Set());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load trades. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrades();
  }, [loadTrades]);

  const selectableIds = useMemo(() => getSelectableIds(trades), [trades]);

  const allSelected = useMemo(
    () => isAllSelected(selectableIds, selectedIds),
    [selectableIds, selectedIds]
  );

  const partiallySelected = useMemo(
    () => isIndeterminate(selectableIds, selectedIds),
    [selectableIds, selectedIds]
  );

  const affectedCount = useMemo(
    () => getAffectedCount(action, selectedIds, trades),
    [action, selectedIds, trades]
  );

  const handleToggleRow = useCallback((id: string) => {
    setSelectedIds((prev) => toggleSelection(prev, id));
  }, []);

  const handleToggleAll = useCallback(() => {
    setSelectedIds((prev) => toggleSelectAll(prev, selectableIds));
  }, [selectableIds]);

  const handleActionChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setAction(event.target.value as BulkAction | '');
      setResultMessage(null);
    },
    []
  );

  const canExecute = action !== '' && affectedCount > 0 && !progress.active;

  const handleRequestExecute = useCallback(() => {
    if (!canExecute) return;
    setConfirmOpen(true);
  }, [canExecute]);

  const handleCancelConfirm = useCallback(() => {
    if (progress.active) return;
    setConfirmOpen(false);
  }, [progress.active]);

  const runBatchOperation = useCallback(async () => {
    if (!action) return;

    const ids = Array.from(selectedIds);
    const total = affectedCount;

    setConfirmOpen(false);
    setResultMessage(null);
    setProgress({
      active: true,
      processed: 0,
      total,
      message: `Starting ${getActionLabel(action)}...`,
    });

    try {
      if (action === 'export_csv') {
        setProgress({
          active: true,
          processed: 0,
          total,
          message: 'Preparing CSV export...',
        });
        const csv = buildCsv(trades.filter((t) => selectedIds.has(t.id)));
        downloadCsv(csv, `trades-export-${Date.now()}.csv`);
        setProgress({
          active: true,
          processed: total,
          total,
          message: 'CSV export ready.',
        });
        setResultMessage(`Exported ${total} trade${total === 1 ? '' : 's'} to CSV.`);
      } else {
        const targetIds =
          action === 'close_expired'
            ? filterExpiredTrades(trades, selectedIds)
            : ids;

        const effectiveTotal = targetIds.length;

        if (effectiveTotal === 0) {
          setProgress(INITIAL_PROGRESS);
          setResultMessage('No expired trades found in the current selection.');
          return;
        }

        setProgress({
          active: true,
          processed: 0,
          total: effectiveTotal,
          message: `Processing ${effectiveTotal} trade${effectiveTotal === 1 ? '' : 's'}...`,
        });

        const chunkSize = 10;
        let processed = 0;

        for (let i = 0; i < targetIds.length; i += chunkSize) {
          const chunk = targetIds.slice(i, i + chunkSize);
          const payload = buildBatchStatusPayload(action, chunk);
          await adminApi.trades.batchStatus(payload);
          processed += chunk.length;
          setProgress({
            active: true,
            processed,
            total: effectiveTotal,
            message: `Processed ${processed} of ${effectiveTotal}...`,
          });
        }

        setResultMessage(
          `${getActionLabel(action)} completed for ${effectiveTotal} trade${
            effectiveTotal === 1 ? '' : 's'
          }.`
        );
      }

      setSelectedIds(new Set());
      setAction('');
      await loadTrades();
    } catch (err) {
      setResultMessage(
        err instanceof Error
          ? `Batch operation failed: ${err.message}`
          : 'Batch operation failed. Please try again.'
      );
    } finally {
      setProgress(INITIAL_PROGRESS);
    }
  }, [action, affectedCount, loadTrades, selectedIds, trades]);

  const progressPercent =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;

  return (
    <>
      <Head>
        <title>Admin · Batch Trade Management</title>
      </Head>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">
              Batch Trade Management
            </h1>
            <p className="mt-1 text-sm text-gray-600">
              Select trades and apply bulk actions such as compliance flagging,
              closing expired trades, or exporting to CSV.
            </p>
          </div>
          <Link
            href="/admin/trades"
            className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
          >
            Back to Trades
          </Link>
        </div>

        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label
              htmlFor="bulk-action"
              className="text-sm font-medium text-gray-700"
            >
              Bulk action
            </label>
            <select
              id="bulk-action"
              value={action}
              onChange={handleActionChange}
              disabled={progress.active}
              className="block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:bg-gray-100 sm:w-64"
            >
              <option value="">Select an action…</option>
              {BULK_ACTIONS.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
            {action && (
              <span className="text-xs text-gray-500">
                {getActionDescription(action)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600">
              {selectedIds.size} selected
            </span>
            <button
              type="button"
              onClick={handleRequestExecute}
              disabled={!canExecute}
              className="inline-flex items-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-300"
            >
              Execute
            </button>
          </div>
        </div>

        {progress.active && (
          <div
            className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-4"
            role="status"
            aria-live="polite"
          >
            <div className="mb-2 flex items-center justify-between text-sm font-medium text-indigo-800">
              <span>{progress.message}</span>
              <span>{progressPercent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-100">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {resultMessage && !progress.active && (
          <div
            className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800"
            role="status"
          >
            {resultMessage}
          </div>
        )}

        {error && (
          <div
            className="mb-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            role="alert"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadTrades()}
              className="ml-4 rounded-md border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              Retry
            </button>
          </div>
        )}

        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th scope="col" className="w-12 px-4 py-3 text-left">
                    <input
                      type="checkbox"
                      aria-label="Select all trades"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = partiallySelected;
                      }}
                      onChange={handleToggleAll}
                      disabled={loading || selectableIds.length === 0 || progress.active}
                      className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 disabled:cursor-not-allowed"
                    />
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Trade ID
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Counterparty
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Amount
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Created
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    Expires
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white">
                {loading && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-500">
                      Loading trades…
                    </td>
                  </tr>
                )}

                {!loading && trades.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-500">
                      No trades found.
                    </td>
                  </tr>
                )}

                {!loading &&
                  trades.map((trade) => {
                    const checked = selectedIds.has(trade.id);
                    const selectable = selectableIds.includes(trade.id);
                    return (
                      <tr
                        key={trade.id}
                        className={checked ? 'bg-indigo-50' : 'hover:bg-gray-50'}
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select trade ${trade.id}`}
                            checked={checked}
                            disabled={!selectable || progress.active}
                            onChange={() => handleToggleRow(trade.id)}
                            className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm font-medium text-gray-900">
                          {trade.id}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700">
                          {trade.counterparty ?? '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700">
                          {formatTradeAmount(trade)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${getTradeStatusBadgeClass(
                              trade.status
                            )}`}
                          >
                            {trade.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700">
                          {formatTradeDate(trade.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700">
                          {formatTradeDate(trade.expiresAt)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-batch-title"
        >
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h2
              id="confirm-batch-title"
              className="text-lg font-semibold text-gray-900"
            >
              Confirm bulk action
            </h2>
            <p className="mt-2 text-sm text-gray-600">
              You are about to run{' '}
              <span className="font-medium text-gray-900">
                {action ? getActionLabel(action) : ''}
              </span>{' '}
              on{' '}
              <span className="font-medium text-gray-900">
                {affectedCount} trade{affectedCount === 1 ? '' : 's'}
              </span>
              . This action may not be reversible.
            </p>
            {action && (
              <p className="mt-2 text-xs text-gray-500">
                {getActionDescription(action)}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={handleCancelConfirm}
                disabled={progress.active}
                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void runBatchOperation()}
                disabled={progress.active}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                Confirm ({affectedCount})
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function buildCsv(rows: Trade[]): string {
  const headers = [
    'id',
    'counterparty',
    'amount',
    'currency',
    'status',
    'createdAt',
    'expiresAt',
  ];
  const escape = (value: unknown): string => {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.counterparty ?? '',
        row.amount ?? '',
        row.currency ?? '',
        row.status ?? '',
        row.createdAt ?? '',
        row.expiresAt ?? '',
      ]
        .map(escape)
        .join(',')
    );
  }
  return lines.join('\n');
}

function downloadCsv(csv: string, filename: string): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}