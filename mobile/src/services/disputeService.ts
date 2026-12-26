import apiClient from '../api/client';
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

export type DisputeRole = 'BUYER' | 'SELLER' | 'MEDIATOR';

export interface DisputeHistoryItem {
  id: number;
  tradeId: string;
  /** Absent when the trade has no commodity recorded. */
  commodity?: string | null;
  status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'CLOSED';
  /** The signed-in user's part in the dispute. */
  role: DisputeRole;
  /** Side favoured by the payout; null until one is recorded. */
  outcome: 'BUYER' | 'SELLER' | 'PARTIAL' | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface DisputeHistoryPage {
  items: DisputeHistoryItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/** Outcome label from the user's point of view; mediators see which side won. */
export function disputeOutcomeLabel(
  item: Pick<DisputeHistoryItem, 'status' | 'role' | 'outcome'>,
): string {
  if (item.outcome === 'PARTIAL') return 'Partial';
  if (item.outcome) {
    if (item.role === 'MEDIATOR') return item.outcome === 'BUYER' ? 'Buyer won' : 'Seller won';
    return item.outcome === item.role ? 'Won' : 'Lost';
  }
  switch (item.status) {
    case 'OPEN':
      return 'Open';
    case 'UNDER_REVIEW':
      return 'Under review';
    case 'RESOLVED':
      return 'Resolved';
    default:
      return 'Closed';
  }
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

/** Disputes where the user was the buyer, seller or mediator, newest first. */
export async function getDisputeHistory(
  page: number,
  authHeader: Record<string, string>,
): Promise<DisputeHistoryPage> {
  try {
    const response = await apiClient.get<DisputeHistoryPage>('/disputes/history', {
      params: { page },
      headers: authHeader,
    });
    return response.data;
  } catch (error) {
    throw new Error(
      extractErrorMessage(error, 'Failed to load dispute history.'),
    );
  }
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