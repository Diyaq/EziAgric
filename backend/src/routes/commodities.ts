import { NextFunction, Request, Response, Router } from "express";
import { CommodityCategoryService } from "../services/commodityCategory.service";

export function createCommoditiesRouter(categoryService = new CommodityCategoryService()): Router {
  const router = Router();

  /**
   * GET /commodities/categories
   * Returns the curated commodity taxonomy as a tree (Grains > Maize, ...).
   */
  router.get("/categories", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ items: await categoryService.getTree() });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
