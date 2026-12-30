// Types shared by the Worker API and the web app (type-only imports).

export type Role = 'owner' | 'staff';
export type StaffStatus = 'pending' | 'active' | 'inactive';
export type PunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END';

export interface Store {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  active: boolean;
}

export interface Staff {
  id: string;
  lineUserId: string;
  lineName: string;
  name: string;
  nickname: string;
  phone: string;
  role: Role;
  storeId: string; // home store
  status: StaffStatus;
  createdAt: string;
}

/** Shift template, e.g. "เช้า 08:30–17:30" for a store. */
export interface ShiftType {
  id: string;
  storeId: string;
  name: string;
  start: string; // HH:mm
  end: string; // HH:mm (may be <= start for overnight)
  breakMin: number;
  active: boolean;
}

/** One scheduled shift for one staff member on one date. */
export interface Shift {
  id: string;
  date: string; // YYYY-MM-DD (Bangkok)
  staffId: string;
  storeId: string;
  shiftTypeId: string;
  start: string; // HH:mm
  end: string; // HH:mm
  breakMin: number;
  note: string;
}

/** sick = ลาป่วย, dayoff = ขอหยุดงาน */
export type LeaveType = 'sick' | 'dayoff';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A full-day leave request covering from..to (inclusive). */
export interface LeaveRequest {
  id: string;
  staffId: string;
  type: LeaveType;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  reason: string;
  status: LeaveStatus;
  createdAt: string;
  decidedBy: string; // name of the owner who approved/rejected
  decidedAt: string;
  decisionNote: string;
}

export interface Punch {
  id: string;
  ms: number; // epoch ms
  ts: string; // ISO with +07:00
  date: string; // YYYY-MM-DD (Bangkok)
  time: string; // HH:mm:ss (Bangkok)
  staffId: string;
  storeId: string;
  type: PunchType;
  lat: number;
  lng: number;
  accuracyM: number;
  distanceM: number;
}

export interface Settings {
  lateGraceMin: number; // late only if later than start + grace
  otMinMin: number; // minimum minutes after shift end to count OT
  otRoundMin: number; // OT rounded down to this block
  maxAccuracyM: number; // reject punches with worse GPS accuracy
}

export type DayFlag =
  | 'late'
  | 'early_leave'
  | 'absent'
  | 'missing_out'
  | 'missing_in'
  | 'unscheduled'
  | 'upcoming'
  | 'not_in_yet'
  | 'in_progress'
  | 'on_break'
  | 'over_break'
  | 'leave_sick'
  | 'leave_dayoff'
  | 'ot';

export interface DayRecord {
  date: string;
  staffId: string;
  storeId: string;
  shiftId?: string;
  shiftName?: string;
  schedStart?: string;
  schedEnd?: string;
  breakMin?: number; // scheduled break
  breakTakenMin?: number; // break actually clocked (only when break punches exist)
  overBreakMin: number;
  inTs?: string;
  outTs?: string;
  inStoreId?: string;
  lateMin: number;
  earlyLeaveMin: number;
  regularMin: number;
  otMin: number;
  unscheduledMin: number;
  flags: DayFlag[];
}

export interface StaffSummary {
  staffId: string;
  name: string;
  scheduled: number;
  attended: number;
  absent: number;
  lateCount: number;
  lateMin: number;
  earlyLeaveMin: number;
  regularMin: number;
  otMin: number;
  unscheduledMin: number;
  missingPunch: number;
  overBreakCount: number;
  overBreakMin: number;
  leaveSickDays: number; // approved leave days not worked
  leaveDayoffDays: number;
}

// ---------- API payloads ----------

/** A staff row the owner created that no LINE account has claimed yet. */
export interface ClaimableStaff {
  id: string;
  name: string;
  nickname: string;
  storeId: string;
}

export interface MeResponse {
  me: Staff | null;
  claimable: ClaimableStaff[]; // only when me is null
  lineName: string;
  stores: Store[];
  shiftTypes: ShiftType[];
  settings: Settings;
  openPunch: Punch | null; // the IN of the current work session
  sessionPunches: Punch[]; // punches after openPunch in the same session (breaks)
  todayPunches: Punch[];
  todayShifts: Shift[];
  upcomingShifts: Shift[]; // today + 13 days
  upcomingLeaves: LeaveRequest[]; // own pending/approved leave in the same 14 days
  pendingLeaveCount: number; // requests waiting for a decision (owner only, else 0)
  serverTime: string;
}

export interface LoginResponse extends MeResponse {
  token: string;
}

export interface RegisterRequest {
  claimId?: string; // id of a pre-created staff row to link to this LINE account
  name: string;
  nickname: string;
  phone: string;
  storeId: string;
  ownerCode?: string;
}

export interface PunchRequest {
  type: PunchType;
  lat?: number; // required for IN/OUT, optional for breaks
  lng?: number;
  accuracy?: number;
}

export interface PunchResponse {
  punch: Punch;
  storeName: string;
  distanceM: number;
  lateMin: number;
  otMin: number;
  shift: Shift | null;
  message: string;
}

export interface RosterResponse {
  from: string;
  to: string;
  staff: Staff[];
  stores: Store[];
  shiftTypes: ShiftType[];
  shifts: Shift[];
  leaves: LeaveRequest[]; // pending + approved, overlapping the range
}

export interface RosterCell {
  date: string;
  staffId: string;
  shiftTypeId: string | null; // null = day off
  // Optional per-person adjustment of the template's times for this day
  start?: string;
  end?: string;
  breakMin?: number;
}

export interface RosterSaveRequest {
  from: string;
  to: string;
  cells: RosterCell[];
}

export interface ReportResponse {
  month: string;
  from: string;
  to: string;
  staff: Staff[];
  stores: Store[];
  settings: Settings;
  summaries: StaffSummary[];
  days: DayRecord[];
}

export interface TodayResponse {
  date: string;
  stores: Store[];
  staff: Staff[];
  days: DayRecord[];
}

export interface MyAttendanceResponse {
  month: string;
  summary: StaffSummary;
  days: DayRecord[];
}

export interface LeaveCreateRequest {
  type: LeaveType;
  from: string;
  to: string;
  reason?: string;
}

export interface LeaveDecisionRequest {
  status: 'approved' | 'rejected';
  note?: string;
}

/** Result of the LINE message sent about a leave request. */
export interface LeaveNotify {
  sent: number;
  failed: number;
  error?: string; // why the first failed one failed
}

export interface LeaveCreateResponse {
  leave: LeaveRequest;
  notify: LeaveNotify | null; // null = no other owner to tell
}

export interface MyLeavesResponse {
  leaves: LeaveRequest[];
}

export interface AdminLeavesResponse {
  staff: Staff[];
  shiftTypes: ShiftType[];
  leaves: LeaveRequest[];
  pendingShifts: Shift[]; // shifts already scheduled on the days of pending requests
  notify?: LeaveNotify | null; // only after a decision; null = nobody to tell
}

export interface StaffUpdateRequest {
  status?: StaffStatus;
  role?: Role;
  storeId?: string;
  name?: string;
  nickname?: string;
  phone?: string;
}

export interface StoreUpdateRequest {
  lat?: number;
  lng?: number;
  radiusM?: number;
  name?: string;
}

export interface ApiErrorBody {
  error: string;
  detail?: unknown;
}

// ---------- Broadcast (LINE push of each person's shifts) ----------

export interface BroadcastRequest {
  from: string;
  to: string;
  note?: string; // optional line from the owner, appended to every message
  staffIds?: string[]; // limit who receives it (default: everyone with shifts and LINE linked)
  dryRun?: boolean; // preview only, nothing is sent
}

export interface BroadcastRecipient {
  staffId: string;
  name: string;
  linked: boolean; // has a LINE account linked
  shiftCount: number;
  text: string; // message without the owner's note
}

export interface BroadcastResult {
  staffId: string;
  ok: boolean;
  error?: string;
}

export interface BroadcastResponse {
  tokenSet: boolean; // LINE_MESSAGING_TOKEN configured on the Worker
  quota: { limit: number | null; used: number } | null; // this month's push message quota
  recipients: BroadcastRecipient[];
  results?: BroadcastResult[];
}
