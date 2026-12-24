import { prisma } from '../db/prisma';

export interface EffectiveSystemConfig {
  hold_ttl_minutes: number;
  default_slot_duration_min: number;
  min_lead_minutes: number;
  max_booking_horizon_days: number;
  cancellation_cutoff_minutes: number;
  max_active_holds_per_patient: number;
  waitlist_claim_minutes: number;
  max_retry_attempts: number;
  system_maintenance_mode: boolean;
  announcement_text: string | null;
}

const DEFAULT_CONFIG: EffectiveSystemConfig = {
  hold_ttl_minutes: 5,
  default_slot_duration_min: 30,
  min_lead_minutes: 30,
  max_booking_horizon_days: 60,
  cancellation_cutoff_minutes: 120,
  max_active_holds_per_patient: 2,
  waitlist_claim_minutes: 15,
  max_retry_attempts: 3,
  system_maintenance_mode: false,
  announcement_text: null,
};

const CACHE_TTL_MS = 10_000;
let cached: { value: EffectiveSystemConfig; expiresAt: number } | null = null;

export function invalidateSystemConfigCache() {
  cached = null;
}

export async function getSystemConfig(): Promise<EffectiveSystemConfig> {
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const row = await prisma.systemConfig.upsert({
    where: { id: 1 },
    create: { id: 1, ...DEFAULT_CONFIG },
    update: {},
  });

  const value: EffectiveSystemConfig = {
    hold_ttl_minutes: row.hold_ttl_minutes,
    default_slot_duration_min: row.default_slot_duration_min,
    min_lead_minutes: row.min_lead_minutes,
    max_booking_horizon_days: row.max_booking_horizon_days,
    cancellation_cutoff_minutes: row.cancellation_cutoff_minutes,
    max_active_holds_per_patient: row.max_active_holds_per_patient,
    waitlist_claim_minutes: row.waitlist_claim_minutes,
    max_retry_attempts: row.max_retry_attempts,
    system_maintenance_mode: row.system_maintenance_mode,
    announcement_text: row.announcement_text,
  };

  cached = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

export async function updateSystemConfigInDb(patch: Partial<EffectiveSystemConfig>) {
  const row = await prisma.systemConfig.upsert({
    where: { id: 1 },
    create: { id: 1, ...DEFAULT_CONFIG, ...patch },
    update: patch,
  });
  invalidateSystemConfigCache();
  return row;
}
