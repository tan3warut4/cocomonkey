# Release notes

## 2026-12-30: Leave requests

### New
- **ลางาน tab** in the bottom menu for everyone. Staff send ลาป่วย (sick leave) or ขอหยุดงาน (day off) with dates and an optional reason, and can cancel while the request is still waiting.
- **Approval for owners** in the same tab: approve, reject with a note, or take an approval back. A red number on the tab shows how many requests are waiting, and each request warns if that person already has a shift.
- **LINE messages:** every other linked owner gets each new request, and the employee gets the result. The link in the message opens the ลางาน tab.
- **Leave in ตารางกะ:** approved leave is a striped cell, a waiting request has a dashed border, and the daily view lists who is off.
- **Leave in reports:** new ลาป่วย and ลาหยุด columns, also added at the end of the summary CSV. วันนี้, กะของฉัน and ประวัติ show leave too.

### Changed
- Owners are listed at the bottom of the ตารางกะ table.
- Approved leave is no longer counted as ขาดงาน, and those shifts are left out of the scheduled-shift count.
- Roster totals and แจ้งกะทาง LINE skip people on approved leave. The shift itself is kept, so taking an approval back restores it.

### Fixed
- Date and time boxes on iPhone: the value now sits in the middle of the box.

### Good to know
- Leave is full days only, at most 30 days per request. Sick leave can be filed up to 30 days back; a day off starts from today at the earliest.
- There is no yearly leave limit and no paid/unpaid split yet.
- Each person messaged uses one message of the Official Account's monthly quota.

### Deploying
1. `cd worker && npx wrangler deploy` (Worker first)
2. Push to `main` for the web app
3. LINE messages need the `LINE_MESSAGING_TOKEN` secret, see `docs/SETUP.md`

The `Leaves` tab in the Google Sheet is created automatically. No other data changes.

## 2026-11-25
- Daily view in ตารางกะ: who works at each store, in start-time order.
- แจ้งกะทาง LINE: send each person their own shifts for the week.

## 2026-11-21
- First release: clock in/out by location, roster, late/OT calculation, monthly report and CSV.
- Live work timer, break clock, and per-person shift time changes.
