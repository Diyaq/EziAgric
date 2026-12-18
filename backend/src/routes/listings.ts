import { Router, Request, Response } from 'express';
import { listingService } from '../services/listingService';

const router = Router();

const VALID_STATUSES = ['Available', 'Reserved', 'Sold'] as const;
type ListingStatus = (typeof VALID_STATUSES)[number];

function isValidStatus(value: unknown): value is ListingStatus {
  return typeof value === 'string' && (VALID_STATUSES as readonly string[]).includes(value);
}

router.get('/listings', async (req: Request, res: Response) => {
  const rawStatus = req.query.status;

  let status: ListingStatus = 'Available';

  if (rawStatus !== undefined) {
    if (!isValidStatus(rawStatus)) {
      return res.status(400).json({
        error: 'Invalid status parameter',
        allowed: VALID_STATUSES,
      });
    }
    status = rawStatus;
  }

  try {
    const listings = await listingService.getListings({ status });
    return res.json(listings);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch listings' });
  }
});

export default router;