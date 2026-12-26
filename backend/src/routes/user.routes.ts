import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware";
import { getMe, updateMe, getUserByAddress, searchUsers } from "../controllers/user.controller";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { validateRequest } from "../middleware/validateRequest";
import { searchUsersQuerySchema } from "../validators/user.validators";

const limiter = createWalletRateLimiter(RATE_LIMIT_CONFIG.user);
const searchLimiter = createWalletRateLimiter(RATE_LIMIT_CONFIG.userSearch);

const router = Router();

router.use(limiter);

router.get("/me", authMiddleware, getMe);
router.put("/me", authMiddleware, updateMe);
// Must precede /:address. The limiter runs after auth so it is keyed by wallet.
router.get(
  "/search",
  authMiddleware,
  searchLimiter,
  validateRequest({ query: searchUsersQuerySchema }),
  searchUsers,
);
router.get("/:address", getUserByAddress);

export default router;
