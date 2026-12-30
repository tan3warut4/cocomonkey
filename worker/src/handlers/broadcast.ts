import type {
  BroadcastRecipient,
  BroadcastRequest,
  BroadcastResponse,
  BroadcastResult,
  Shift,
  ShiftType,
  Staff,
  Store,
} from '../../../shared/types';
import { type Ctx, readJson, requireOwner, requireUser } from '../ctx';
import { load } from '../data';
import type { Env } from '../env';
import { approvedLeaveOn } from '../leave';
import { daysBetween, isDateStr } from '../time';
import { HttpError, str } from '../util';

const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function parts(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** "2026-11-23" -> "จ. 23 พ.ย." */
export function thDay(date: string): string {
  const p = parts(date);
  return `${TH_DAYS[p.dow]} ${p.d} ${TH_MONTHS[p.m - 1]}`;
}

/** "23–29 พ.ย. 2569" or "30 พ.ย. – 6 ธ.ค. 2569" (Buddhist year) */
export function thRange(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  const year = b.y + 543;
  if (from === to) return `${thDay(from)} ${year}`;
  if (a.m === b.m && a.y === b.y) return `${a.d}–${b.d} ${TH_MONTHS[b.m - 1]} ${year}`;
  return `${a.d} ${TH_MONTHS[a.m - 1]} – ${b.d} ${TH_MONTHS[b.m - 1]} ${year}`;
}

/** The personal message for one staff member (owner's note is appended separately). */
export function shiftMessage(
  person: Staff,
  shifts: Shift[],
  from: string,
  to: string,
  stores: Map<string, Store>,
  types: Map<string, ShiftType>,
  liffId?: string,
): string {
  const name = person.nickname || person.name;
  const lines = [`สวัสดี ${name} 👋`, `📅 ตารางกะของคุณ ${thRange(from, to)}`, ''];
  const sorted = [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  for (const s of sorted) {
    const t = types.get(s.shiftTypeId);
    const store = stores.get(s.storeId)?.name ?? s.storeId;
    const extra = [t ? `กะ${t.name}` : '', s.breakMin ? `พัก ${s.breakMin} นาที` : ''].filter(Boolean).join(' · ');
    lines.push(`• ${thDay(s.date)}  ${s.start}–${s.end} น.`);
    lines.push(`   ${store}${extra ? ` (${extra})` : ''}`);
  }
  lines.push('', `รวม ${sorted.length} กะ · วันที่ไม่มีในรายการคือวันหยุด`);
  if (liffId) lines.push(`ดูกะ/ลงเวลา: https://liff.line.me/${liffId}`);
  return lines.join('\n');
}

export const withNote = (text: string, note?: string) => (note ? `${text}\n\n📝 ${note}` : text);

async function lineApi<T>(env: Env, path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T }> {
  const res = await fetch(`https://api.line.me${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.LINE_MESSAGING_TOKEN}`,
      'content-type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text };
  }
  return { ok: res.ok, status: res.status, body: body as T };
}

async function getQuota(env: Env): Promise<BroadcastResponse['quota']> {
  try {
    const [q, u] = await Promise.all([
      lineApi<{ type?: string; value?: number }>(env, '/v2/bot/message/quota'),
      lineApi<{ totalUsage?: number }>(env, '/v2/bot/message/quota/consumption'),
    ]);
    if (!q.ok || !u.ok) return null;
    return { limit: q.body.type === 'limited' ? (q.body.value ?? null) : null, used: u.body.totalUsage ?? 0 };
  } catch {
    return null;
  }
}

function pushError(status: number, message: string): string {
  if (status === 401) return 'LINE token ไม่ถูกต้อง (ตรวจ LINE_MESSAGING_TOKEN)';
  if (status === 429) return 'โควตาข้อความ LINE เดือนนี้หมดแล้ว หรือส่งถี่เกินไป';
  if (status === 400 && /to/i.test(message)) return 'ส่งไม่ได้: พนักงานยังไม่ได้เพิ่มเพื่อน OA หรือ OA อยู่คนละ provider กับแอป';
  if (status === 403) return 'OA ไม่มีสิทธิ์ส่งข้อความนี้ (ตรวจแพ็กเกจ OA)';
  return `LINE ตอบกลับ ${status}: ${message.slice(0, 120)}`;
}

/**
 * POST /api/admin/broadcast
 * Sends each staff member a LINE message listing their own shifts in [from, to].
 * With dryRun: returns the messages and quota without sending anything.
 */
export async function broadcast(c: Ctx): Promise<BroadcastResponse> {
  const body = await readJson<BroadcastRequest>(c.req);
  const { from, to } = body;
  if (!isDateStr(from) || !isDateStr(to) || to < from || daysBetween(from, to) > 31) {
    throw new HttpError(400, 'ช่วงวันที่ไม่ถูกต้อง');
  }
  const note = str(body.note).slice(0, 300);

  const d = await load(c.sheets, { staff: true, stores: true, shiftTypes: true, shifts: true, leaves: true });
  requireOwner(d, requireUser(c));
  const stores = new Map(d.stores.map((s) => [s.id, s]));
  const types = new Map(d.shiftTypes.map((t) => [t.id, t]));

  const recipients: BroadcastRecipient[] = [];
  for (const person of d.staff) {
    if (person.status !== 'active') continue;
    const shifts = d.shifts.filter(
      (s) => s.staffId === person.id && s.date >= from && s.date <= to && !approvedLeaveOn(d.leaves, person.id, s.date),
    );
    if (!shifts.length) continue;
    recipients.push({
      staffId: person.id,
      name: person.nickname || person.name,
      linked: !!person.lineUserId,
      shiftCount: shifts.length,
      text: shiftMessage(person, shifts, from, to, stores, types, c.env.LIFF_ID),
    });
  }

  const tokenSet = !!c.env.LINE_MESSAGING_TOKEN;
  const quota = tokenSet ? await getQuota(c.env) : null;
  if (body.dryRun) return { tokenSet, quota, recipients };

  if (!tokenSet) {
    throw new HttpError(400, 'ยังไม่ได้ตั้งค่า LINE_MESSAGING_TOKEN บน Worker — ดูวิธีตั้งค่าในคู่มือ');
  }
  const wanted = body.staffIds?.length ? new Set(body.staffIds) : null;
  const targets = recipients.filter((r) => r.linked && (!wanted || wanted.has(r.staffId)));
  if (!targets.length) throw new HttpError(400, 'ไม่มีพนักงานที่ส่งได้ในช่วงนี้');
  if (quota?.limit != null && quota.used + targets.length > quota.limit) {
    throw new HttpError(429, `โควตาข้อความ LINE ไม่พอ (ใช้ไป ${quota.used}/${quota.limit} ต้องใช้อีก ${targets.length})`);
  }

  const lineIdOf = new Map(d.staff.map((s) => [s.id, s.lineUserId]));
  const results: BroadcastResult[] = [];
  for (const r of targets) {
    const res = await lineApi<{ message?: string }>(c.env, '/v2/bot/message/push', {
      method: 'POST',
      // LINE drops a duplicate if this exact request is retried with the same key
      headers: { 'x-line-retry-key': crypto.randomUUID() },
      body: JSON.stringify({ to: lineIdOf.get(r.staffId), messages: [{ type: 'text', text: withNote(r.text, note) }] }),
    });
    results.push(res.ok ? { staffId: r.staffId, ok: true } : { staffId: r.staffId, ok: false, error: pushError(res.status, res.body.message ?? '') });
  }
  return { tokenSet, quota: await getQuota(c.env), recipients, results };
}
