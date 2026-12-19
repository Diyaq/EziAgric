import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { formatUnits } from 'viem';
import { useVaultBalance } from '../hooks/useVaultBalance';
import { useVault } from '../hooks/useVault';
import { Skeleton } from './ui/Skeleton';

const LOCKED_TOOLTIP =
  'Available funds can be withdrawn or transferred freely. Locked funds are held in active escrows and are released once the related trades complete or are cancelled.';

export function VaultSidebar() {
  const { address } = useAccount();
  const { vault } = useVault();
  const { data: balance, isLoading, lockedBalance, availableBalance } = useVaultBalance(address);

  const [formattedBalance, setFormattedBalance] = useState<string>('0.00');
  const [formattedAvailable, setFormattedAvailable] = useState<string>('0.00');
  const [formattedLocked, setFormattedLocked] = useState<string>('0.00');

  useEffect(() => {
    if (vault?.decimals === undefined) return;
    if (balance !== undefined) {
      setFormattedBalance(formatUnits(balance, vault.decimals));
    }
    if (availableBalance !== undefined) {
      setFormattedAvailable(formatUnits(availableBalance, vault.decimals));
    }
    if (lockedBalance !== undefined) {
      setFormattedLocked(formatUnits(lockedBalance, vault.decimals));
    }
  }, [balance, availableBalance, lockedBalance, vault?.decimals]);

  return (
    <aside className="flex w-72 flex-col gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-700">Vault</h2>
        {vault?.symbol && (
          <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
            {vault.symbol}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wide text-gray-500">Total balance</span>
        {isLoading ? (
          <Skeleton className="h-8 w-32" />
        ) : (
          <span className="text-2xl font-bold text-gray-900">{formattedBalance}</span>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wide text-gray-500">Value</span>
        {isLoading ? (
          <Skeleton className="h-5 w-24" />
        ) : (
          <span className="text-sm text-gray-700">
            {balance !== undefined ? `${formattedBalance} ${vault?.symbol ?? ''}`.trim() : '—'}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
        <div className="flex flex-col gap-1">
          <span
            className="text-xs uppercase tracking-wide text-gray-500"
            title={LOCKED_TOOLTIP}
          >
            Available (unlocked)
          </span>
          {isLoading ? (
            <Skeleton className="h-5 w-24" />
          ) : (
            <span
              className="text-sm font-medium text-gray-900"
              title={LOCKED_TOOLTIP}
            >
              {availableBalance !== undefined
                ? `${formattedAvailable} ${vault?.symbol ?? ''}`.trim()
                : '—'}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <span
            className="text-xs uppercase tracking-wide text-gray-500"
            title={LOCKED_TOOLTIP}
          >
            Locked in escrow
          </span>
          {isLoading ? (
            <Skeleton className="h-5 w-24" />
          ) : (
            <a
              href="/trades?status=active"
              className="text-sm font-medium text-amber-700 underline-offset-2 hover:underline"
              title={LOCKED_TOOLTIP}
              aria-describedby="vault-locked-tooltip"
            >
              {lockedBalance !== undefined
                ? `${formattedLocked} ${vault?.symbol ?? ''}`.trim()
                : '—'}
            </a>
          )}
        </div>
        <span id="vault-locked-tooltip" className="sr-only">
          {LOCKED_TOOLTIP}
        </span>
      </div>

      <div className="mt-2 flex flex-col gap-2">
        {isLoading ? (
          <>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </>
        ) : (
          <>
            <button
              type="button"
              className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              Deposit
            </button>
            <button
              type="button"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Withdraw
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
