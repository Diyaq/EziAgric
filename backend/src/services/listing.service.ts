import { ListingStatus, Prisma, PrismaClient } from "@prisma/client";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { prisma as defaultPrisma } from "../lib/db";
import { CommodityCategoryService } from "./commodityCategory.service";
import { InvalidImageError, IPFSService } from "./ipfs.service";
import type { CreateListingInput, ListListingsQuery } from "../schemas/listing.schemas";

type ListingDatabase = Pick<PrismaClient, "listing" | "commodityCategory">;

export interface ListingPhotoUpload {
  buffer: Buffer;
  originalname: string;
}

export class ListingService {
  private readonly categories: CommodityCategoryService;
  private readonly ipfs: IPFSService;

  constructor(
    private readonly prisma: ListingDatabase = defaultPrisma,
    ipfs?: IPFSService,
  ) {
    this.categories = new CommodityCategoryService(prisma);
    this.ipfs = ipfs ?? new IPFSService();
  }

  async createListing(
    sellerAddress: string,
    input: CreateListingInput,
    photos: ListingPhotoUpload[] = [],
  ) {
    if (input.categoryId !== undefined && !(await this.categories.exists(input.categoryId))) {
      throw new AppError(
        ErrorCode.VALIDATION_ERROR,
        `categoryId: Unknown commodity category ${input.categoryId}`,
        400,
      );
    }

    return this.prisma.listing.create({
      data: {
        ...input,
        sellerAddress: sellerAddress.toLowerCase(),
        photos: await this.uploadPhotos(photos),
      },
    });
  }

  async listListings(query: ListListingsQuery) {
    const { page, limit, categoryId, commodity, region, q } = query;

    const where: Prisma.ListingWhereInput = {
      status: ListingStatus.ACTIVE,
      ...(categoryId !== undefined && {
        categoryId: { in: await this.categories.getSubtreeIds(categoryId) },
      }),
      ...(commodity && { commodity: { equals: commodity, mode: "insensitive" } }),
      ...(region && { region: { equals: region, mode: "insensitive" } }),
      pricePerUnit: { gte: query.minPrice, lte: query.maxPrice },
      quantity: { gte: query.minQuantity, lte: query.maxQuantity },
      ...(q && {
        OR: [
          { commodity: { contains: q, mode: "insensitive" } },
          { region: { contains: q, mode: "insensitive" } },
          { description: { contains: q, mode: "insensitive" } },
        ],
      }),
    };

    const [listings, total] = await Promise.all([
      this.prisma.listing.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.listing.count({ where }),
    ]);

    return { listings, total, page, limit };
  }

  private async uploadPhotos(photos: ListingPhotoUpload[]): Promise<string[]> {
    try {
      const uploaded = await Promise.all(
        photos.map((photo) => this.ipfs.uploadListingPhoto(photo.buffer, photo.originalname)),
      );
      return uploaded.map(({ large }) => this.ipfs.getFileUrl(large));
    } catch (error) {
      if (error instanceof InvalidImageError) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, `photos: ${error.message}`, 400);
      }
      throw error;
    }
  }
}
