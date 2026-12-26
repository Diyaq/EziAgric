import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";

export interface CommodityCategoryNode {
  id: number;
  name: string;
  slug: string;
  children: CommodityCategoryNode[];
}

interface CategoryRow {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
}

type CategoryDatabase = Pick<PrismaClient, "commodityCategory">;

export class CommodityCategoryService {
  constructor(private readonly prisma: CategoryDatabase = defaultPrisma) {}

  private async loadAll(): Promise<CategoryRow[]> {
    return this.prisma.commodityCategory.findMany({
      select: { id: true, name: true, slug: true, parentId: true },
      orderBy: { name: "asc" },
    });
  }

  /** The full taxonomy as a tree of top-level categories. */
  async getTree(): Promise<CommodityCategoryNode[]> {
    const rows = await this.loadAll();
    const nodes = new Map<number, CommodityCategoryNode>(
      rows.map(({ id, name, slug }) => [id, { id, name, slug, children: [] }]),
    );

    const roots: CommodityCategoryNode[] = [];
    for (const row of rows) {
      const node = nodes.get(row.id)!;
      const parent = row.parentId === null ? undefined : nodes.get(row.parentId);
      (parent ? parent.children : roots).push(node);
    }
    return roots;
  }

  async exists(id: number): Promise<boolean> {
    const category = await this.prisma.commodityCategory.findUnique({
      where: { id },
      select: { id: true },
    });
    return category !== null;
  }

  /** The category id plus every id below it, so a parent filter covers its children. */
  async getSubtreeIds(id: number): Promise<number[]> {
    const rows = await this.loadAll();
    const ids = new Set([id]);
    // Set iteration also visits ids added while iterating, which walks the tree.
    for (const current of ids) {
      for (const row of rows) {
        if (row.parentId === current) ids.add(row.id);
      }
    }
    return [...ids];
  }
}
