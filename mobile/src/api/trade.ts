import apiClient from './client';
import type { Trade, TradeListResult, TradeStatus } from '../types/trade';

export const tradeApi = {
  async listTrades(params?: {
    status?: TradeStatus;
    page?: number;
    limit?: number;
  }): Promise<TradeListResult> {
    const response = await apiClient.get('/trades', { params });
    const { data } = response;
    // The API wraps lists as `{ items, pagination }`.
    return {
      trades: data.trades ?? data.items ?? [],
      total: data.total ?? data.pagination?.total ?? 0,
      page: data.page ?? data.pagination?.page ?? 1,
      limit: data.limit ?? data.pagination?.limit ?? 0,
    };
  },

  async getTrade(tradeId: string): Promise<Trade> {
    const response = await apiClient.get(`/trades/${tradeId}`);
    return response.data;
  },

  async createTrade(data: {
    sellerAddress: string;
    amountUsdc: string;
    buyerLossBps?: number;
    sellerLossBps?: number;
    commodity?: string;
    quantity?: string;
    unit?: string;
  }): Promise<{ tradeId: string; unsignedXdr: string }> {
    const response = await apiClient.post('/trades', data);
    return response.data;
  },

  async confirmDelivery(tradeId: string): Promise<Trade> {
    const response = await apiClient.post(`/trades/${tradeId}/confirm`);
    return response.data;
  },

  async releaseFunds(tradeId: string): Promise<{ unsignedXdr: string }> {
    const response = await apiClient.post(`/trades/${tradeId}/release`);
    return response.data;
  },

  async deposit(tradeId: string): Promise<{ unsignedXdr: string }> {
    const response = await apiClient.post(`/trades/${tradeId}/deposit`);
    return response.data;
  },

  async initiateDispute(tradeId: string, reason: string): Promise<Trade> {
    const response = await apiClient.post(`/trades/${tradeId}/dispute`, { reason });
    return response.data;
  },
};
