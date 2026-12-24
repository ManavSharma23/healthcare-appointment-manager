-- Database-level double-booking guard: only one active (held or confirmed) appointment per doctor+slot.
-- Cancelled, completed, and no_show appointments release the slot for rebooking.
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_doc_slot"
ON "Appointment" ("doctor_id", "slot_start")
WHERE "status" IN ('held', 'confirmed');

-- Ensure slot_end is strictly after slot_start.
ALTER TABLE "Appointment"
ADD CONSTRAINT "chk_appointment_slot_order" CHECK ("slot_end" > "slot_start");

-- Ensure emails are stored lowercase at the DB layer.
ALTER TABLE "User"
ADD CONSTRAINT "chk_user_email_lowercase" CHECK ("email" = lower("email"));

-- Ensure positive slot duration.
ALTER TABLE "DoctorProfile"
ADD CONSTRAINT "chk_doctor_slot_duration_positive" CHECK ("slot_duration_min" > 0);
