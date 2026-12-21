/*
  Warnings:

  - The primary key for the `CryptoPriceHistory` table will be changed. If it partially fails, the table could be left without primary key constraint.

*/
-- AlterTable
ALTER TABLE "CryptoPriceHistory" DROP CONSTRAINT "CryptoPriceHistory_pkey",
ADD CONSTRAINT "CryptoPriceHistory_pkey" PRIMARY KEY ("id", "recordedAt");
