import type { AdminLeavesResponse, LeaveNotify, LeaveRequest, LeaveType, MeResponse } from '@shared/types';
import { useCallback, useEffect, useState } from 'react';
import { Card, ErrorBox, Spinner, Tabs } from '../components/ui';
import { api, errMsg } from '../lib/api';
import { addDays, fmtDate, staffName, todayStr } from '../lib/format';
import { LEAVE_LABEL, LEAVE_STATUS, fmtLeaveRange, leaveDays } from '../lib/leave';

type View = 'approve' | 'mine';

export default function LeavePage({
  me,
  refresh,
  onPendingCount,
}: {
  me: MeResponse;
  refresh: () => Promise<void>;
  onPendingCount: (n: number) => void;
}) {
  const isOwner = me.me!.role === 'owner';
  const [view, setView] = useState<View>(isOwner ? 'approve' : 'mine');
  const waiting = me.pendingLeaveCount ? ` (${me.pendingLeaveCount})` : '';
  return (
    <div className="stack">
      <h1 className="page-title">ลางาน</h1>
      {isOwner && (
        <Tabs<View>
          value={view}
          onChange={setView}
          options={[
            { value: 'approve', label: `คำขอของพนักงาน${waiting}` },
            { value: 'mine', label: 'การลาของฉัน' },
          ]}
        />
      )}
      {view === 'approve' && isOwner ? <ApproveLeaves onPendingCount={onPendingCount} /> : <MyLeaves refresh={refresh} />}
    </div>
  );
}

function LeaveHead({ leave, name }: { leave: LeaveRequest; name?: string }) {
  const st = LEAVE_STATUS[leave.status];
  return (
    <>
      <div className="row-between">
        <strong>{name ?? LEAVE_LABEL[leave.type]}</strong>
        <span className={`badge badge-${st.tone}`}>{st.label}</span>
      </div>
      <div>
        {name && <span className={`badge leave-badge leave-${leave.type}`}>{LEAVE_LABEL[leave.type]}</span>} {fmtLeaveRange(leave)}
      </div>
      {leave.reason && <div className="muted small leave-text">เหตุผล: {leave.reason}</div>}
      {leave.decisionNote && <div className="small leave-text">หมายเหตุจากร้าน: {leave.decisionNote}</div>}
    </>
  );
}

// ---------- Own requests ----------

function MyLeaves({ refresh }: { refresh: () => Promise<void> }) {
  const [leaves, setLeaves] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busyId, setBusyId] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setError('');
    api
      .myLeaves()
      .then((r) => alive && setLeaves(r.leaves))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [reload]);

  async function cancel(l: LeaveRequest) {
    if (!window.confirm(`ยกเลิกคำขอ${LEAVE_LABEL[l.type]} ${fmtLeaveRange(l)}?`)) return;
    setBusyId(l.id);
    setError('');
    setMsg('');
    try {
      const r = await api.cancelLeave(l.id);
      setLeaves((list) => list?.map((x) => (x.id === l.id ? r.leave : x)) ?? null);
      void refresh();
    } catch (e) {
      setError(errMsg(e));
      setReload((x) => x + 1); // it may have been decided in the meantime
    } finally {
      setBusyId('');
    }
  }

  return (
    <>
      <LeaveForm
        onCreated={(l, notify) => {
          setLeaves((list) => [l, ...(list ?? [])]);
          const told = !notify ? '' : notify.sent ? ' · แจ้งแอดมินทาง LINE แล้ว' : ' · แจ้งทาง LINE ไม่สำเร็จ กรุณาบอกแอดมินด้วยตัวเอง';
          setMsg(`ส่งคำขอแล้ว รอเจ้าของร้านอนุมัติ${told}`);
          void refresh();
        }}
        onEdit={() => setMsg('')}
      />
      {msg && (
        <div className="alert alert-green" role="status">
          {msg}
        </div>
      )}
      {error && <ErrorBox message={error} onRetry={() => setReload((x) => x + 1)} />}
      {!leaves && !error && <Spinner />}
      {leaves && (
        <Card title="คำขอของฉัน">
          {leaves.length === 0 ? (
            <p className="muted">ยังไม่มีคำขอ</p>
          ) : (
            <ul className="list">
              {leaves.map((l) => (
                <li key={l.id} className="leave-item">
                  <LeaveHead leave={l} />
                  {l.status === 'pending' && (
                    <div>
                      <button className="btn btn-ghost btn-small" disabled={busyId === l.id} onClick={() => cancel(l)}>
                        ยกเลิกคำขอ
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}

function LeaveForm({ onCreated, onEdit }: { onCreated: (l: LeaveRequest, notify: LeaveNotify | null) => void; onEdit: () => void }) {
  const today = todayStr();
  const [type, setType] = useState<LeaveType>('sick');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const minFrom = type === 'sick' ? addDays(today, -30) : today;

  function changeFrom(d: string) {
    onEdit();
    setFrom(d);
    if (d && (!to || to < d || from === to)) setTo(d); // one-day requests stay one day
  }

  function changeType(t: LeaveType) {
    onEdit();
    setType(t);
    if (t === 'dayoff' && from < today) {
      setFrom(today);
      if (to < today) setTo(today);
    }
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const r = await api.createLeave({ type, from, to, reason: reason.trim() });
      setReason('');
      setFrom(today);
      setTo(today);
      onCreated(r.leave, r.notify ?? null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const valid = !!from && !!to && to >= from;
  return (
    <Card title="ส่งคำขอใหม่">
      <div className="form">
        <div className="leave-types" role="radiogroup" aria-label="ประเภทการลา">
          {(
            [
              ['sick', '🤒 ลาป่วย'],
              ['dayoff', '🏖️ ขอหยุดงาน'],
            ] as [LeaveType, string][]
          ).map(([t, label]) => (
            <button key={t} type="button" role="radio" aria-checked={type === t} className={`opt ${type === t ? 'active' : ''}`} onClick={() => changeType(t)}>
              {label}
            </button>
          ))}
        </div>
        <div className="time-row date-row">
          <label>
            ตั้งแต่วันที่
            <input type="date" value={from} min={minFrom} onChange={(e) => changeFrom(e.target.value)} />
          </label>
          <label>
            ถึงวันที่
            <input
              type="date"
              value={to}
              min={from || minFrom}
              onChange={(e) => {
                onEdit();
                setTo(e.target.value);
              }}
            />
          </label>
        </div>
        <label>
          เหตุผล (ไม่บังคับ)
          <textarea
            value={reason}
            maxLength={300}
            rows={2}
            placeholder={type === 'sick' ? 'เช่น มีไข้ ไปหาหมอ' : 'เช่น ธุระที่บ้าน'}
            onChange={(e) => {
              onEdit();
              setReason(e.target.value);
            }}
          />
        </label>
        {error && <ErrorBox message={error} />}
        <button className="btn btn-primary" disabled={busy || !valid} onClick={submit}>
          {busy ? 'กำลังส่ง…' : valid ? `ส่งคำขอ (${leaveDays({ from, to })} วัน)` : 'เลือกวันที่ก่อน'}
        </button>
      </div>
    </Card>
  );
}

// ---------- Owner: approve / reject ----------

function ApproveLeaves({ onPendingCount }: { onPendingCount: (n: number) => void }) {
  const [data, setData] = useState<AdminLeavesResponse | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [told, setTold] = useState<{ ok: boolean; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  const apply = useCallback(
    (r: AdminLeavesResponse) => {
      setData(r);
      onPendingCount(r.leaves.filter((l) => l.status === 'pending').length);
    },
    [onPendingCount],
  );

  useEffect(() => {
    let alive = true;
    api
      .leaves()
      .then((r) => alive && apply(r))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [reload, apply]);

  async function decide(l: LeaveRequest, status: 'approved' | 'rejected', text = '') {
    setBusyId(l.id);
    setError('');
    setTold(null);
    try {
      const r = await api.decideLeave(l.id, { status, note: text.trim() });
      apply(r);
      const name = staffName(r.staff.find((s) => s.id === l.staffId));
      if (r.notify?.sent) setTold({ ok: true, text: `บันทึกแล้ว · แจ้ง ${name} ทาง LINE แล้ว` });
      else if (r.notify) setTold({ ok: false, text: `บันทึกแล้ว แต่แจ้ง ${name} ทาง LINE ไม่สำเร็จ (${r.notify.error})` });
      setRejecting(null);
      setNote('');
    } catch (e) {
      setError(errMsg(e));
      setReload((x) => x + 1); // e.g. cancelled by the employee in the meantime
    } finally {
      setBusyId('');
    }
  }

  function retry() {
    setError('');
    setReload((x) => x + 1);
  }

  if (!data) return error ? <ErrorBox message={error} onRetry={retry} /> : <Spinner />;

  const staffById = new Map(data.staff.map((s) => [s.id, s]));
  const typeName = (id: string) => data.shiftTypes.find((t) => t.id === id)?.name ?? 'กะ';
  const pending = data.leaves.filter((l) => l.status === 'pending').sort((a, b) => a.from.localeCompare(b.from));
  const decided = data.leaves.filter((l) => l.status !== 'pending');

  const rejectForm = (l: LeaveRequest, confirmLabel: string) => (
    <div className="form">
      <label>
        หมายเหตุถึงพนักงาน (ไม่บังคับ)
        <textarea value={note} maxLength={200} rows={2} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="actions">
        <button className="btn btn-ghost btn-small" disabled={busyId === l.id} onClick={() => setRejecting(null)}>
          กลับ
        </button>
        <button className="btn btn-danger btn-small" disabled={busyId === l.id} onClick={() => decide(l, 'rejected', note)}>
          {confirmLabel}
        </button>
      </div>
    </div>
  );
  const startReject = (id: string) => {
    setNote('');
    setRejecting(id);
  };

  return (
    <>
      {error && <ErrorBox message={error} onRetry={retry} />}
      {told && (
        <div className={`alert ${told.ok ? 'alert-green' : 'alert-amber'}`} role="status">
          {told.text}
        </div>
      )}
      <Card title={`รออนุมัติ (${pending.length})`}>
        {pending.length === 0 ? (
          <p className="muted">ไม่มีคำขอที่รออนุมัติ</p>
        ) : (
          <ul className="list">
            {pending.map((l) => {
              const shifts = data.pendingShifts
                .filter((s) => s.staffId === l.staffId && s.date >= l.from && s.date <= l.to)
                .sort((a, b) => a.date.localeCompare(b.date));
              return (
                <li key={l.id} className="leave-item">
                  <LeaveHead leave={l} name={staffName(staffById.get(l.staffId))} />
                  {shifts.length > 0 && (
                    <div className="small t-amber">
                      มีกะแล้ว {shifts.length} วัน: {shifts.map((s) => `${fmtDate(s.date)} ${typeName(s.shiftTypeId)}`).join(', ')}
                    </div>
                  )}
                  {rejecting === l.id ? (
                    rejectForm(l, 'ยืนยันไม่อนุมัติ')
                  ) : (
                    <div className="actions">
                      <button className="btn btn-ghost btn-small" disabled={!!busyId} onClick={() => startReject(l.id)}>
                        ไม่อนุมัติ
                      </button>
                      <button className="btn btn-primary btn-small" disabled={!!busyId} onClick={() => decide(l, 'approved')}>
                        {busyId === l.id ? 'กำลังบันทึก…' : 'อนุมัติ'}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {decided.length > 0 && (
        <Card title="ประวัติการลา">
          <ul className="list">
            {decided.map((l) => (
              <li key={l.id} className="leave-item">
                <LeaveHead leave={l} name={staffName(staffById.get(l.staffId))} />
                {l.decidedBy && <div className="muted small">โดย {l.decidedBy}</div>}
                {l.status === 'approved' &&
                  (rejecting === l.id ? (
                    rejectForm(l, 'ยืนยันยกเลิกการอนุมัติ')
                  ) : (
                    <div>
                      <button className="link small" disabled={!!busyId} onClick={() => startReject(l.id)}>
                        ยกเลิกการอนุมัติ
                      </button>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
