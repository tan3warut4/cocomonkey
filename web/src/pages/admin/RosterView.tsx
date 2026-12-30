import type { BroadcastResponse, LeaveRequest, RosterCell, RosterResponse, ShiftType, Staff, Store } from '@shared/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBox, Pager, Spinner } from '../../components/ui';
import { api, errMsg } from '../../lib/api';
import { addDays, fmtDate, fmtMin, todayStr, weekStart } from '../../lib/format';
import { LEAVE_LABEL, fmtLeaveRange, leaveOn } from '../../lib/leave';

const key = (date: string, staffId: string) => `${date}|${staffId}`;

/** One roster cell: a shift template plus this day's (possibly adjusted) times. typeId '' = legacy custom row. */
interface CellVal {
  typeId: string;
  start: string;
  end: string;
  breakMin: number;
}
type Grid = Record<string, CellVal | null>;

const same = (a: CellVal | null | undefined, b: CellVal | null | undefined) =>
  (!a && !b) || (!!a && !!b && a.typeId === b.typeId && a.start === b.start && a.end === b.end && a.breakMin === b.breakMin);

const isAdjusted = (v: CellVal, t?: ShiftType) => !!t && (v.start !== t.start || v.end !== t.end || v.breakMin !== t.breakMin);

/** Working minutes of a shift: end - start (overnight wraps) - break. */
function workMinutes(start: string, end: string, breakMin: number): number {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let d = toMin(end) - toMin(start);
  if (d <= 0) d += 1440;
  return Math.max(0, d - breakMin);
}

/** "Cocomonkey สาขาจุฬา" -> "สาขาจุฬา": drop words every store name shares, but never leave just a number. */
function shortNames(stores: Store[]): Map<string, string> {
  const words = stores.map((s) => s.name.split(/\s+/));
  let n = 0;
  while (words.length > 1 && words.every((w) => w.length > n + 1 && w[n] === words[0][n])) n++;
  return new Map(
    stores.map((s, i) => {
      let k = n;
      while (k > 0 && /^\d+$/.test(words[i].slice(k).join(' '))) k--;
      return [s.id, words[i].slice(k).join(' ') || s.name];
    }),
  );
}

function gridFrom(r: RosterResponse): Grid {
  const valid = new Set(r.shiftTypes.map((t) => t.id));
  const g: Grid = {};
  for (const s of r.shifts) {
    const k = key(s.date, s.staffId);
    if (k in g) continue;
    g[k] = { typeId: valid.has(s.shiftTypeId) ? s.shiftTypeId : '', start: s.start, end: s.end, breakMin: s.breakMin };
  }
  return g;
}

export default function RosterView() {
  const [from, setFrom] = useState(() => weekStart(todayStr()));
  const [data, setData] = useState<RosterResponse | null>(null);
  const [grid, setGrid] = useState<Grid>({});
  const [orig, setOrig] = useState<Grid>({});
  const [storeFilter, setStoreFilter] = useState('all');
  const [editing, setEditing] = useState<{ staff: Staff; date: string } | null>(null);
  const [day, setDay] = useState(() => todayStr());
  const [closedStores, setClosedStores] = useState<Set<string>>(new Set());
  const [broadcasting, setBroadcasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [reload, setReload] = useState(0);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);
  const today = todayStr();
  const selDay = days.includes(day) ? day : days.includes(today) ? today : days[0];

  const apply = useCallback((r: RosterResponse) => {
    const g = gridFrom(r);
    setData(r);
    setGrid(g);
    setOrig(g);
  }, []);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError('');
    setMsg('');
    api
      .roster(from)
      .then((r) => alive && apply(r))
      .catch((e) => alive && setError(errMsg(e)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [from, apply, reload]);

  const dirty = Object.keys({ ...grid, ...orig }).filter((k) => !same(grid[k], orig[k]));

  function go(weeks: number | null) {
    if (dirty.length && !window.confirm('มีการแก้ไขที่ยังไม่บันทึก ต้องการทิ้งการแก้ไขหรือไม่?')) return;
    setFrom(weeks === null ? weekStart(todayStr()) : addDays(from, weeks * 7));
  }

  if (error && !data) return <ErrorBox message={error} onRetry={() => setReload((x) => x + 1)} />;
  if (!data) return <Spinner />;

  const types = data.shiftTypes.filter((t) => t.active);
  const typeById = new Map(data.shiftTypes.map((t) => [t.id, t]));
  const toneOf = new Map(data.shiftTypes.map((t, i) => [t.id, i % 6]));
  const short = shortNames(data.stores);
  // Admins rarely have a shift, so they go last (sort is stable: the order within each group is kept)
  const staff = data.staff
    .filter((s) => storeFilter === 'all' || s.storeId === storeFilter)
    .sort((a, b) => Number(a.role === 'owner') - Number(b.role === 'owner'));
  const leaveFor = (staffId: string, date: string) => leaveOn(data.leaves ?? [], staffId, date);
  const isOff = (staffId: string, date: string) => leaveFor(staffId, date)?.status === 'approved';
  const selLeaves = data.staff.flatMap((s) => {
    const l = leaveFor(s.id, selDay);
    const shiftStore = typeById.get(grid[key(selDay, s.id)]?.typeId ?? '')?.storeId;
    return l && (storeFilter === 'all' || s.storeId === storeFilter || shiftStore === storeFilter) ? [{ s, l }] : [];
  });

  async function copyPrevWeek() {
    setBusy(true);
    setError('');
    try {
      const prev = await api.roster(addDays(from, -7));
      const prevGrid = gridFrom(prev);
      const valid = new Set(prev.shiftTypes.filter((t) => t.active).map((t) => t.id));
      const g = { ...grid };
      for (const s of staff) {
        days.forEach((d, i) => {
          const v = prevGrid[key(addDays(from, i - 7), s.id)];
          g[key(d, s.id)] = v && valid.has(v.typeId) ? { ...v } : null;
        });
      }
      setGrid(g);
      setMsg('คัดลอกจากสัปดาห์ก่อนแล้ว — ตรวจสอบแล้วกดบันทึก');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const cells: RosterCell[] = [];
      for (const k of dirty) {
        const [date, staffId] = k.split('|');
        const v = grid[k];
        if (!v) cells.push({ date, staffId, shiftTypeId: null });
        else if (v.typeId) cells.push({ date, staffId, shiftTypeId: v.typeId, start: v.start, end: v.end, breakMin: v.breakMin });
      }
      apply(await api.saveRoster({ from, to: addDays(from, 6), cells }));
      setMsg('บันทึกตารางกะแล้ว');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <Pager
        label={`${fmtDate(days[0], { day: 'numeric', month: 'short' })} – ${fmtDate(days[6], { day: 'numeric', month: 'short', year: '2-digit' })}`}
        onPrev={() => go(-1)}
        onNext={() => go(1)}
        onToday={() => go(null)}
      />

      <div className="chips">
        {[{ id: 'all', name: 'ทุกสาขา' }, ...data.stores.filter((s) => s.active)].map((s) => (
          <button
            key={s.id}
            className={`chip ${storeFilter === s.id ? 'active' : ''}`}
            onClick={() => setStoreFilter(s.id)}
          >
            {s.id === 'all' ? s.name : short.get(s.id)}
          </button>
        ))}
      </div>

      <DayOverview
        days={days}
        day={selDay}
        today={today}
        onDay={setDay}
        staff={data.staff}
        stores={data.stores.filter((st) => st.active && (storeFilter === 'all' || st.id === storeFilter))}
        grid={grid}
        orig={orig}
        leaves={selLeaves}
        typeById={typeById}
        toneOf={toneOf}
        short={short}
        closed={closedStores}
        onToggle={(id) => {
          const n = new Set(closedStores);
          if (n.has(id)) n.delete(id);
          else n.add(id);
          setClosedStores(n);
        }}
        onEdit={(st, d) => setEditing({ staff: st, date: d })}
      />

      <div className="table-scroll">
        <table className="roster">
          <thead>
            <tr>
              <th className="sticky-col">พนักงาน</th>
              {days.map((d) => (
                <th key={d} className={d === today ? 'is-today' : ''}>
                  <div>{fmtDate(d, { weekday: 'short' })}</div>
                  <div className="small">{fmtDate(d, { day: 'numeric' })}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id}>
                <th className="sticky-col">
                  <div className="roster-name">{s.nickname || s.name}</div>
                  <div className="small muted">{short.get(s.storeId) ?? 'ยังไม่ระบุสาขา'}</div>
                </th>
                {days.map((d) => {
                  const k = key(d, s.id);
                  const v = grid[k] ?? null;
                  const t = v ? typeById.get(v.typeId) : undefined;
                  const adjusted = !!v && isAdjusted(v, t);
                  const isDirty = !same(grid[k], orig[k]);
                  const leave = leaveFor(s.id, d);
                  const onLeave = leave?.status === 'approved';
                  return (
                    <td key={d}>
                      <button
                        type="button"
                        className={`cell ${onLeave ? `cell-leave cell-leave-${leave.type}` : t ? `cell-t${toneOf.get(t.id)}` : v ? 'cell-custom' : 'cell-off'} ${leave && !onLeave ? 'cell-leave-pending' : ''} ${isDirty ? 'cell-dirty' : ''}`}
                        aria-label={`${s.nickname || s.name} ${d}${leave ? ` ${LEAVE_LABEL[leave.type]}${onLeave ? '' : ' รออนุมัติ'}` : ''}`}
                        onClick={() => setEditing({ staff: s, date: d })}
                      >
                        <span className="cell-label">
                          {onLeave ? (
                            <>
                              <strong>{LEAVE_LABEL[leave.type]}</strong>
                              {v && (
                                <span className="cell-time is-struck">
                                  {v.start}–{v.end}
                                </span>
                              )}
                            </>
                          ) : v ? (
                            <>
                              <strong>
                                {t?.name ?? 'กำหนดเอง'}
                                {adjusted && <span className="cell-adj"> ✎</span>}
                              </strong>
                              <span className="cell-time">
                                {v.start}–{v.end}
                              </span>
                              {t && t.storeId !== s.storeId && <em>{short.get(t.storeId)}</em>}
                            </>
                          ) : (
                            <span className="muted">หยุด</span>
                          )}
                          {leave && !onLeave && <span className="cell-tag">ขอ{LEAVE_LABEL[leave.type]}</span>}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="sticky-col small">รวม (คน)</th>
              {days.map((d) => (
                <td key={d} className="center small">
                  {staff.filter((s) => grid[key(d, s.id)] && !isOff(s.id, d)).length}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {staff.length === 0 && <p className="muted">ยังไม่มีพนักงานที่อนุมัติแล้วในสาขานี้</p>}

      {error && <ErrorBox message={error} />}
      {msg && <div className="alert alert-green">{msg}</div>}

      <div className="actions sticky-actions">
        <button className="btn btn-ghost" onClick={copyPrevWeek} disabled={busy}>
          คัดลอกสัปดาห์ก่อน
        </button>
        <button className="btn btn-primary" onClick={save} disabled={busy || dirty.length === 0}>
          {busy ? 'กำลังบันทึก…' : `บันทึก${dirty.length ? ` (${dirty.length})` : ''}`}
        </button>
      </div>
      <button className="btn btn-ghost btn-block btn-broadcast" onClick={() => setBroadcasting(true)} disabled={busy || dirty.length > 0}>
        📣 แจ้งกะสัปดาห์นี้ทาง LINE
      </button>
      {dirty.length > 0 && <p className="small muted center">บันทึกตารางก่อน จึงจะแจ้งพนักงานได้</p>}
      <p className="muted small">
        แตะช่องเพื่อเลือกกะ หรือปรับเวลาเฉพาะคนเฉพาะวัน (✎ = ปรับเวลาจากปกติ) · 1 คนมีได้ 1 กะต่อวัน · วันที่ลาไม่นับในยอดรวม (อนุมัติได้ที่เมนู ลางาน)
      </p>

      {broadcasting && <BroadcastSheet from={from} to={addDays(from, 6)} onClose={() => setBroadcasting(false)} />}

      {editing && (
        <ShiftEditor
          staff={editing.staff}
          date={editing.date}
          value={grid[key(editing.date, editing.staff.id)] ?? null}
          leave={leaveFor(editing.staff.id, editing.date)}
          types={types}
          stores={data.stores.filter((st) => st.active)}
          onClose={() => setEditing(null)}
          onDone={(v) => {
            setGrid({ ...grid, [key(editing.date, editing.staff.id)]: v });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function ShiftEditor({
  staff,
  date,
  value,
  leave,
  types,
  stores,
  onClose,
  onDone,
}: {
  staff: Staff;
  date: string;
  value: CellVal | null;
  leave: LeaveRequest | null;
  types: ShiftType[];
  stores: Store[];
  onClose: () => void;
  onDone: (v: CellVal | null) => void;
}) {
  const [v, setV] = useState<CellVal | null>(value && value.typeId ? { ...value } : null);
  const t = v ? types.find((x) => x.id === v.typeId) : undefined;
  const legacy = !!value && !value.typeId;
  const [touched, setTouched] = useState(false);

  function pick(type: ShiftType | null) {
    setTouched(true);
    if (!type) return setV(null);
    // Switching to another shift resets the times to that shift's defaults
    setV(v && v.typeId === type.id ? v : { typeId: type.id, start: type.start, end: type.end, breakMin: type.breakMin });
  }

  const valid = !v || (/^\d{2}:\d{2}$/.test(v.start) && /^\d{2}:\d{2}$/.test(v.end) && v.start !== v.end && v.breakMin >= 0);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="แก้ไขกะ" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <strong>{staff.nickname || staff.name}</strong>
            <div className="muted small">{fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="ปิด">
            ×
          </button>
        </div>

        {leave && (
          <div className="alert alert-amber small">
            {LEAVE_LABEL[leave.type]} {fmtLeaveRange(leave)}
            {leave.status === 'approved' ? ' · อนุมัติแล้ว กะที่เลือกจะยังไม่มีผลในวันลา' : ' · รออนุมัติที่เมนู ลางาน'}
          </div>
        )}

        {legacy && (
          <p className="small t-amber">
            ตอนนี้เป็นกะกำหนดเอง {value!.start}–{value!.end} (แก้ใน Sheet) · เลือกกะด้านล่างเพื่อแทนที่
          </p>
        )}

        <div className="sheet-options">
          <button className={`opt ${!v && !(legacy && !touched) ? 'active' : ''}`} onClick={() => pick(null)}>
            หยุด
          </button>
          {stores.map((st) => {
            const list = types.filter((x) => x.storeId === st.id);
            if (!list.length) return null;
            return (
              <div key={st.id} className="opt-group">
                <div className="opt-store">{st.name}</div>
                {list.map((x) => (
                  <button key={x.id} className={`opt ${v?.typeId === x.id ? 'active' : ''}`} onClick={() => pick(x)}>
                    <strong>{x.name}</strong> {x.start}–{x.end}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        {v && t && (
          <div className="sheet-times">
            <div className="row-between">
              <strong>ปรับเวลาเฉพาะวันนี้</strong>
              {isAdjusted(v, t) && (
                <button className="link small" onClick={() => setV({ ...v, start: t.start, end: t.end, breakMin: t.breakMin })}>
                  ใช้เวลาปกติ
                </button>
              )}
            </div>
            <div className="time-row">
              <label>
                เริ่ม
                <input type="time" value={v.start} onChange={(e) => setV({ ...v, start: e.target.value.slice(0, 5) })} />
              </label>
              <label>
                เลิก
                <input type="time" value={v.end} onChange={(e) => setV({ ...v, end: e.target.value.slice(0, 5) })} />
              </label>
              <label>
                พัก (นาที)
                <input
                  type="number"
                  min={0}
                  max={240}
                  step={5}
                  value={v.breakMin}
                  onChange={(e) => setV({ ...v, breakMin: Math.max(0, Math.min(240, Number(e.target.value) || 0)) })}
                />
              </label>
            </div>
            {valid && (
              <p className="small muted">
                ทำงาน {fmtMin(workMinutes(v.start, v.end, v.breakMin))}
                {v.end < v.start && ' · เลิกวันถัดไป'}
                {isAdjusted(v, t) && ` · ปกติ ${t.start}–${t.end} พัก ${t.breakMin} นาที`}
              </p>
            )}
          </div>
        )}

        <div className="actions">
          <button className="btn btn-ghost" onClick={onClose}>
            ยกเลิก
          </button>
          <button className="btn btn-primary" disabled={!valid} onClick={() => onDone(legacy && !touched ? value : v)}>
            ตกลง
          </button>
        </div>
      </div>
    </div>
  );
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmtH = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** One store's staff for one day, in start-time order, with a small timeline. */
function DayOverview({
  days,
  day,
  today,
  onDay,
  staff,
  stores,
  grid,
  orig,
  leaves,
  typeById,
  toneOf,
  short,
  closed,
  onToggle,
  onEdit,
}: {
  days: string[];
  day: string;
  today: string;
  onDay: (d: string) => void;
  staff: Staff[];
  stores: Store[];
  grid: Grid;
  orig: Grid;
  leaves: { s: Staff; l: LeaveRequest }[]; // who is off (or asking to be) on the selected day
  typeById: Map<string, ShiftType>;
  toneOf: Map<string, number>;
  short: Map<string, string>;
  closed: Set<string>;
  onToggle: (storeId: string) => void;
  onEdit: (s: Staff, date: string) => void;
}) {
  const off = new Set(leaves.filter((x) => x.l.status === 'approved').map((x) => x.s.id));
  // Everyone working that day, with the store their shift is at
  const entries = staff
    .filter((s) => !off.has(s.id))
    .map((s) => {
      const v = grid[key(day, s.id)];
      if (!v) return null;
      const t = typeById.get(v.typeId);
      const start = toMin(v.start);
      let end = toMin(v.end);
      if (end <= start) end += 1440;
      return { s, v, t, storeId: t?.storeId ?? s.storeId, start, end, dirty: !same(grid[key(day, s.id)], orig[key(day, s.id)]) };
    })
    .filter((e): e is NonNullable<typeof e> => !!e)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  return (
    <section className="day-overview">
      <div className="row-between">
        <strong>รายวัน · ใครเข้างานก่อน-หลัง</strong>
        <span className="small muted">{fmtDate(day, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
      </div>
      <div className="day-chips">
        {days.map((d) => (
          <button key={d} className={`day-chip ${d === day ? 'active' : ''} ${d === today ? 'is-today' : ''}`} onClick={() => onDay(d)}>
            {fmtDate(d, { weekday: 'short' })}
            <strong>{fmtDate(d, { day: 'numeric' })}</strong>
          </button>
        ))}
      </div>

      {leaves.length > 0 && (
        <div className="day-leaves">
          <span className="small muted">ลา</span>
          {leaves.map(({ s, l }) => (
            <span key={s.id} className={`badge leave-badge leave-${l.type}`}>
              {s.nickname || s.name} · {LEAVE_LABEL[l.type]}
              {l.status === 'pending' && ' (รออนุมัติ)'}
            </span>
          ))}
        </div>
      )}

      {stores.map((st) => {
        const list = entries.filter((e) => e.storeId === st.id);
        const open = !closed.has(st.id);
        const from = list.length ? Math.floor(Math.min(...list.map((e) => e.start)) / 60) * 60 : 0;
        const to = list.length ? Math.ceil(Math.max(...list.map((e) => e.end)) / 60) * 60 : 0;
        const span = Math.max(60, to - from);
        const pct = (m: number) => `${((m - from) / span) * 100}%`;
        const ticks: number[] = [];
        const step = span > 12 * 60 ? 180 : 120;
        for (let m = from; m <= to; m += step) ticks.push(m);
        return (
          <div key={st.id} className={`store-day ${open ? 'open' : ''}`}>
            <button className="store-day-head" onClick={() => onToggle(st.id)} aria-expanded={open}>
              <span className="chev">▶</span>
              <span className="store-day-title">{short.get(st.id) ?? st.name}</span>
              <span className="store-day-meta">
                {list.length ? `${list.length} คน · ${fmtH(from)}–${fmtH(to)}` : 'ไม่มีคนทำงาน'}
              </span>
            </button>
            {open && (
              <div className="store-day-body">
                {list.length === 0 ? (
                  <div className="day-empty">วันนี้ยังไม่มีกะที่สาขานี้</div>
                ) : (
                  <>
                    <div className="day-axis">
                      {ticks.map((m) => (
                        <span key={m} style={{ left: pct(m) }}>
                          {fmtH(m)}
                        </span>
                      ))}
                    </div>
                    {list.map((e, i) => (
                      <div key={e.s.id} className="day-row-item" onClick={() => onEdit(e.s, day)}>
                        <span className="day-order">{i + 1}</span>
                        <div className="day-who">
                          <strong>{e.s.nickname || e.s.name}</strong>
                          <span>
                            {e.v.start}–{e.v.end}
                            {e.t && isAdjusted(e.v, e.t) ? ' ✎' : ''}
                          </span>
                        </div>
                        <div className="day-track" style={{ ['--hours' as string]: String(span / 60) }}>
                          <div
                            className={`day-bar ${e.t ? `cell-t${toneOf.get(e.t.id)}` : 'cell-custom'} ${e.dirty ? 'cell-dirty' : ''}`}
                            style={{ left: pct(e.start), width: `calc(${((e.end - e.start) / span) * 100}%)` }}
                          >
                            {e.t?.name ?? 'กำหนดเอง'}
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

const withNote = (text: string, note: string) => (note ? `${text}\n\n📝 ${note}` : text);

/** Preview each person's shift message, then push it to them on LINE. */
function BroadcastSheet({ from, to, onClose }: { from: string; to: string; onClose: () => void }) {
  const [data, setData] = useState<BroadcastResponse | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .broadcast({ from, to, dryRun: true })
      .then((r) => {
        if (!alive) return;
        setData(r);
        setPicked(new Set(r.recipients.filter((x) => x.linked).map((x) => x.staffId)));
      })
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [from, to]);

  const results = new Map(data?.results?.map((r) => [r.staffId, r]) ?? []);
  const sent = !!data?.results;

  async function send() {
    if (!window.confirm(`ส่งตารางกะทาง LINE ให้ ${picked.size} คน?`)) return;
    setBusy(true);
    setError('');
    try {
      setData(await api.broadcast({ from, to, note: note.trim(), staffIds: [...picked] }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="แจ้งกะทาง LINE" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <strong>📣 แจ้งกะทาง LINE</strong>
            <div className="muted small">
              {fmtDate(from, { day: 'numeric', month: 'short' })} – {fmtDate(to, { day: 'numeric', month: 'short', year: '2-digit' })} · แต่ละคนได้รับเฉพาะกะของตัวเอง
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="ปิด">
            ×
          </button>
        </div>

        {!data && !error && <Spinner />}
        {error && <ErrorBox message={error} />}

        {data && (
          <>
            {!data.tokenSet && (
              <div className="alert alert-amber small">
                ยังไม่ได้เชื่อม LINE OA กับระบบ (LINE_MESSAGING_TOKEN) ดูตัวอย่างข้อความได้ แต่ยังส่งไม่ได้
              </div>
            )}
            {data.quota && (
              <p className="small muted">
                โควตาข้อความ LINE เดือนนี้: ใช้ไป {data.quota.used}
                {data.quota.limit != null ? ` / ${data.quota.limit}` : ''} · ครั้งนี้ใช้ {picked.size} ข้อความ
              </p>
            )}

            {data.recipients.length === 0 ? (
              <p className="muted">สัปดาห์นี้ยังไม่มีใครมีกะ</p>
            ) : (
              <ul className="list bc-list">
                {data.recipients.map((r) => {
                  const res = results.get(r.staffId);
                  return (
                    <li key={r.staffId} className="bc-item">
                      <label className="bc-row">
                        <input
                          type="checkbox"
                          checked={picked.has(r.staffId)}
                          disabled={!r.linked || sent}
                          onChange={(e) => {
                            const n = new Set(picked);
                            if (e.target.checked) n.add(r.staffId);
                            else n.delete(r.staffId);
                            setPicked(n);
                          }}
                        />
                        <span className="bc-name">
                          <strong>{r.name}</strong> <span className="muted small">{r.shiftCount} กะ</span>
                        </span>
                        {!r.linked && <span className="badge badge-gray">ยังไม่เชื่อม LINE</span>}
                        {res?.ok && <span className="badge badge-green">ส่งแล้ว</span>}
                        {res && !res.ok && <span className="badge badge-red">ส่งไม่สำเร็จ</span>}
                      </label>
                      {res?.error && <div className="small t-red">{res.error}</div>}
                      <button className="link small" onClick={() => setOpen(open === r.staffId ? null : r.staffId)}>
                        {open === r.staffId ? 'ซ่อนข้อความ' : 'ดูข้อความ'}
                      </button>
                      {open === r.staffId && <pre className="bc-preview">{withNote(r.text, note.trim())}</pre>}
                    </li>
                  );
                })}
              </ul>
            )}

            {!sent && (
              <label className="bc-note">
                ข้อความเพิ่มเติมถึงทุกคน (ไม่บังคับ)
                <textarea
                  value={note}
                  maxLength={300}
                  rows={2}
                  placeholder="เช่น สัปดาห์นี้มีประชุมวันจันทร์ 10:00"
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            )}
          </>
        )}

        <div className="actions">
          <button className="btn btn-ghost" onClick={onClose}>
            {sent ? 'ปิด' : 'ยกเลิก'}
          </button>
          {!sent && (
            <button className="btn btn-primary" disabled={busy || !data?.tokenSet || picked.size === 0} onClick={send}>
              {busy ? 'กำลังส่ง…' : `ส่ง (${picked.size} คน)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
