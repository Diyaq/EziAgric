export type ListingStatus = 'Available' | 'Reserved' | 'Sold';

export interface Listing {
  id: string;
  sellerAddress: string;
  commodity: string;
  region: string;
  /** Quantity still available, in `unit`. */
  quantity: string;
  unit: string;
  /** Price per `unit`, in NGN. */
  pricePerUnit: string;
  description?: string;
  photos: string[];
  status: ListingStatus;
  createdAt?: string;
}

export interface ListingFilters {
  commodity?: string;
  region?: string;
  minPrice?: number;
  maxPrice?: number;
  /** Quantity range, in the listing's unit. */
  minQuantity?: number;
  maxQuantity?: number;
  /** Free-text search. */
  q?: string;
  /** Filter by listing status. Defaults to Available on the backend. */
  status?: ListingStatus;
}

export interface ListingPage {
  listings: Listing[];
  total: number;
  page: number;
  limit: number;
}