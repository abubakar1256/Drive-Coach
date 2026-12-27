-- Existing sessions have no historical GPS measurements to reconstruct.
ALTER TABLE "HometownSession" ADD COLUMN "reportStats" JSONB;
