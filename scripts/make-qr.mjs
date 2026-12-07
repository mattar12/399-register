// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
//
// Makes app/src/main/assets/disposal-qr.svg, the QR code for the troop's tree pickup sign-up
// form (register.js DISPOSAL_FORM). Generated: never edit the SVG; change the address here and
// in register.js, then run: node scripts/make-qr.mjs (needs the qrcode package: the tree lot
// app's node_modules has it, so NODE_PATH="../399 Tree Lot App/node_modules" works).
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
// NODE_PATH works for require, not import, so qrcode is loaded through require.
const QRCode = createRequire(import.meta.url)("qrcode");

const FORM = "https://forms.gle/kdxAYYjXjUQghUgS7";
// Dark green on white, error correction M, a 4 module quiet zone: scans from a phone a foot away.
const svg = await QRCode.toString(FORM, { type: "svg", errorCorrectionLevel: "M", margin: 4, color: { dark: "#0f3d2b", light: "#ffffff" } });
const out = new URL("../app/src/main/assets/disposal-qr.svg", import.meta.url);
writeFileSync(out, svg.replace("<svg", `<svg role="img" aria-label="QR code: ${FORM}"`));
console.log("wrote", out.pathname);
