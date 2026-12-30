import type { DayRecord, LeaveRequest, LeaveStatus, LeaveType } from '@shared/types';
import { addDays, fmtDate } from './format';

export const LEAVE_LABEL: Record<LeaveType, string> = { sick: 'ลาป่วย', dayoff: 'ลาหยุด' };

export const LEAVE_STATUS: Record<LeaveStatus, { label: string; tone: string }> = {
  pending: { label: 'รออนุมัติ', tone: 'amber' },
  approved: { label: 'อนุมัติแล้ว', tone: 'green' },
  rejected: { label: 'ไม่อนุมัติ', tone: 'red' },
  cancelled: { label: 'ยกเลิกแล้ว', tone: 'gray' },
};

/** The person's leave on that date; an approved one wins over a pending one. */
export function leaveOn(leaves: LeaveRequest[], staffId: string, date: string): LeaveRequest | null {
  const hits = leaves.filter((l) => l.staffId === staffId && l.from <= date && l.to >= date);
  return hits.find((l) => l.status === 'approved') ?? hits.find((l) => l.status === 'pending') ?? null;
}

export function leaveDays(l: Pick<LeaveRequest, 'from' | 'to'>): number {
  let n = 1;
  for (let d = l.from; d < l.to && n < 400; d = addDays(d, 1)) n++;
  return n;
}

/** "จ. 4 ม.ค." or "จ. 4 ม.ค. – พ. 6 ม.ค. (3 วัน)" */
export const fmtLeaveRange = (l: Pick<LeaveRequest, 'from' | 'to'>) =>
  l.from === l.to ? `${fmtDate(l.from)} (1 วัน)` : `${fmtDate(l.from)} – ${fmtDate(l.to)} (${leaveDays(l)} วัน)`;

export const isLeaveDay = (d: DayRecord) => d.flags.includes('leave_sick') || d.flags.includes('leave_dayoff');
