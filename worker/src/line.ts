// LINE Messaging API client (staff OA). Needs the LINE_MESSAGING_TOKEN secret.

import type { Env } from './env';

export async function lineApi<T>(env: Env, path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T }> {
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

export function pushError(status: number, message: string): string {
  if (status === 401) return 'LINE token ไม่ถูกต้อง (ตรวจ LINE_MESSAGING_TOKEN)';
  if (status === 429) return 'โควตาข้อความ LINE เดือนนี้หมดแล้ว หรือส่งถี่เกินไป';
  if (status === 400 && /to/i.test(message)) return 'ส่งไม่ได้: พนักงานยังไม่ได้เพิ่มเพื่อน OA หรือ OA อยู่คนละ provider กับแอป';
  if (status === 403) return 'OA ไม่มีสิทธิ์ส่งข้อความนี้ (ตรวจแพ็กเกจ OA)';
  return `LINE ตอบกลับ ${status}: ${message.slice(0, 120)}`;
}

/** Push one text message. Returns an error text, or null when LINE accepted it. */
export async function pushText(env: Env, to: string, text: string, signal?: AbortSignal): Promise<string | null> {
  const res = await lineApi<{ message?: string }>(env, '/v2/bot/message/push', {
    method: 'POST',
    // LINE drops a duplicate if this exact request is retried with the same key
    headers: { 'x-line-retry-key': crypto.randomUUID() },
    body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
    signal,
  });
  return res.ok ? null : pushError(res.status, res.body.message ?? '');
}
