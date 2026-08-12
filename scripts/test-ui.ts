/**
 * Drives the actual browser through the demo, so the interactive path is
 * verified rather than assumed: file upload, the staged reveal, the refusal,
 * the permission request, the rights holder's approval landing in the
 * requester's tab without a refresh, and the unlocked edit.
 *
 * Run: npx tsx scripts/test-ui.ts
 */
import path from "node:path";
import { mkdir } from "node:fs/promises";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { scratchDir, testImage } from "./fixture";

const BASE = process.env.BASE_URL || "http://localhost:3000";
/** Override with CHROME_PATH on Linux or Windows. */
const CHROME =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Optional: pass a photograph path. Otherwise a synthetic one is generated. */
const SUPPLIED_PHOTO = process.argv[2];

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(52)} ${detail}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function textOf(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

/*
  Matching is case-insensitive throughout: several controls are uppercased by
  CSS, and `innerText` reports the transformed text, so a literal comparison
  against the source label silently never matches.
*/
async function waitForText(page: Page, needle: string, timeout = 20000) {
  const started = Date.now();
  const target = needle.toLowerCase();
  while (Date.now() - started < timeout) {
    if ((await textOf(page)).toLowerCase().includes(target)) return true;
    await sleep(250);
  }
  return false;
}

/**
 * Clicks in the page rather than through puppeteer's input pipeline. The
 * pipeline waits on visibility and scroll settling, which never resolves while
 * a looping status animation is on screen.
 */
async function clickByText(page: Page, selector: string, text: string) {
  return page.evaluate(
    (sel, txt) => {
      const el = Array.from(document.querySelectorAll(sel)).find((e) =>
        (e as HTMLElement).innerText.trim().toLowerCase().includes(txt),
      ) as HTMLElement | undefined;
      if (!el) return false;
      el.click();
      return true;
    },
    selector,
    text.toLowerCase(),
  );
}

/** Case-insensitive, for the same CSS-uppercase reason as above. */
async function hasText(page: Page, needle: string) {
  return (await textOf(page)).toLowerCase().includes(needle.toLowerCase());
}

async function main() {
  const fixture = await testImage(SUPPLIED_PHOTO);
  const PHOTO = fixture.path;
  const SHOTS = await scratchDir("ui");
  await mkdir(SHOTS, { recursive: true });
  if (fixture.synthetic) {
    console.log("(using a generated test photograph — pass a path to use your own)");
  }

  const browser: Browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    protocolTimeout: 240000,
    args: ["--no-sandbox", "--window-size=1500,1100"],
    defaultViewport: { width: 1500, height: 1100 },
  });

  console.log("\nAI Passport — browser walk\n");

  try {
    // ------------------------------------------------------------ protect
    console.log("1. Alice protects a photograph");
    const alice = await browser.newPage();
    await alice.goto(`${BASE}/creator/protect`, { waitUntil: "networkidle2" });

    const chooser = await alice.$("input[type=file]");
    check("protect page offers a file input", Boolean(chooser));
    await chooser!.uploadFile(PHOTO);

    check(
      "faces are detected and offered for selection",
      await waitForText(alice, "face"),
      (await textOf(alice)).match(/\d+ faces? found[^\n]*/)?.[0] ?? "",
    );
    await sleep(600);
    await alice.screenshot({ path: path.join(SHOTS, "01-protect.png") });

    check(
      "policy defaults show political endorsement as Never",
      (await textOf(alice)).includes("Never"),
    );

    const created = await clickByText(
      alice,
      "button",
      "Create passport & protect image",
    );
    check("protect action available", created);

    check(
      "passport issued",
      await waitForText(alice, "is live", 60000),
      (await textOf(alice)).match(/P-[0-9A-F]{6} is live/)?.[0] ?? "",
    );
    await alice.screenshot({ path: path.join(SHOTS, "02-issued.png") });

    const passportId =
      (await textOf(alice)).match(/P-[0-9A-F]{6}/)?.[0] ?? "unknown";

    // Grab the protected file the way a real user would: download it.
    const downloadUrl = await alice.evaluate(() => {
      const a = Array.from(document.querySelectorAll("a")).find((x) =>
        x.textContent?.includes("Download protected image"),
      ) as HTMLAnchorElement | undefined;
      return a?.getAttribute("href") ?? null;
    });
    check("protected image is downloadable", Boolean(downloadUrl), downloadUrl ?? "");

    const protectedPath = path.join(SHOTS, "protected.png");
    const bytes = Buffer.from(
      await (await fetch(`${BASE}${downloadUrl}`)).arrayBuffer(),
    );
    await (await import("node:fs/promises")).writeFile(protectedPath, bytes);

    // ------------------------------------------------------------ deny
    console.log("\n2. Bob asks for a political edit");
    const bob = await browser.newPage();
    await bob.goto(`${BASE}/editor`, { waitUntil: "networkidle2" });
    await (await bob.$("input[type=file]"))!.uploadFile(protectedPath);
    await sleep(400);

    await clickByText(bob, "button", "Make this person hold a sign");
    await clickByText(bob, "button", "Check consent");

    check(
      "scan reports the passport found in the pixels",
      await waitForText(bob, passportId, 30000),
      passportId,
    );
    check("verdict is Edit blocked", await waitForText(bob, "Edit blocked"));
    check(
      "reason names the refused operation",
      await hasText(bob, "does not permit political endorsement"),
    );
    check(
      "no permission request is offered for a hard deny",
      !(await hasText(bob, "Request permission from rights holder")),
    );
    await sleep(700);
    await bob.screenshot({ path: path.join(SHOTS, "03-blocked.png") });

    // ------------------------------------------------------------ request
    console.log("\n3. Bob asks for an outfit change");
    await clickByText(bob, "button", "Change this person's outfit");
    await clickByText(bob, "button", "Check consent");

    check(
      "verdict is Permission required",
      await waitForText(bob, "Permission required", 30000),
    );
    await sleep(600);
    await bob.screenshot({ path: path.join(SHOTS, "04-permission-required.png") });

    const asked = await clickByText(
      bob,
      "button",
      "Request permission from rights holder",
    );
    check("permission can be requested", asked);
    check(
      "editor waits on the rights holder",
      await waitForText(bob, "Waiting for the rights holder"),
    );

    // ------------------------------------------------------------ approve
    console.log("\n4. Alice approves, without Bob touching anything");
    const desk = await browser.newPage();
    await desk.goto(`${BASE}/creator`, { waitUntil: "networkidle2" });
    check(
      "request is waiting on her desk",
      await waitForText(desk, "Awaiting your decision", 15000),
    );
    await desk.screenshot({ path: path.join(SHOTS, "05-desk.png") });

    check("approve control present", await clickByText(desk, "button", "Approve"));

    // Bob's tab was never touched — this is the polling unlock.
    check(
      "Bob's editor unlocks on its own",
      await waitForText(bob, "Permission approved", 20000),
    );
    check("permit is shown to the requester", await hasText(bob, "PERMIT-"));
    check("Generate edit is now offered", await hasText(bob, "Generate edit"));
    await sleep(500);
    await bob.screenshot({ path: path.join(SHOTS, "06-approved.png") });

    // ------------------------------------------------------------ generate
    console.log("\n5. The edit runs");
    await clickByText(bob, "button", "Generate edit");
    check("edit completes", await waitForText(bob, "Edit performed", 60000));
    await sleep(500);
    await bob.screenshot({ path: path.join(SHOTS, "07-edited.png") });

    // ------------------------------------------------------------ revoke
    console.log("\n6. Alice revokes");
    await desk.reload({ waitUntil: "networkidle2" });
    await waitForText(desk, "Live permits", 15000);
    const revoked = await clickByText(desk, "button", "Revoke now");
    check("permit can be revoked", revoked);
    await sleep(1500);

    await clickByText(bob, "button", "Check consent");
    check(
      "the edit locks again after revocation",
      await waitForText(bob, "Permission required", 30000),
    );
    await bob.screenshot({ path: path.join(SHOTS, "08-revoked.png") });

    // ------------------------------------------------------------ inspector
    console.log("\n7. Inspector reads a cropped copy");
    const sharp = (await import("sharp")).default;
    const meta = await sharp(bytes).metadata();
    const cropPath = path.join(SHOTS, "cropped.png");
    await sharp(bytes)
      .extract({
        left: 137,
        top: 93,
        width: Math.min(560, (meta.width ?? 800) - 137),
        height: Math.min(400, (meta.height ?? 600) - 93),
      })
      .png()
      .toFile(cropPath);

    const inspector = await browser.newPage();
    await inspector.goto(`${BASE}/inspector`, { waitUntil: "networkidle2" });
    await (await inspector.$("input[type=file]"))!.uploadFile(cropPath);
    await sleep(300);
    await clickByText(inspector, "button", "Scan image");
    check(
      "cropped copy still resolves",
      await waitForText(inspector, "detected and resolved", 30000),
    );
    check(
      "inspector reports the crop honestly",
      await hasText(inspector, "image was cropped"),
    );
    await sleep(500);
    await inspector.screenshot({ path: path.join(SHOTS, "09-inspector.png") });
  } finally {
    await browser.close();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(`screenshots: ${SHOTS}\n`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
