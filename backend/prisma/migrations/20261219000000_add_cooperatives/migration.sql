-- Cooperatives and their members, including each member's role and join date.

-- CreateEnum
CREATE TYPE "CooperativeRole" AS ENUM ('OWNER', 'MANAGER', 'MEMBER');

-- CreateTable
CREATE TABLE "Cooperative" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cooperative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CooperativeMember" (
    "id" SERIAL NOT NULL,
    "cooperativeId" TEXT NOT NULL,
    "walletAddress" VARCHAR(255) NOT NULL,
    "role" "CooperativeRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CooperativeMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CooperativeMember_cooperativeId_walletAddress_key" ON "CooperativeMember"("cooperativeId", "walletAddress");

-- CreateIndex
CREATE INDEX "CooperativeMember_cooperativeId_id_idx" ON "CooperativeMember"("cooperativeId", "id");

-- CreateIndex
CREATE INDEX "CooperativeMember_walletAddress_idx" ON "CooperativeMember"("walletAddress");

-- AddForeignKey
ALTER TABLE "CooperativeMember" ADD CONSTRAINT "CooperativeMember_cooperativeId_fkey"
  FOREIGN KEY ("cooperativeId") REFERENCES "Cooperative"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CooperativeMember" ADD CONSTRAINT "CooperativeMember_walletAddress_fkey"
  FOREIGN KEY ("walletAddress") REFERENCES "User"("walletAddress") ON DELETE CASCADE ON UPDATE CASCADE;
