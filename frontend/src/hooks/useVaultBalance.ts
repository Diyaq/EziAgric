import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWallet } from './useWallet';
import { useActiveTrades } from './useActiveTrades';

export interface LockingTrade {
  id: string;
  amount: number;
  counterparty?: string;
  createdAt?: string;
}

export interface VaultBalance {
  total: number;
  available: number;
  locked: number;
  lockingTrades: LockingTrade[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}

const toNumber = (value: unknown): number => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    const parsed = Number(String(value));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

export function useVaultBalance(): VaultBalance {
  const { address, balance, isLoading: walletLoading, error: walletError, refetch: refetchWallet } =
    useWallet();

  const {
    trades,
    isLoading: tradesLoading,
    error: tradesError,
    refetch: refetchTrades,
  } = useActiveTrades(address);

  const [isRefetching, setIsRefetching] = useState(false);
  const [refetchError, setRefetchError] = useState<Error | null>(null);

  const total = toNumber(balance);

  const lockingTrades = useMemo<LockingTrade[]>(() => {
    if (!Array.isArray(trades)) {
      return [];
    }

    return trades
      .filter((trade: any) => {
        if (!trade) return false;
        const status = String(trade.status ?? '').toLowerCase();
        const isActive =
          trade.isActive === true ||
          status === 'active' ||
          status === 'open' ||
          status === 'pending' ||
          status === 'in_progress' ||
          status === 'in-progress' ||
          status === 'funded' ||
          status === 'escrow';
        return isActive;
      })
      .map((trade: any) => ({
        id: String(trade.id ?? trade.tradeId ?? trade.trade_id ?? ''),
        amount: toNumber(
          trade.amount ?? trade.escrowAmount ?? trade.escrow_amount ?? trade.value ?? 0,
        ),
        counterparty: trade.counterparty ?? trade.partner ?? trade.buyer ?? trade.seller,
        createdAt: trade.createdAt ?? trade.created_at,
      }))
      .filter((trade: LockingTrade) => trade.id !== '' && trade.amount > 0);
  }, [trades]);

  const locked = useMemo(
    () => lockingTrades.reduce((sum, trade) => sum + trade.amount, 0),
    [lockingTrades],
  );

  const available = useMemo(() => Math.max(0, total - locked), [total, locked]);

  const refetch = useCallback(async () => {
    setIsRefetching(true);
    setRefetchError(null);
    try {
      await Promise.all([refetchWallet?.(), refetchTrades?.()]);
    } catch (err) {
      setRefetchError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsRefetching(false);
    }
  }, [refetchWallet, refetchTrades]);

  useEffect(() => {
    // Refetch whenever the connected address changes.
    if (address) {
      void refetch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  const isLoading = Boolean(walletLoading || tradesLoading || isRefetching);
  const error = (walletError as Error | null) ?? (tradesError as Error | null) ?? refetchError;

  return {
    total,
    available,
    locked,
    lockingTrades,
    isLoading,
    error,
    refetch,
  };
}

export default useVaultBalance;