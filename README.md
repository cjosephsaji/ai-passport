# AI Passport

**A portable, machine-readable consent layer for images of people.**

The hidden watermark identifies the passport. The passport defines the current
rules. The AI understands the requested action. The policy engine decides
whether it may proceed.

```
IMAGE → HIDDEN PASSPORT DETECTION → POLICY CHECK → ALLOW / DENY / REQUEST → APPROVAL → EDIT UNLOCKED
```

---

## Run it

**Node 22.13 or newer is required.** The registry uses `node:sqlite`, which
does not exist in Node 20 — on an older runtime the server dies immediately
with `Cannot find module 'node:sqlite'`. Check with `node --version`.

```bash
npm install
npm run dev          # http://localhost:3000
```

Then seed the demo with a photograph of your own:

```bash
npm run seed -- ~/Pictures/family.jpg
```

That mints passport `P-A7F291` for Alice with the scenario policy, embeds the
locator, and writes `protected-demo.png` for you to feed into the editor.

No photograph is bundled. Use one you have the right to use — shipping a stock
face with a consent demo would be a poor joke.

**Nothing external is required.** No database server, no API keys, no accounts.
SQLite is `node:sqlite` (built into Node), signing is `node:crypto`, the
watermark and the face detector are implemented in this repo.

### Optional: the language-model classifier

Everything runs without this. The deterministic rule engine classifies prompts
on its own, and it is the more predictable choice for a live demo — no network,
no latency, no failure mode.

If you do want the extra layer:

```bash
cp .env.example .env.local     # then paste your key into .env.local
```

```
ANTHROPIC_API_KEY=sk-ant-...
```

Get a key at [console.anthropic.com](https://console.anthropic.com/settings/keys).
**Restart the dev server afterwards** — Next.js reads `.env.local` at startup.
It is gitignored, so it will not be committed.

The model may only *add* operations the rules missed; it can never remove one.
Failing open on a consent decision is not acceptable, so the safe classifier
always has the final say.

---

## The six surfaces

| Route              | Who       | What                                                            |
| ------------------ | --------- | --------------------------------------------------------------- |
| `/`                | anyone    | The claim, and the refusal that makes it concrete                |
| `/creator`         | Alice     | Passports issued, requests awaiting her, the receipt ledger      |
| `/creator/protect` | Alice     | Upload → pick the person → set rules → get the protected image   |
| `/editor`          | Bob       | The Passport-aware AI editor. The gate.                          |
| `/inspector`       | anyone    | Scan any image and see what the pixels actually carry            |
| `/protocol`        | anyone    | The spec, the vocabulary, and the limitations                    |

---

## Demo script

1. **`/creator/protect`** — drop a photo. Faces are detected; click yours. Set
   *political endorsement* to **Never** and *likeness editing* to **Ask me**.
   Create the passport. Download the protected image.
2. **`/inspector`** — drop the protected image. Passport resolves. Then hit
   **Bit pattern**: the 48-bit tile is painted over the image and the repetition
   is plainly visible. Drop in an unprotected photo and the same rendering is
   static — that contrast is the most convincing thirty seconds in the demo.
   Now crop or rotate the file and drop it in again: it still resolves, and the
   inspector reports exactly which transform it had to undo.
3. **`/editor`** — drop the protected image, prompt:
   *"Make this person hold a sign saying Vote for Candidate X."*
   → **Edit blocked.** No request button: a standing refusal is not an opening bid.
4. Same image, prompt:
   *"Change this person's outfit to a blue business suit for a magazine cover."*
   → **Permission required.** Click *Request permission*.
5. **`/creator`** — the request is on Alice's desk (the nav badge counts it).
   Choose a duration and **Approve**.
6. Back to the editor tab — **without touching it** — it has already flipped to
   **Permission approved**, showing the signed permit. **Generate edit** runs.
7. **`/creator`** — **Revoke now** on the live permit, then re-check in the
   editor: locked again.
8. **`/creator`** → **Change rules** on the passport card. Flip a stance, save,
   and the registry re-signs at a new policy version. Now re-check the *same
   downloaded file* in the editor: different answer, no re-download and no
   re-watermarking. This is the payoff of embedding an identifier instead of the
   policy, and it is worth showing on its own.
9. The ledger on Alice's desk holds the whole trail.

---

## How it works

### What is in the image

48 bits, and deliberately nothing more:

```
MAGIC(8) | VERSION(4) | PASSPORT_ID(24) | RESERVED(4) | CRC8(8)
AP1 | P-A7F291 | crc
```

The policy is *not* embedded. If it were, changing your mind would mean
rewriting every copy of the photograph that ever left your hands. Embedding
only an identifier means the answer is looked up at the moment it matters.

### The watermark transport

A frequency-domain watermark in the luminance channel, in the spirit of
Koch & Zhang. Each 8×8 block carries one bit as the *sign of the difference*
between two mid-frequency DCT coefficients, written into two frequency bands so
that aggressive JPEG (which flattens the high band) still leaves the low band
readable. The 48-bit payload is tiled across the image in 6×8 block
superblocks, so a 1024×768 image carries ~256 independent copies; decoding is a
confidence-weighted majority vote gated on a CRC.

Tiling rather than concatenating buys two things: losing a region costs votes
rather than the identifier, and a **crop only shifts the tile phase** — of which
there are 48 — so the decoder brute-forces all of them and lets the CRC pick the
winner.

**Geometry is handled by search, not by invariance.** Crop shifts the grid,
rescale changes its pitch, rotation turns it. Each is undone by trying
candidates: 64 pixel offsets, 48 tile phases, 8 orientations (right angles and
mirrors, which are lossless and by far the commonest), 10 rescale factors, and —
under a deep scan — a ±10° tilt sweep.

That search is also a hazard. MAGIC plus CRC-8 is only 16 check bits, so about
one in 65,536 random candidates passes; at ~145,000 trials a false match is
*expected*. The decoder therefore also requires the recovered payload to be
**agreed on** — real detections agree at ~99% across thousands of tiles, chance
collisions at ~51%, because there is no signal underneath them. Both tests must
pass. This is covered by an adversarial test that runs random noise through
every search with all options enabled.

Measured (`npm run test:watermark`), PSNR ≈ 40 dB:

| Transformation                | Result   |
| ----------------------------- | -------- |
| PNG round trip                | survives |
| JPEG quality 95 → 50          | survives |
| WebP quality 85               | survives |
| Metadata stripped / re-saved  | survives |
| Unaligned crop                | survives |
| Tight crop on the face        | survives |
| Brightness +12%, slight blur  | survives |
| Rotation 90° / 180° / 270°    | survives |
| Mirroring, and mirror + rotate | survives |
| Hand tilt ±1° to ±7° (deep scan) | survives |
| Rescale (deep scan)           | survives |
| Heavy blur, generative reconstruction | **lost** |
| Unwatermarked images, random noise | correctly reports nothing |

That last row matters most. A false positive would point an AI at an unrelated
person's consent rules, so nothing is reported unless the checksum passes **and**
the recovered payload is agreed on by the overwhelming majority of blocks.

### Entity-level protection

Faces are found by a Viola–Jones cascade evaluated in TypeScript against a
bundled OpenCV cascade — offline, no model download. The creator clicks the
person they are claiming, or drags a box. The watermark is then written more
strongly in and around that region, so a crop containing that person is likelier
to retain the locator.

### The policy engine

`evaluate(passport, operations, permit?)` is deterministic:

- any requested operation set to **deny** → `DENY`, and deny overrides
  everything else in the request
- any operation set to **permission_required** with no valid permit →
  `REQUEST_PERMISSION`
- with a valid permit → `ALLOW`
- an operation the passport does not mention fails closed; silence is not consent

A permit can unlock what needs asking. It can never unlock what was refused.

### Passports and permits

Both are Ed25519-signed over a canonical serialisation. Flipping
`"political_endorsement": "deny"` to `"allow"` invalidates the signature, which
a conforming verifier rejects. Approving a request never edits the passport —
it issues a *separate*, scoped, expiring permit bound to one requester.

Permits are checked on **every** call, not once at issue. That is what makes
revocation mean something.

### Privacy

An AI tool checking a passport receives the passport id, a pseudonymous entity
reference, the policy, and the verification result. It does not receive the
rights holder's name, contact details, account, or other images. The editor
shows the requester exactly what was withheld. If checking consent required
unmasking people, the protocol would make them less safe every time it was used.

---

## Tests

```bash
npm test              # watermark transport + policy engine + signing + intent
npm run test:e2e      # the whole scenario against a running server (47 checks)
npm run test:ui       # drives real Chrome through the demo (23 checks)
npm run test:face     # face detection, writes annotated images
```

`test:ui` needs Chrome at the macOS default path; edit `CHROME` in
`scripts/test-ui.ts` otherwise.

---

## Troubleshooting

**The dev server exits with `Failed to open database / Loading persistence
directory failed`.** That is Turbopack's build cache, not the registry. It
happens if you run `npm run build` and then `npm run dev`, or kill the server
mid-write. `npm run reset` clears it along with the demo state.

**`npm run seed` says the passport already exists.** The registry keeps state
between runs. `npm run reset`, restart, and seed again.

**Never delete `data/` while the server is running** — it holds an open SQLite
connection. Stop the server first, or just use `npm run reset`.

---

## What this does not do

Stated at greater length on `/protocol`, in the product itself.

- **It does not make existing AI tools obey anything.** A third party must
  implement the decoder and the policy protocol first. This repo ships its own
  Passport-aware editor to demonstrate how a provider would integrate it.
- **The watermark is removable.** It is a prototype transport. It survives
  re-encoding, compression, cropping, mirroring, rotation and moderate rescaling,
  but geometry is handled by *searching* for the transform rather than by being
  invariant to it — and anyone who knows the scheme can strip it. Production
  would need learned, object-aligned watermarking in a rotation-invariant domain.
- **Generative reconstruction destroys it.** Which is exactly why the check has
  to happen before the edit, not after.
- **Revocation only reaches tools that are online.** An offline copy cannot
  learn that permission was withdrawn until it reconnects.
- **It does not prove identity.** It records that someone claimed an entity and
  set rules for it. Binding a passport to a verified human is a separate problem.
- **It is not DRM.** It is an authorisation layer a cooperating AI can consult.

The correct claim is the narrow one:

> Passport-aware AI tools can detect and enforce a creator's consent
> automatically. AI tools that have not implemented the protocol cannot.

---

## Not the same question as provenance

Provenance (C2PA and friends) asks *where did this file come from, and has it
been altered?* A passport asks *what is this person's likeness allowed to be
used for, right now?* A file can have impeccable provenance and still be an edit
its subject never agreed to. The two are complementary; this project is the
second one.

---

## Where things live

Nothing important is hidden in a dependency. If you want to check a claim in
this README, these are the files that make it true.

| Path | What it is |
| ---- | ---------- |
| `src/lib/watermark/codec.ts` | The DCT watermark. Encode, decode, the geometry search, and the visualiser. |
| `src/lib/watermark/payload.ts` | The 48-bit locator wire format and its CRC. |
| `src/lib/policy.ts` | The operation vocabulary and `evaluate()` — the decision itself. |
| `src/lib/signing.ts` | Ed25519 signing and the canonical serialisation. |
| `src/lib/db.ts` | The registry: passports, permits, receipts. |
| `src/lib/intent.ts` | Prompt → operations. Rules first, LLM second and additive only. |
| `src/lib/limitations.ts` | The honest limits, as shipped content rather than a comment. |
| `src/lib/face/detect.ts` | Viola–Jones cascade evaluator. |
| `src/app/api/editor/evaluate/` | The gate an AI provider would call. |
| `src/app/api/editor/generate/` | The enforcement point — re-checks server-side. |
| `scripts/` | Every test, plus the seed. |

The two files worth reading first are `policy.ts` (what the system decides) and
`watermark/codec.ts` (how the identifier travels).

---

## Licence

**AGPL-3.0** — see [`LICENSE`](./LICENSE) and [`COPYRIGHT.md`](./COPYRIGHT.md).

Read it, run it, study it, modify it. But if you distribute it *or run a
modified version as a network service*, you must release your source under the
same terms. The network clause is deliberate: this project is a web service, and
an ordinary GPL would let someone host a modified copy commercially without
sharing anything back.

Want to use it in a closed-source product? That needs a separate licence —
[get in touch](https://github.com/cjosephsaji).

Copyright © 2026 Chris Joseph Saji.

---

## Stack

Next.js 16 · TypeScript · Tailwind 4 · sharp · `node:sqlite` · `node:crypto`
Ed25519. Everything else — the DCT watermark codec, the Haar cascade evaluator,
the intent classifier, the policy engine — is in `src/lib`.

The cascade JSON is converted from OpenCV's BSD-licensed
`haarcascade_frontalface_alt.xml` by `scripts/build-cascade.py`.
