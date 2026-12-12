-- Add an optional notification source.
-- Existing notifications remain compatible.

ALTER TABLE "Notification"
ADD COLUMN "source" TEXT;