import { PrismaClient, ListingStatus } from '@prisma/client';

const prisma = new PrismaClient();

const VALID_STATUSES: ListingStatus[] = ['Available', 'Reserved', 'Sold'];

export interface ListingFilter {
  status?: string;
}

export function parseStatusFilter(status?: string): ListingStatus {
  if (status === undefined || status === null || status === '') {
    return 'Available';
  }

  if (!VALID_STATUSES.includes(status as ListingStatus)) {
    throw new Error(
      `Invalid status filter: "${status}". Must be one of: ${VALID_STATUSES.join(', ')}`
    );
  }

  return status as ListingStatus;
}

export async function getListings(filter: ListingFilter = {}) {
  const status = parseStatusFilter(filter.status);

  return prisma.listing.findMany({
    where: {
      status,
    },
    orderBy: {
      createdAt: 'desc',
    },
  });
}

export async function getListingById(id: string) {
  return prisma.listing.findUnique({
    where: { id },
  });
}

export async function createListing(data: {
  title: string;
  description?: string;
  price: number;
  sellerId: string;
  status?: ListingStatus;
}) {
  const status = data.status ?? 'Available';

  if (!VALID_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status: "${status}". Must be one of: ${VALID_STATUSES.join(', ')}`
    );
  }

  return prisma.listing.create({
    data: {
      title: data.title,
      description: data.description,
      price: data.price,
      sellerId: data.sellerId,
      status,
    },
  });
}

export async function updateListingStatus(id: string, status: ListingStatus) {
  if (!VALID_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status: "${status}". Must be one of: ${VALID_STATUSES.join(', ')}`
    );
  }

  return prisma.listing.update({
    where: { id },
    data: { status },
  });
}

export async function markListingReserved(id: string) {
  return updateListingStatus(id, 'Reserved');
}

export async function markListingSold(id: string) {
  return updateListingStatus(id, 'Sold');
}