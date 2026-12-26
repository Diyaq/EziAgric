import type { TradeRecord } from "../types/trade";

const trades = new Map<string, TradeRecord>();

export const tradeRepository = {
  getById(id: string): TradeRecord | null {
    return trades.get(id) ?? null;
  },

  upsert(record: TradeRecord): void {
    trades.set(String(record.id), record);
  },

  /**
   * Returns completed trades ordered by date descending (id as tiebreaker).
   * Used by the public, anonymized trade history endpoint.
   */
  listCompleted(): TradeRecord[] {
    return Array.from(trades.values())
      .filter((record) => record.state === "completed")
      .sort((a, b) => {
        const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
        if (dateDiff !== 0) return dateDiff;
        return String(b.id).localeCompare(String(a.id));
      });
  },

  /** Test helper */
  clear(): void {
    trades.clear();
  },
};