// Leave requests: pure helpers, no I/O (tested in attendance.test.ts).

import type { LeaveRequest, LeaveType } from '../../shared/types';
import { addDays, daysBetween, isDateStr } from './time';
import { HttpError, str } from './util';

export const LEAVE_TYPES: LeaveType[] = ['sick', 'dayoff'];
export const LEAVE_MAX_DAYS = 30; // per request
export const SICK_BACKDATE_DAYS = 30; // sick leave is often filed after the fact
export const LEAVE_AHEAD_DAYS = 180;

/** Still counts for something: waiting for the owner, or approved. */
export const isOpenLeave = (l: LeaveRequest) => l.status === 'pending' || l.status === 'approved';

export const overlaps = (l: Pick<LeaveRequest, 'from' | 'to'>, from: string, to: string) => l.from <= to && l.to >= from;

/** The approved leave covering this person on this date, if any. */
export function approvedLeaveOn(leaves: LeaveRequest[], staffId: string, date: string): LeaveRequest | null {
  return leaves.find((l) => l.status === 'approved' && l.staffId === staffId && l.from <= date && l.to >= date) ?? null;
}

/** Validate a new request. Throws HttpError with a Thai message the app can show as is. */
export function checkLeaveInput(
  body: { type?: unknown; from?: unknown; to?: unknown; reason?: unknown },
  today: string,
): { type: LeaveType; from: string; to: string; reason: string } {
  const type = body.type as LeaveType;
  if (!LEAVE_TYPES.includes(type)) throw new HttpError(400, 'กรุณาเลือกประเภทการลา');
  const { from, to } = body;
  if (!isDateStr(from) || !isDateStr(to) || addDays(from, 0) !== from || addDays(to, 0) !== to) {
    throw new HttpError(400, 'กรุณาเลือกวันที่');
  }
  if (to < from) throw new HttpError(400, 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม');
  if (daysBetween(from, to) + 1 > LEAVE_MAX_DAYS) throw new HttpError(400, `ขอได้ไม่เกิน ${LEAVE_MAX_DAYS} วันต่อครั้ง`);
  if (type === 'dayoff' && from < today) throw new HttpError(400, 'ขอหยุดงานย้อนหลังไม่ได้');
  if (type === 'sick' && from < addDays(today, -SICK_BACKDATE_DAYS)) {
    throw new HttpError(400, `แจ้งลาป่วยย้อนหลังได้ไม่เกิน ${SICK_BACKDATE_DAYS} วัน`);
  }
  if (from > addDays(today, LEAVE_AHEAD_DAYS)) throw new HttpError(400, `ขอล่วงหน้าได้ไม่เกิน ${LEAVE_AHEAD_DAYS} วัน`);
  return { type, from, to, reason: str(body.reason).slice(0, 300) };
}
