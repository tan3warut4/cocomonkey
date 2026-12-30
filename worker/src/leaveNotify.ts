// LINE messages about leave requests: to the owners when one is sent, to the employee when it is decided.
// A message that can't be sent never fails the request itself; the app shows that it wasn't delivered.

import type { LeaveNotify, LeaveRequest, LeaveType, Staff } from '../../shared/types';
import type { Env } from './env';
import { thRange } from './handlers/broadcast';
import { pushText } from './line';
import { daysBetween } from './time';

const TIMEOUT_MS = 6000;
const LABEL: Record<LeaveType, string> = { sick: 'ลาป่วย', dayoff: 'ลาหยุด' };

const nick = (s: Staff) => s.nickname || s.name;
const when = (l: LeaveRequest) => `📅 ${thRange(l.from, l.to)} (${daysBetween(l.from, l.to) + 1} วัน)`;
const link = (label: string, liffId?: string) => (liffId ? ['', `${label}: https://liff.line.me/${liffId}?tab=leave`] : []);

export function newLeaveMessage(l: LeaveRequest, who: Staff, liffId?: string): string {
  return [
    '📝 คำขอลาใหม่ รออนุมัติ',
    `${nick(who)} · ${LABEL[l.type]}`,
    when(l),
    ...(l.reason ? [`เหตุผล: ${l.reason}`] : []),
    ...link('อนุมัติ/ไม่อนุมัติ', liffId),
  ].join('\n');
}

export function decidedLeaveMessage(l: LeaveRequest, wasApproved: boolean, liffId?: string): string {
  const head =
    l.status === 'approved'
      ? `✅ อนุมัติ${LABEL[l.type]}แล้ว`
      : wasApproved
        ? `⚠️ ${LABEL[l.type]}ที่เคยอนุมัติถูกยกเลิก`
        : `❌ ไม่อนุมัติ${LABEL[l.type]}`;
  return [head, when(l), ...(l.decisionNote ? [`หมายเหตุจากร้าน: ${l.decisionNote}`] : []), ...link('ดูรายละเอียด', liffId)].join('\n');
}

async function send(env: Env, targets: Staff[], text: string): Promise<LeaveNotify | null> {
  if (!targets.length) return null;
  if (!env.LINE_MESSAGING_TOKEN) return { sent: 0, failed: targets.length, error: 'ยังไม่ได้ตั้งค่า LINE_MESSAGING_TOKEN บน Worker' };
  const errors = await Promise.all(
    targets.map(async (t) => {
      if (!t.lineUserId) return 'ยังไม่ได้เชื่อมบัญชี LINE';
      try {
        return await pushText(env, t.lineUserId, text, AbortSignal.timeout(TIMEOUT_MS));
      } catch {
        return 'เชื่อมต่อ LINE ไม่ได้';
      }
    }),
  );
  const failed = errors.filter((e): e is string => e !== null);
  if (failed.length) console.error('leave notify:', failed.join(' | '));
  return { sent: errors.length - failed.length, failed: failed.length, error: failed[0] };
}

/** Tell every active owner (except the person asking). null = nobody to tell. */
export function notifyOwners(env: Env, staff: Staff[], who: Staff, l: LeaveRequest): Promise<LeaveNotify | null> {
  const owners = staff.filter((s) => s.role === 'owner' && s.status === 'active' && s.id !== who.id && s.lineUserId);
  return send(env, owners, newLeaveMessage(l, who, env.LIFF_ID));
}

/** Tell the employee, unless they decided it themselves. null = nobody to tell. */
export function notifyEmployee(env: Env, staff: Staff[], decider: Staff, l: LeaveRequest, wasApproved: boolean): Promise<LeaveNotify | null> {
  const who = staff.filter((s) => s.id === l.staffId && s.status === 'active' && s.id !== decider.id);
  return send(env, who, decidedLeaveMessage(l, wasApproved, env.LIFF_ID));
}
