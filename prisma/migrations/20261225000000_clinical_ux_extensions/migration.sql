-- Add patient allergies/conditions, visit ratings, vitals, diagnosis tags, notification read_at, and clinic announcement
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "allergies" JSONB,
  ADD COLUMN IF NOT EXISTS "conditions" JSONB;

ALTER TABLE "Appointment"
  ADD COLUMN IF NOT EXISTS "rating" INTEGER,
  ADD COLUMN IF NOT EXISTS "feedback" TEXT;

ALTER TABLE "VisitNote"
  ADD COLUMN IF NOT EXISTS "vitals" JSONB,
  ADD COLUMN IF NOT EXISTS "diagnosis_tags" JSONB;

ALTER TABLE "Notification"
  ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3);

ALTER TABLE "SystemConfig"
  ADD COLUMN IF NOT EXISTS "announcement_text" TEXT;
