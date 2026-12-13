# UMS OJT attendance automation

Logs into LPU UMS and clicks OJT Check In at 9:00 AM and Check Out at 7:00 PM.

## 1. Install
```bash
npm install
npx playwright install chromium
cp .env.example .env      # then put your reg no. and password in .env
```

## 2. Confirm the selectors (one time, ~5 min)
`config.json` has best-guess selectors. I couldn't open UMS from my side, so check them:

```bash
npm run record
```
A browser and the Playwright Inspector open. Log in, go to OJT attendance and hover
over / click the Check In and Check Out buttons. The Inspector shows the exact selector for each element.
Paste those into `config.json` (`loginSteps`, `checkin`, `checkout`). Each entry accepts a list of
fallback selectors. If the page shows a confirmation like "Attendance marked", add that text to
`successMarker` so a run only counts as successful when it appears.

If the OJT page is in a different menu, add the steps it takes, e.g.
`{ "goto": "https://ums.lpu.in/lpuums/SomePage.aspx" }` or extra `{ "click": [...] }` entries.

If attendance needs location, set `"geolocation": { "latitude": .., "longitude": .. }` to your OJT site.

## 3. Test it
Set `HEADLESS=false` in `.env`, then run:
```bash
npm run checkin
```
Watch it work, then check `logs/` for the screenshot. Set `HEADLESS=true` when it's working.

## 4. Schedule it

**Windows (Task Scheduler)**: run in PowerShell from this folder:
```powershell
$dir = (Get-Location).Path
$node = (Get-Command node).Source
schtasks /Create /TN "UMS CheckIn"  /SC WEEKLY /D MON,TUE,WED,THU,FRI,SAT /ST 09:00 /TR "cmd /c cd /d `"$dir`" && `"$node`" attendance.js checkin"
schtasks /Create /TN "UMS CheckOut" /SC WEEKLY /D MON,TUE,WED,THU,FRI,SAT /ST 19:00 /TR "cmd /c cd /d `"$dir`" && `"$node`" attendance.js checkout"
```
In Task Scheduler, open each task and turn on **Wake the computer to run this task** and
**Run task as soon as possible after a scheduled start is missed**.

**macOS / Linux (cron)**: run `crontab -e` and add:
```
0 9  * * 1-6 cd /path/to/ums-attendance && /usr/local/bin/node attendance.js checkin  >> logs/cron.log 2>&1
0 19 * * 1-6 cd /path/to/ums-attendance && /usr/local/bin/node attendance.js checkout >> logs/cron.log 2>&1
```
Use `which node` for the node path. Edit the days to match your OJT schedule.

The computer has to be on (or able to wake) at those times. To avoid that, put the script on a
cheap always-on box, such as a Raspberry Pi or a small VPS. That only works if UMS doesn't require your location.

## Phone alerts
Install the **ntfy** app, subscribe to a long random topic name, and put the same name in
`NTFY_TOPIC`. You'll get "done" or "FAILED – mark it manually" after each run.

## Notes
- The browser profile in `.browser-profile/` keeps you logged in between runs, so most runs skip the login.
- If UMS adds a captcha or OTP, the script stops and sends you a FAILED alert instead of guessing.
- Keep `.env` private. It holds your password.
