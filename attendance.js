// LPU UMS OJT attendance automation
// Usage:  node attendance.js checkin   |   node attendance.js checkout
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ACTION = (process.argv[2] || '').toLowerCase();
if (!['checkin', 'checkout'].includes(ACTION)) {
  console.error('Usage: node attendance.js <checkin|checkout>');
  process.exit(1);
}

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const { UMS_USER, UMS_PASS, NTFY_TOPIC, HEADLESS = 'true' } = process.env;
if (!UMS_USER || !UMS_PASS) {
  console.error('Set UMS_USER and UMS_PASS in .env');
  process.exit(1);
}

const LOG_DIR = path.join(__dirname, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const log = (msg) => {
  const line = `[${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}] ${ACTION}: ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(LOG_DIR, 'attendance.log'), line + '\n');
};

async function notify(title, body) {
  if (!NTFY_TOPIC) return;
  try {
    await fetch(`https://ntfy.sh/${NTFY_TOPIC}`, {
      method: 'POST',
      headers: { Title: title },
      body,
    });
  } catch (e) {
    log(`notification failed: ${e.message}`);
  }
}

// Fills ${UMS_USER} / ${UMS_PASS} placeholders in config values
const fillVars = (s) =>
  String(s).replace(/\$\{(\w+)\}/g, (_, k) => process.env[k] ?? '');

async function firstVisible(page, selectors, timeout = 8000) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const sel of list) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    await page.waitForTimeout(300);
  }
  throw new Error(`None of these selectors became visible: ${list.join(' | ')}`);
}

async function runSteps(page, steps) {
  for (const step of steps) {
    if (step.goto) {
      await page.goto(fillVars(step.goto), { waitUntil: 'domcontentloaded' });
    } else if (step.click) {
      await (await firstVisible(page, step.click, step.timeout)).click();
    } else if (step.fill) {
      await (await firstVisible(page, step.fill, step.timeout)).fill(fillVars(step.value));
    } else if (step.press) {
      await page.keyboard.press(step.press);
    } else if (step.waitFor) {
      await firstVisible(page, step.waitFor, step.timeout || 15000);
    } else if (step.wait) {
      await page.waitForTimeout(step.wait);
    }
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }
}

async function isLoggedIn(page) {
  for (const sel of cfg.loggedInMarker) {
    if (await page.locator(sel).first().isVisible().catch(() => false)) return true;
  }
  return false;
}

async function attempt() {
  // Persistent profile keeps cookies between runs, so login is often skipped.
  const ctx = await chromium.launchPersistentContext(path.join(__dirname, '.browser-profile'), {
    headless: HEADLESS !== 'false',
    viewport: { width: 1366, height: 800 },
    geolocation: cfg.geolocation || undefined,
    permissions: cfg.geolocation ? ['geolocation'] : [],
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.setDefaultTimeout(20000);

  try {
    await page.goto(cfg.homeUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);

    if (!(await isLoggedIn(page))) {
      log('not logged in, signing in');
      await page.goto(cfg.loginUrl, { waitUntil: 'domcontentloaded' });

      for (const sel of cfg.captchaMarker) {
        if (await page.locator(sel).first().isVisible().catch(() => false)) {
          throw new Error('CAPTCHA detected on login page; cannot continue automatically');
        }
      }
      await runSteps(page, cfg.loginSteps);
      await page.waitForTimeout(3000);
      if (!(await isLoggedIn(page))) throw new Error('Login did not succeed (check credentials/selectors)');
      log('logged in');
    }

    await runSteps(page, cfg[ACTION]);
    await page.waitForTimeout(2000);

    if (cfg.successMarker?.[ACTION]?.length) {
      await firstVisible(page, cfg.successMarker[ACTION], 10000);
    }

    const shot = path.join(LOG_DIR, `${stamp}-${ACTION}-ok.png`);
    await page.screenshot({ path: shot, fullPage: true });
    log(`done, screenshot ${shot}`);
    await notify(`UMS ${ACTION} done`, `Marked at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}`);
  } catch (err) {
    const shot = path.join(LOG_DIR, `${stamp}-${ACTION}-error.png`);
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    throw Object.assign(err, { shot });
  } finally {
    await ctx.close();
  }
}

(async () => {
  const tries = cfg.retries ?? 2;
  for (let i = 1; i <= tries; i++) {
    try {
      await attempt();
      process.exit(0);
    } catch (err) {
      log(`attempt ${i} failed: ${err.message}${err.shot ? ` (see ${err.shot})` : ''}`);
      if (i < tries) await new Promise((r) => setTimeout(r, 30000));
      else {
        await notify(`UMS ${ACTION} FAILED`, `${err.message}\nMark it manually.`);
        process.exit(1);
      }
    }
  }
})();
