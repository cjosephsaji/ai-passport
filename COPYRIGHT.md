# Copyright and licensing

**AI Passport** — a portable, machine-readable consent layer for images of people.

Copyright © 2026 **Chris Joseph Saji**. All rights reserved.

Built for the AI Passport Ideathon (Egoist Machines), Creative Track, August 2026.

---

## Licence — AGPL-3.0

This project is released under the **GNU Affero General Public License, version 3**.
The full text is in [`LICENSE`](./LICENSE). In plain terms:

**You may** read it, run it, study it, modify it, and share it.

**You must**, if you distribute it *or run a modified version as a network
service*, release your complete source under the same licence, and keep the
copyright notice intact.

The network clause (AGPL §13) is deliberate. This project is a web service, and
an ordinary GPL would let someone host a modified version commercially without
ever sharing anything back.

## Commercial licensing

If you want to use this in a closed-source or commercial product, the AGPL is
not for you — but a separate licence may be. I hold the copyright and can grant
one. Get in touch: https://github.com/cjosephsaji

## Attribution

If you build on this work, in research or otherwise, credit it as:

> Saji, Chris Joseph. *AI Passport: machine-readable consent for likeness in
> AI image editing.* 2026. https://github.com/cjosephsaji/ai-passport

## What is and isn't mine

The **implementation** is mine: the DCT watermark codec, the policy engine, the
permit and receipt model, the intent classifier, the interface, and the tests.

"AI Passport" as a **theme** was the premise of the Egoist Machines ideathon,
not my coinage.

The bundled face-detection cascade is derived from OpenCV's
`haarcascade_frontalface_alt.xml`, which is BSD-licensed and remains under its
own terms — see `scripts/build-cascade.py`.
