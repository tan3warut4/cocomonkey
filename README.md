# Cocomonkey · Staff clock-in & shifts (LINE LIFF)

A LINE LIFF web app for Cocomonkey (สาขาจุฬา and สาขาสีลม, 5 staff):

- **Clock in / out by location.** The phone's GPS must be within the store radius (default 150 m). The server records the time, not the phone.
- **Shift roster.** The owner assigns shift templates per day in a weekly grid, with "copy last week", per-person time changes and a daily view of who works when. Each person's shifts can be sent to them on LINE (แจ้งกะทาง LINE).
- **Break clock.** Staff clock breaks from anywhere; the actual break time is deducted and long breaks are flagged.
- **Leave requests.** Staff send ลาป่วย (sick) or ขอหยุดงาน (day off) from the **ลางาน** tab and the owner approves or rejects. Leave shows in the roster and is not counted as absent. Owners get a LINE message for each new request, and the employee gets one when it is decided.
- **Late, early-leave and overtime calculation,** plus a monthly report and CSV export for payroll.
- **Google Sheets is the database,** so the owner can read or fix any data directly in the sheet.

Running cost: **0 THB/month** on free tiers (Cloudflare Workers, GitHub Pages, Google Sheets API, LINE Login).

```
LINE app ──> LIFF web app (GitHub Pages, React + TS + Vite)
                 │  LIFF ID token
                 ▼
         Cloudflare Worker API (TypeScript, no runtime deps)
                 │  verifies token with LINE, checks geofence, calculates late/OT
                 ▼
         Google Sheet (service account)
```

## Starting data (created by `/api/setup`)

| Tab | Rows |
|---|---|
| Stores | `CHULA` Cocomonkey สาขาจุฬา (Chulalongkorn Hospital, Chakri Thotsamaramathibodin bldg) · `SILOM` Cocomonkey สาขาสีลม (Silom Complex). Pins come from Google Maps, radius 150 m. The stores are ~350 m apart, so keep each radius ≤ 170 m. |
| ShiftTypes | จุฬา: เช้า 05:30–14:30, บ่าย 11:30–20:30, บ่าย (อา.) 09:30–18:30 · สีลม: เช้า 09:30–18:30, เย็น 12:30–21:30. All are 9 h with a 1 h break, set from the opening hours (จุฬา 06:00–20:00 / Sun –18:00, สีลม 10:00–21:00). Adjust them to the real rota. |
| Staff | แก้ว, มวย, แอมมี่, นุ่น, มิ๊ก (not linked to LINE yet). Each person taps their nickname the first time they open the app, then the owner approves them. |

## Repo layout

| Path | What |
|---|---|
| `web/` | LIFF front end (Thai UI). Staff: ลงเวลา, กะของฉัน, ลางาน, ประวัติ. Owner also gets คำขอของพนักงาน under ลางาน, and จัดการร้าน (วันนี้, ตารางกะ, รายงาน, พนักงาน, สาขา) |
| `worker/` | Cloudflare Worker API |
| `worker/src/attendance.ts` | Late / break / OT / leave-day rules (unit-tested in `attendance.test.ts`) |
| `worker/src/leave.ts` | Leave request rules (also tested in `attendance.test.ts`) |
| `worker/src/leaveNotify.ts`, `worker/src/line.ts` | LINE messages about leave, and the Messaging API client |
| `shared/types.ts` | Types shared by both |
| `.github/workflows/deploy-web.yml` | Builds `web/` and publishes to GitHub Pages |
| `CHANGELOG.md` | Release notes |
| `docs/SETUP.md` | **Step-by-step setup: Google, LINE, Cloudflare, GitHub** |

## Quick start (local, no LINE needed)

```bash
# 1) API — needs a Google Sheet + service account (docs/SETUP.md steps 1–2)
cd worker && npm install
cp .dev.vars.example .dev.vars        # fill in GOOGLE_SA_JSON etc. (DEV_AUTH=true)
# put your SPREADSHEET_ID in wrangler.toml (or override it in .dev.vars)
npm run dev                            # http://localhost:8787
curl -X POST http://localhost:8787/api/setup -H "X-Setup-Key: <SETUP_KEY>"

# 2) Web
cd ../web && npm install
cp .env.example .env.local             # leave VITE_LIFF_ID empty = DEV mode
npm run dev                            # open http://localhost:5173/?as=owner
```

In DEV mode, `?as=<anything>` logs you in as a fake LINE user. Register the first one via **ไม่มีชื่อในรายการ** with the owner code (= `SETUP_KEY`); use other `?as=` values to try the staff name-picking flow. To fake GPS, use Chrome DevTools → More tools → Sensors → Location.

```bash
cd worker && npm test                  # late/OT + date parsing tests
```

## Calculation rules (editable in the `Settings` tab)

| Setting | Default | Meaning |
|---|---|---|
| `late_grace_min` | 5 | Late only if clock-in is more than 5 min after shift start. If late, minutes count from shift start. |
| `ot_min_minutes` | 30 | Minutes after shift end must reach 30 to count as OT. |
| `ot_round_minutes` | 15 | OT is rounded down to 15-minute blocks (50 min → 45). |
| `max_gps_accuracy_m` | 100 | Reject a punch when GPS accuracy is worse than ±100 m. |

- **Regular minutes** = time worked inside the shift minus the break. Arriving early is not paid.
- **Overnight shifts** (end time earlier than start) end the next day.
- **Punches with no shift** are reported as "นอกตาราง" (unscheduled) for the owner to decide. They are not added to regular hours or OT.
- **Approved leave** (full days): a shift with no clock-in counts as ลาป่วย / ลาหยุด instead of absent, and is left out of the scheduled-shift count. Leave days are counted per calendar day, including days with no shift. If the person clocks in anyway, the work counts as usual.
- **Leave and the roster:** approving does not delete the shift. The leave takes priority over it (roster totals and LINE shift messages skip it), so taking the approval back restores the shift.
- **Leave limits:** sick leave can be filed up to 30 days back, day off only from today on; 30 days per request, no overlapping requests.
- **Leave messages** use the staff OA (`LINE_MESSAGING_TOKEN`, same as แจ้งกะทาง LINE), one message of the monthly quota per person told. If one can't be sent, the request is still saved and the app says so.
- **Forgotten clock-outs** show as "ลืมลงเวลาออก". To fix one, add a row in that month's `Attendance_YYYY-MM` tab: `type = OUT`, `staff_id`, and `timestamp` like `2026-11-19 17:30`.

See `docs/SETUP.md` for deployment and day-to-day operation.
