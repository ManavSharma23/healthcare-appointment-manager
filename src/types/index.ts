export type UserRole = 'patient' | 'doctor' | 'admin';

export interface JwtPayload {
  userId: string;
  email: string;
  role: UserRole;
  scope?: 'access' | 'superadmin';
  jti?: string;
}

export interface RefreshJwtPayload {
  userId: string;
  familyId: string;
  jti: string;
  tokenType: 'refresh';
}

export interface WorkingHours {
  start: string; // HH:mm
  end: string; // HH:mm
}

export interface PrescriptionItem {
  medicine: string;
  dosage: string;
  frequency: 'once' | 'daily' | 'twice_daily' | 'three_times_daily' | 'weekly' | 'as_needed';
  duration: string;
}

export interface PreVisitAiSummary {
  urgency: 'Low' | 'Medium' | 'High';
  chief_complaint: string;
  questions: string[];
  disclaimer: string;
}

export interface PostVisitAiSummary {
  patient_summary: string;
  medication_schedule: PrescriptionItem[];
  follow_up_steps: string[];
  disclaimer: string;
}
