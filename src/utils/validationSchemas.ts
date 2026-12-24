import { z } from 'zod';

const timeHHmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be in HH:mm 24-hour format');

export const dateYYYYMMDD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const strongPassword = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter')
  .regex(/\d/, 'Password must contain at least one number');

const normalizedEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email('Valid email address is required')
  .max(254);

const timezoneSchema = z
  .string()
  .min(1)
  .refine((tz) => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Invalid IANA timezone');

// Public self-registration is strictly patient-only. Doctors are provisioned by admins.
export const RegisterSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: normalizedEmail,
  password: strongPassword,
  timezone: timezoneSchema.optional(),
});

export const LoginSchema = z.object({
  email: normalizedEmail,
  password: z.string().min(1, 'Password is required').max(72),
});

export const DemoLoginSchema = z.object({
  role: z.enum(['patient', 'doctor', 'admin']),
});

export const RefreshTokenSchema = z
  .object({
    refreshToken: z.string().min(1).optional(),
  })
  .optional()
  .default({});

export const UuidParamSchema = z.object({
  id: z.string().uuid('Invalid resource ID format'),
});

export const DateQuerySchema = z.object({
  date: dateYYYYMMDD.optional(),
});

export const RequiredDateQuerySchema = z.object({
  date: dateYYYYMMDD,
});

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const DoctorListQuerySchema = z.object({
  specialisation: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const WorkingHoursSchema = z
  .object({
    start: timeHHmm.default('09:00'),
    end: timeHHmm.default('17:00'),
  })
  .refine((wh) => wh.end > wh.start, {
    message: 'Working hours end must be after start',
  });

export const CreateDoctorSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: normalizedEmail,
  password: strongPassword,
  specialisation: z.string().trim().min(2).max(120),
  slot_duration_min: z.coerce.number().int().min(10).max(120).optional().default(30),
  working_hours: WorkingHoursSchema.optional().default({ start: '09:00', end: '17:00' }),
  timezone: timezoneSchema.optional(),
  break_start: timeHHmm.nullable().optional(),
  break_end: timeHHmm.nullable().optional(),
});

export const UpdateDoctorSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  specialisation: z.string().trim().min(2).max(120).optional(),
  slot_duration_min: z.coerce.number().int().min(10).max(120).optional(),
  working_hours: WorkingHoursSchema.optional(),
  timezone: timezoneSchema.optional(),
  break_start: timeHHmm.nullable().optional(),
  break_end: timeHHmm.nullable().optional(),
  is_active: z.boolean().optional(),
});

export const ToggleDoctorStatusSchema = z.object({
  is_active: z.boolean(),
});

export const DoctorLeaveSchema = z.object({
  date: dateYYYYMMDD,
  reason: z.string().trim().max(300).optional(),
});

export const HoldSlotSchema = z.object({
  doctorId: z.string().uuid('Invalid doctor ID'),
  slotStart: z.string().datetime({ offset: true }),
});

export const CancelAppointmentSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional()
  .default({});

export const WaitlistJoinSchema = z.object({
  preferred_date: dateYYYYMMDD,
});

export const SubmitSymptomsSchema = z.object({
  symptoms: z.string().trim().min(5, 'Please describe symptoms (min 5 chars)').max(2000),
});

export const PrescriptionItemSchema = z.object({
  medicine: z.string().trim().min(1).max(120),
  dosage: z.string().trim().min(1).max(80),
  frequency: z
    .enum(['once', 'daily', 'twice_daily', 'three_times_daily', 'weekly', 'as_needed'])
    .default('daily'),
  duration: z.string().trim().min(1).max(80),
});

export const SubmitNotesSchema = z.object({
  doctor_notes: z.string().trim().min(5, 'Notes must be at least 5 characters').max(5000),
  prescription: z.array(PrescriptionItemSchema).max(20).optional(),
  vitals: z
    .object({
      bp: z.string().trim().max(24).optional(),
      pulse: z.string().trim().max(16).optional(),
      temp: z.string().trim().max(16).optional(),
      spo2: z.string().trim().max(16).optional(),
    })
    .optional(),
  diagnosis_tags: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  edited_ai_summary: z.string().trim().max(2000).optional(),
});

export const PatientProfileSchema = z.object({
  allergies: z.array(z.string().trim().min(1).max(60)).max(20),
  conditions: z.array(z.string().trim().min(1).max(60)).max(20),
});

export const AppointmentFeedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  feedback: z.string().trim().max(500).optional(),
});

export const SuperAdminVerifySchema = z.object({
  key: z.string().min(1, 'Access key is required').max(256),
});

export const SystemConfigUpdateSchema = z.object({
  hold_ttl_minutes: z.coerce.number().int().min(1).max(60).optional(),
  default_slot_duration_min: z.coerce.number().int().min(10).max(120).optional(),
  min_lead_minutes: z.coerce.number().int().min(0).max(1440).optional(),
  max_booking_horizon_days: z.coerce.number().int().min(1).max(365).optional(),
  cancellation_cutoff_minutes: z.coerce.number().int().min(0).max(1440).optional(),
  max_active_holds_per_patient: z.coerce.number().int().min(1).max(10).optional(),
  waitlist_claim_minutes: z.coerce.number().int().min(5).max(120).optional(),
  max_retry_attempts: z.coerce.number().int().min(1).max(10).optional(),
  system_maintenance_mode: z.boolean().optional(),
  announcement_text: z.string().trim().max(300).nullable().optional(),
});

export const AuditLogQuerySchema = z.object({
  query: z.string().trim().max(200).optional(),
  action: z.string().trim().max(100).optional(),
  actor: z.string().trim().max(120).optional(),
  role: z.enum(['patient', 'doctor', 'admin', 'superadmin', 'system']).optional(),
  startDate: dateYYYYMMDD.optional(),
  endDate: dateYYYYMMDD.optional(),
  sort: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(15),
  exportFormat: z.enum(['csv']).optional(),
});

export const BulkDoctorStatusSchema = z.object({
  doctorIds: z.array(z.string().uuid()).min(1).max(50),
  is_active: z.boolean(),
});

export const UpdateUserRoleSchema = z.object({
  role: z.enum(['patient', 'doctor', 'admin']),
});

export const UpdateUserStatusSchema = z.object({
  suspended: z.boolean(),
});
