import type {
  AdminLeavesResponse,
  LeaveCreateRequest,
  LeaveCreateResponse,
  LeaveDecisionRequest,
  LeaveRequest,
  MyLeavesResponse,
} from '../../../shared/types';
import { type Ctx, displayName, readJson, requireActive, requireOwner, requireUser } from '../ctx';
import { type Loaded, appendRows, load, writeRow } from '../data';
import { checkLeaveInput, isOpenLeave, overlaps } from '../leave';
import { notifyEmployee, notifyOwners } from '../leaveNotify';
import { SHEET, leaveToRec, toRow } from '../schema';
import type { Sheets } from '../sheets';
import { bkkDate, bkkIso } from '../time';
import { HttpError, newId, str } from '../util';

const HISTORY_LIMIT = 100;

const newestFirst = (a: LeaveRequest, b: LeaveRequest) => b.from.localeCompare(a.from) || b.createdAt.localeCompare(a.createdAt);

async function saveLeave(sheets: Sheets, d: Loaded, next: LeaveRequest): Promise<void> {
  const who = d.staff.find((s) => s.id === next.staffId);
  await writeRow(
    sheets,
    SHEET.leaves,
    d.tables[SHEET.leaves]!,
    d.rowOf.leaves.get(next.id)!,
    leaveToRec(next, who ? displayName(who) : next.staffId),
    d.recOf.leaves.get(next.id),
  );
}

// ---------- Everyone (own requests) ----------

/** GET /api/leaves */
export async function myLeaves(c: Ctx): Promise<MyLeavesResponse> {
  const user = requireUser(c);
  const d = await load(c.sheets, { staff: true, leaves: true });
  const me = requireActive(d, user);
  return { leaves: d.leaves.filter((l) => l.staffId === me.id).sort(newestFirst).slice(0, HISTORY_LIMIT) };
}

/** POST /api/leaves { type, from, to, reason } — always starts as "pending"; the owners get a LINE message. */
export async function createLeave(c: Ctx): Promise<LeaveCreateResponse> {
  const user = requireUser(c);
  const body = await readJson<LeaveCreateRequest>(c.req);
  const nowMs = Date.now();
  const input = checkLeaveInput(body, bkkDate(nowMs));

  const d = await load(c.sheets, { staff: true, leaves: true });
  const me = requireActive(d, user);
  if (d.leaves.some((l) => l.staffId === me.id && isOpenLeave(l) && overlaps(l, input.from, input.to))) {
    throw new HttpError(409, 'คุณมีคำขอในช่วงวันนี้อยู่แล้ว');
  }

  const leave: LeaveRequest = {
    id: newId('LV'),
    staffId: me.id,
    ...input,
    status: 'pending',
    createdAt: bkkIso(nowMs),
    decidedBy: '',
    decidedAt: '',
    decisionNote: '',
  };
  const headers = d.tables[SHEET.leaves]!.headers;
  await appendRows(c.sheets, SHEET.leaves, headers, [toRow(leaveToRec(leave, displayName(me)), headers)]);
  return { leave, notify: await notifyOwners(c.env, d.staff, me, leave) };
}

/** POST /api/leaves/:id/cancel — own request, only while it is still pending. */
export async function cancelLeave(c: Ctx): Promise<{ leave: LeaveRequest }> {
  const user = requireUser(c);
  const d = await load(c.sheets, { staff: true, leaves: true });
  const me = requireActive(d, user);
  const leave = d.leaves.find((l) => l.id === c.params.id && l.staffId === me.id);
  if (!leave) throw new HttpError(404, 'ไม่พบคำขอ');
  if (leave.status !== 'pending') throw new HttpError(409, 'คำขอนี้ได้รับการพิจารณาแล้ว กรุณาติดต่อเจ้าของร้าน');
  const next: LeaveRequest = { ...leave, status: 'cancelled' };
  await saveLeave(c.sheets, d, next);
  return { leave: next };
}

// ---------- Owner ----------

function adminView(d: Loaded): AdminLeavesResponse {
  const leaves = [...d.leaves].sort(newestFirst);
  const pending = leaves.filter((l) => l.status === 'pending');
  return {
    staff: d.staff,
    shiftTypes: d.shiftTypes,
    // Pending ones are never cut off, however long the history gets
    leaves: [...pending, ...leaves.filter((l) => l.status !== 'pending').slice(0, HISTORY_LIMIT)],
    pendingShifts: d.shifts.filter((s) => pending.some((l) => l.staffId === s.staffId && overlaps(l, s.date, s.date))),
  };
}

/** GET /api/admin/leaves */
export async function listLeaves(c: Ctx): Promise<AdminLeavesResponse> {
  const d = await load(c.sheets, { staff: true, shiftTypes: true, shifts: true, leaves: true });
  requireOwner(d, requireUser(c));
  return adminView(d);
}

/**
 * POST /api/admin/leaves/:id { status, note }
 * pending -> approved | rejected, and approved -> rejected (taking an approval back).
 * Scheduled shifts are left in the sheet: approved leave takes priority over them everywhere,
 * so taking an approval back brings the shift back too. The employee gets a LINE message.
 */
export async function decideLeave(c: Ctx): Promise<AdminLeavesResponse> {
  const user = requireUser(c);
  const body = await readJson<LeaveDecisionRequest>(c.req);
  if (body.status !== 'approved' && body.status !== 'rejected') throw new HttpError(400, 'สถานะไม่ถูกต้อง');

  const d = await load(c.sheets, { staff: true, shiftTypes: true, shifts: true, leaves: true });
  const owner = requireOwner(d, user);
  const leave = d.leaves.find((l) => l.id === c.params.id);
  if (!leave) throw new HttpError(404, 'ไม่พบคำขอ');
  const allowed = leave.status === 'pending' || (leave.status === 'approved' && body.status === 'rejected');
  if (!allowed) {
    throw new HttpError(409, leave.status === 'cancelled' ? 'พนักงานยกเลิกคำขอนี้ไปแล้ว' : 'คำขอนี้ได้รับการพิจารณาไปแล้ว');
  }

  const next: LeaveRequest = {
    ...leave,
    status: body.status,
    decidedBy: displayName(owner),
    decidedAt: bkkIso(Date.now()),
    decisionNote: str(body.note).slice(0, 200),
  };
  await saveLeave(c.sheets, d, next);
  const notify = await notifyEmployee(c.env, d.staff, owner, next, leave.status === 'approved');
  return { ...adminView({ ...d, leaves: d.leaves.map((l) => (l.id === next.id ? next : l)) }), notify };
}
