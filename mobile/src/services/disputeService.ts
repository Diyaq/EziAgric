import { apiClient } from './apiClient';
import type { EvidenceLocation } from '../hooks/useLocation';

export type Resolution = 'FAVOR_BUYER' | 'FAVOR_SELLER' | 'SPLIT';

export interface EvidenceItem {
  id: string;
  type: 'VIDEO' | 'IMAGE' | 'DOCUMENT' | 'TEXT' | string;
  url?: string;
  description?: string;
  uploadedBy?: string;
  uploadedAt?: string;
  isPodVideo?: boolean;
  /** Where the evidence was recorded, when the submitter shared it. */
  location?: EvidenceLocation | null;
}

export interface DisputeDetail {
  id: string;
  status: string;
  tradeId: string;
  tradeSummary: {
    id?: string;
    title?: string;
    description?: string;
    amount?: number;
    currency?: string;
    buyerId?: string;
    sellerId?: string;
    buyerName?: string;
    sellerName?: string;
    createdAt?: string;
  };
  buyerStatement?: string;
  sellerStatement?: string;
  evidence: EvidenceItem[];
  podVideoUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ResolveDisputePayload {
  resolution: Resolution;
  buyerPercentage?: number;
  notes: string;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const err = error as {
      response?: { data?: { message?: string; error?: string } };
      message?: string;
    };
    const backendMessage =
      err.response?.data?.message ?? err.response?.data?.error;
    if (typeof backendMessage === 'string' && backendMessage.trim()) {
      return backendMessage;
    }
    if (typeof err.message === 'string' && err.message.trim()) {
      return err.message;
    }
  }
  return fallback;
}

export async function getDisputeDetail(
  disputeId: string,
  authHeader: Record<string, string>,
): Promise<DisputeDetail> {
  try {
    const response = await apiClient.get<DisputeDetail>(
      `/disputes/${disputeId}`,
      { headers: authHeader },
    );
    return response.data;
  } catch (error) {
    throw new Error(
      extractErrorMessage(error, 'Failed to load dispute details.'),
    );
  }
}

export async function resolveDispute(
  disputeId: string,
  payload: ResolveDisputePayload,
  authHeader: Record<string, string>,
): Promise<DisputeDetail> {
  try {
    const response = await apiClient.post<DisputeDetail>(
      `/disputes/${disputeId}/resolve`,
      payload,
      { headers: authHeader },
    );
    return response.data;
  } catch (error) {
    throw new Error(
      extractErrorMessage(error, 'Failed to submit dispute resolution.'),
    );
  }
}