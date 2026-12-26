import { useState } from 'react';
import { toast } from 'sonner';
import { useWallet } from '@/hooks/useWallet';

const FAUCET_ENDPOINT = '/api/v1/faucet/drip';
const DRIP_AMOUNT = 100;

export default function DevFaucetPage() {
  const isTestnet = process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'testnet';
  const { address, isConnected } = useWallet();
  const [isDripping, setIsDripping] = useState(false);

  if (!isTestnet) {
    return null;
  }

  const handleDrip = async () => {
    if (!address || isDripping) return;

    setIsDripping(true);
    try {
      const response = await fetch(FAUCET_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, amount: DRIP_AMOUNT }),
      });

      if (!response.ok) {
        let message = `Faucet request failed (${response.status})`;
        try {
          const data = await response.json();
          if (data?.message) message = data.message;
          else if (data?.error) message = data.error;
        } catch {
          // ignore parse errors
        }
        throw new Error(message);
      }

      toast.success(`Dripped ${DRIP_AMOUNT} cNGN to ${address.slice(0, 6)}...${address.slice(-4)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to drip cNGN';
      toast.error(message);
    } finally {
      setIsDripping(false);
    }
  };

  const disabled = !isConnected || !address || isDripping;

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 p-6">
      <div className="w-full rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold">Testnet Faucet</h1>
        <p className="mt-2 text-sm text-gray-600">
          Drip testnet cNGN to your connected wallet for local development and testing.
        </p>

        <div className="mt-6 space-y-4">
          <div>
            <span className="text-sm font-medium text-gray-700">Connected wallet</span>
            <p className="mt-1 break-all font-mono text-sm text-gray-900">
              {isConnected && address ? address : 'No wallet connected'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleDrip}
            disabled={disabled}
            className="w-full rounded-md bg-black px-4 py-2 text-sm font-medium text-white transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isDripping ? 'Dripping...' : `Drip ${DRIP_AMOUNT} cNGN`}
          </button>

          {!isConnected && (
            <p className="text-xs text-gray-500">
              Connect a wallet to enable the faucet.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}