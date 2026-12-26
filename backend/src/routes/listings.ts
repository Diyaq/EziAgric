import { NextFunction, Request, Response, Router } from "express";
import multer from "multer";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { authMiddleware, AuthRequest } from "../middleware/auth.middleware";
import { validateRequest } from "../middleware/validateRequest";
import {
  createListingSchema,
  LISTING_LIMITS,
  listListingsQuerySchema,
  type ListListingsQuery,
} from "../schemas/listing.schemas";
import { MAX_IMAGE_BYTES } from "../services/ipfs.service";
import { ListingService } from "../services/listing.service";

const listingCreateLimiter = createWalletRateLimiter(RATE_LIMIT_CONFIG.listingCreate);

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: LISTING_LIMITS.maxPhotos },
});

/** Parses multipart bodies; JSON requests pass straight through. */
function handlePhotoMulter(req: Request, res: Response, next: NextFunction) {
  photoUpload.array("photos", LISTING_LIMITS.maxPhotos)(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "Photo exceeds the 10MB size limit" });
      return;
    }
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Upload error" });
      return;
    }
    next();
  });
}

export function createListingsRouter(listingService = new ListingService()): Router {
  const router = Router();

  /**
   * GET /listings
   * Active listings, newest first. `categoryId` also matches its subcategories.
   */
  router.get(
    "/",
    validateRequest({ query: listListingsQuerySchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await listingService.listListings(req.query as unknown as ListListingsQuery);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /listings
   * Creates a listing for the caller, from JSON or multipart with `photos` parts.
   */
  router.post(
    "/",
    authMiddleware,
    listingCreateLimiter,
    handlePhotoMulter,
    validateRequest({ body: createListingSchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      const sellerAddress = req.user?.walletAddress;
      if (!sellerAddress) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      try {
        const photos = (req.files as Express.Multer.File[] | undefined) ?? [];
        res.status(201).json(await listingService.createListing(sellerAddress, req.body, photos));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
