-- DropIndex
DROP INDEX "FundTransaction_customerId_idx";

-- CreateIndex
CREATE INDEX "FundTransaction_customerId_createdAt_id_idx" ON "FundTransaction"("customerId", "createdAt", "id");
