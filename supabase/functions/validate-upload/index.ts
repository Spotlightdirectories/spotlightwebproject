// ===============================================================
// validate-upload
//
// Single, shared checkpoint for every file the platform accepts:
// product/service images, gallery photos, cover/logo, verification
// documents, and bank payment receipts.
//
// WHY THIS EXISTS:
// Until now, each upload point (vendordashboard.js, vendor-profile.js,
// verify-badge.js, payment.js) checked file type/size only in the
// browser, using the claimed file type and only what JavaScript could
// see client-side. That can be bypassed entirely by calling Supabase
// storage directly. This function re-checks everything server-side,
// using the file's real bytes (not just its claimed type), before
// anything reaches storage.
//
// 2026-12-25 UPDATE (AI blur check, ENFORCED): product, service and
// portfolio photos are shown (shrunk to 1024px) to a small Claude model
// (AI_MODEL) with a short question about the photo's sharpness. When it
// answers "blurry" (subject out of focus / motion smear) or "soft"
// (the subject's own outline and edges look fuzzy) with high or medium
// confidence, the upload is refused with a plain "take it again, in good
// light" message. ONLY those two verdicts are enforced (owner's
// decision: the only thing to decline is a blurry photo); its other
// verdicts (dark/bright/unusable) are only written to the log
// (aiCheck:true). A "soft" verdict is IGNORED when the maths sharpness of
// the photo is high (lap >= SOFT_IGNORE_IF_LAP_AT_LEAST), because a
// wide shot with tiny screen text / sticky notes (e.g. a whole laptop)
// was wrongly refused although it was sharp (lap ~10000, vs 80-170 for
// truly blurry photos). It is fail-open: no key, a timeout
// (AI_TIMEOUT_MS) or any error simply lets the upload continue.
// The key is the Supabase secret ANTHROPIC_PHOTO_CHECK_KEY (a separate
// secret from ANTHROPIC_API_KEY, which the description generator uses).
// 2026-12-26 UPDATE (adult-content hold): the same AI call also says whether a
// public photo may be sexually explicit or suggestive. Such photos are saved
// but held for admin approval (table media_review) instead of refused.
// Switch: AI_EXPLICIT_HOLD. Fail-open if the AI check itself fails.
//
// To go back to log-only, set AI_CHECK_ENFORCE to false; to switch it
// off completely, set AI_CHECK_ENABLED to false.
// Reason: maths-based blur measures (Laplacian, Crete) alone could not
// tell blurry from sharp on real phone photos (soft backgrounds,
// night-mode grain), so a model that looks at the photo like a person is
// used, with the maths as a safety net against false refusals.
// Same day: max_tokens raised from 120 to AI_MAX_TOKENS because the
// model's own reasoning used the whole small budget and cut the answer
// off; stop_reason is logged.
//
// 2026-12-25 UPDATE (blur measure, logging only): added a second blur
// measure that does not depend on how much detail the subject has. It
// compares the photo with a slightly blurred copy of itself: a sharp
// photo changes a lot when blurred, an already-blurry one barely
// changes. Score 0 = sharp ... 1 = blurry. Logged as blur800 (on an
// 800px copy) and blurFull (on the saved-size photo). NOT enforced.
//
// 2026-12-25 UPDATE (upright photos + two-size sharpness log):
//  (1) Phones save a photo in the camera's own direction and add a
//  small EXIF "this way up" note. Re-saving the picture dropped that
//  note, so photos taken upright appeared sideways on the website and
//  app. The note is now read (readExifOrientation) and the picture is
//  turned upright (applyOrientation) BEFORE it is saved. Applies to every
//  photo category. (imagescript's own rotate() is unreliable for
//  90/270 degrees, so the turning is done by hand.)
//  (2) The photo is now shrunk to its final size FIRST, then measured
//  (lower memory use). The quality check also logs sharpness at two
//  sizes (lap = tiny 320px copy, lap800 = 800px copy) plus the photo's
//  original size and its EXIF orientation. The enforced thresholds are
//  unchanged.
//
// 2026-12-25 UPDATE (field-friendly photo size): vendors and partners
// snap photos on their phones and attach them on the go, so a normal
// phone photo (often 2.5-6 MB) must never be refused for being "too
// big". Every photo is now accepted up to MAX_PHOTO_BYTES (15 MB) and
// is shrunk and recompressed by this function (longest side 800-1600 px,
// JPEG), so the FINAL stored file stays small. A photo with an
// absurd number of pixels (over MAX_PIXELS, e.g. 50-megapixel mode) is
// refused BEFORE decoding with a plain message, to protect server
// memory. PDFs keep their own tighter cap (maxPdfBytes). Previous
// per-category caps (750 KB - 4 MB) are replaced by MAX_PHOTO_BYTES.
//
// 2026-12 UPDATE (photo quality check): product, service and portfolio
// photos now also go through a quick automatic quality check (on a
// small grey copy, ~10 ms). Only CLEARLY bad photos are refused --
// very dark, very bright / washed out, blank, or very blurry -- with a
// plain message saying what to fix, so a partner or vendor in the field
// can retake the photo on the spot instead of waiting for anyone to
// review it. Every measurement is written to the function log so the
// thresholds can be tuned from real uploads. To switch the check off,
// set QUALITY_CHECK_ENFORCE to false (it then still logs the numbers).
//
// 2026-12 UPDATE (partner photo): added the `partner_photo` category --
// the passport photo a partner uploads at signup/account setup, shown
// on the private Partners Board. Stored in the private
// partner-verifications bucket under <partner id>/photo/. Owned by a
// `partners` row. No other category was changed.
//
// 2026-12 UPDATE (video thumbnails): added the `video_thumbnail`
// category -- the cover picture a vendor chooses for their profile
// video. Stored in the public vendor-branding bucket under
// <vendor id>/video-thumbs/, with the same small card copy as other
// public photos (useful later for homepage video cards).
//
// 2026-11-10 UPDATE (card thumbnails): for public photo categories
// (product, service, portfolio, gallery, cover, logo) a small copy,
// at most THUMB_SIZE px on its longest side, is also saved at
// "thumbs/<same path>" in the same bucket. Cards on the website and
// the app show that small copy instead of the full photo, which is
// several times lighter and appears almost instantly. The original is
// stored exactly as before. If making the small copy fails, the upload
// still succeeds (cards fall back to the original).
//
// UPDATE: dropped "image/webp" from the accepted types for every
// category that goes through the decode/resize step (product, service,
// gallery, cover, logo). The imagescript library used below to
// decode+resize+recompress images has unreliable WEBP decode support.
// Every image is re-encoded as JPEG on the way out regardless of input
// type, so JPEG/PNG are the only accepted image formats.
//
// PRIOR UPDATE: verification/receipt/sponsorship_receipt categories
// accept a much larger original and are resized + recompressed like
// product/service images, so the FINAL stored file ends up small. PDFs
// bypass that step (stored as-is) and keep their own, tighter cap via
// the `maxPdfBytes` rule field.
//
// 2026-08 UPDATE: added `partner_nin` category (partner payout setup
// collects an uploaded NIN document) -- owned by a `partners` row
// instead of a `vendors` row, via the `ownerTable` rule field.
// ===============================================================

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { encode as base64Encode } from "https://deno.land/std@0.177.0/encoding/base64.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Image } from "https://deno.land/x/imagescript@1.2.15/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Longest side of the small card copy, in px. Cards show photos at
// roughly 64-200px; 480 keeps them sharp on high-density phone screens.
const THUMB_SIZE = 480;
const THUMB_QUALITY = 78;

// Largest photo accepted as sent from a phone (it is shrunk afterwards).
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
// Largest photo, in pixels, that is decoded (about 30 megapixels).
// Normal phone cameras are 12-24 MP; 50 MP modes are refused up front.
const MAX_PIXELS = 30_000_000;

// ===============================================================
// AI PHOTO CHECK (2026-12-25) -- see header.
// ===============================================================
const AI_CHECK_ENABLED = true;
const AI_CHECK_ENFORCE = true; // false = log only, never refuse
const AI_MODEL = "claude-haiku-5-5";
const AI_TIMEOUT_MS = 12000;
const AI_MAX_TOKENS = 1500;
const AI_SIDE = 1024;
// A "soft" verdict is ignored when the 320px Laplacian sharpness (lap)
// is at least this high (clearly sharp photo). "blurry" is never ignored.
const SOFT_IGNORE_IF_LAP_AT_LEAST = 1000;
// 2026-12-26: photos that may be sexually explicit are NOT refused. They are
// saved, kept off the public pages and put on the admin "Media Review" list.
// false = never hold (switch off).
const AI_EXPLICIT_HOLD = true;
const AI_HELD_MESSAGE =
  "Thank you. This photo is being checked by our team and will appear within 24 hours.";
const AI_BLUR_MESSAGE =
  "This photo is too blurry. Hold your phone steady with both hands, tap the screen to focus, and take it in good light (near a window, outdoors or under a bright lamp) — dim light causes blurry photos. Then take it again.";
function buildAiPrompt(checkBlur: boolean): string {
  const blurPart = checkBlur
    ? "Question 1 (sharpness): judge only the sharpness and technical quality of the photo, not the product. " +
      "Be lenient about a soft or blurred BACKGROUND, plain backgrounds, grain from night mode and ordinary indoor lighting. " +
      "Judge the MAIN SUBJECT by its own outline and edges. " +
      "Say 'blurry' when the main subject is out of focus or smeared by motion so its details cannot be made out. " +
      "Say 'soft' only when the subject's own outline and edges look fuzzy and a picture or large printed text ON it cannot be made out. " +
      "Do NOT count tiny text (text on a computer screen, sticky notes, small captions, fine print) as a reason for 'soft' or 'blurry': " +
      "in a photo of a whole object such as a laptop, a shelf or a room, tiny text is naturally too small to read even when the photo is sharp. " +
      "Say 'dark' only when the subject is too dark to see properly, 'bright' only when it is washed out, " +
      "and 'unusable' when it clearly shows no recognisable product, service or work (for example a covered lens, floor, or random scene). " +
      "Otherwise say 'ok' (the subject is in sharp focus). "
    : "Question 1 (sharpness): do not judge sharpness or quality; always set verdict to 'ok'. ";
  return (
    "You are checking a photo a small business owner took with their phone for a business listing. Answer two separate questions. " +
    blurPart +
    "Question 2 (adult content): say 'explicit' when the photo shows nudity, exposed genitals or breasts, or a sexual act or sexual pose. " +
    "Say 'suggestive' when a person is shown in swimwear, underwear or lingerie, or with large areas of bare skin in a revealing or sexual way. " +
    "Say 'none' for everything else, including ordinary clothing, food, products, babies, and medical or body-care items that show no nudity. " +
    "Answer straight away, without thinking out loud. Reply with ONLY a JSON object on one line: " +
    '{"verdict":"ok|soft|blurry|dark|bright|unusable","explicit":"none|suggestive|explicit","confidence":"high|medium|low","reason":"max 12 words"}'
  );
}

async function aiPhotoCheck(
  img: Image,
  checkBlur: boolean
): Promise<{
  verdict: string;
  explicit: string;
  confidence: string;
  reason: string;
  ms: number;
  inTok: number | null;
  outTok: number | null;
  stop: string | null;
} | null> {
  const key = Deno.env.get("ANTHROPIC_PHOTO_CHECK_KEY");
  if (!key) {
    console.log(JSON.stringify({ aiCheck: true, error: "no_key" }));
    return null;
  }
  const started = Date.now();
  const small = shrinkTo(img, AI_SIDE);
  const flat = new Image(small.width, small.height);
  flat.fill(0xffffffff);
  flat.composite(small, 0, 0);
  const jpg = await flat.encodeJPEG(75);
  const data = base64Encode(jpg);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: AI_MODEL,
        max_tokens: AI_MAX_TOKENS,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: "image/jpeg", data },
              },
              { type: "text", text: buildAiPrompt(checkBlur) },
            ],
          },
        ],
      }),
      signal: ctrl.signal,
    });
    const ms = Date.now() - started;
    if (!res.ok) {
      const errText = (await res.text()).slice(0, 200);
      console.log(
        JSON.stringify({ aiCheck: true, error: `http_${res.status}`, detail: errText, ms })
      );
      return null;
    }
    const out = await res.json();
    const textBlock = (out.content || []).find(
      (b: { type: string }) => b.type === "text"
    );
    const raw: string = textBlock?.text || "";
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) {
      console.log(
        JSON.stringify({
          aiCheck: true,
          error: "unparsable",
          raw: raw.slice(0, 160),
          stop: out.stop_reason ?? null,
          outTok: out.usage?.output_tokens ?? null,
          ms,
        })
      );
      return null;
    }
    const parsed = JSON.parse(m[0]);
    return {
      verdict: String(parsed.verdict || ""),
      explicit: String(parsed.explicit || "none"),
      confidence: String(parsed.confidence || ""),
      reason: String(parsed.reason || "").slice(0, 120),
      ms,
      inTok: out.usage?.input_tokens ?? null,
      outTok: out.usage?.output_tokens ?? null,
      stop: out.stop_reason ?? null,
    };
  } catch (e) {
    console.log(
      JSON.stringify({
        aiCheck: true,
        error: e instanceof Error ? e.name : "error",
        ms: Date.now() - started,
      })
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Reads width/height from the file header (JPEG or PNG) without
// decoding the picture. Returns null if it cannot tell.
function readDimensions(b: Uint8Array): { w: number; h: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50) {
    const w = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0;
    const h = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
    return { w, h };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      }
      i += 2 + len;
    }
  }
  return null;
}

// Reads the EXIF "this way up" note (1-8) from a JPEG. 1 = no turn needed.
function readExifOrientation(b: Uint8Array): number {
  if (!(b[0] === 0xff && b[1] === 0xd8)) return 1;
  let i = 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if (m === 0xda || m === 0xd9) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (
      m === 0xe1 &&
      b[i + 4] === 0x45 &&
      b[i + 5] === 0x78 &&
      b[i + 6] === 0x69 &&
      b[i + 7] === 0x66 &&
      b[i + 8] === 0 &&
      b[i + 9] === 0
    ) {
      const t = i + 10;
      const le = b[t] === 0x49 && b[t + 1] === 0x49;
      const u16 = (o: number) =>
        le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1];
      const u32 = (o: number) =>
        le
          ? (b[t + o] |
              (b[t + o + 1] << 8) |
              (b[t + o + 2] << 16) |
              (b[t + o + 3] << 24)) >>>
            0
          : ((b[t + o] << 24) |
              (b[t + o + 1] << 16) |
              (b[t + o + 2] << 8) |
              b[t + o + 3]) >>>
            0;
      const ifd = u32(4);
      const n = Math.min(u16(ifd), 64);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

// Turns/mirrors the picture so it appears the way the phone showed it.
// (imagescript's own rotate() is unreliable for 90/270, so it is done by hand.)
function applyOrientation(img: Image, o: number): Image {
  if (o <= 1 || o > 8) return img;
  const W = img.width;
  const H = img.height;
  const swap = o >= 5;
  const OW = swap ? H : W;
  const OH = swap ? W : H;
  const out = new Image(OW, OH);
  const src = img.bitmap;
  const dst = out.bitmap;
  for (let oy = 0; oy < OH; oy++) {
    for (let ox = 0; ox < OW; ox++) {
      let sx: number;
      let sy: number;
      switch (o) {
        case 2:
          sx = W - 1 - ox;
          sy = oy;
          break;
        case 3:
          sx = W - 1 - ox;
          sy = H - 1 - oy;
          break;
        case 4:
          sx = ox;
          sy = H - 1 - oy;
          break;
        case 5:
          sx = oy;
          sy = ox;
          break;
        case 6:
          sx = oy;
          sy = H - 1 - ox;
          break;
        case 7:
          sx = W - 1 - oy;
          sy = H - 1 - ox;
          break;
        default:
          sx = W - 1 - oy;
          sy = ox;
      }
      const s = (sy * W + sx) * 4;
      const d = (oy * OW + ox) * 4;
      dst[d] = src[s];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s + 2];
      dst[d + 3] = src[s + 3];
    }
  }
  return out;
}

// ===============================================================
// PHOTO QUALITY CHECK (2026-12)
//
// Measures, on small grey copies of the (already shrunk) photo:
//   mean  average brightness 0-255
//   std   spread of brightness (very low = blank / flat picture)
//   lap   variance of the Laplacian (very low = blurry, no fine detail)
// measured at 320px (enforced) and 800px (logged only, for tuning).
// Only clearly bad photos are refused.
// ===============================================================
const QUALITY_CHECK_ENFORCE = true;
const QC_MAX_SIDE = 320;
const QC_MID_SIDE = 800; // logged only
const QC_MIN_MEAN = 25; // below = too dark
const QC_MAX_MEAN = 240; // above = too bright / washed out
const QC_MIN_STD = 8; // below = blank / flat
const QC_MIN_LAP = 10; // below = too blurry

function shrinkTo(src: Image, side: number): Image {
  const c = src.clone();
  if (c.width > side || c.height > side) {
    if (c.width > c.height) c.resize(side, Image.RESIZE_AUTO);
    else c.resize(Image.RESIZE_AUTO, side);
  }
  return c;
}

function greyStats(small: Image) {
  // transparent areas count as white, same as the stored copy
  const flat = new Image(small.width, small.height);
  flat.fill(0xffffffff);
  flat.composite(small, 0, 0);

  const w = flat.width;
  const h = flat.height;
  const px = flat.bitmap;
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    const v = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
    g[i] = v;
    sum += v;
  }
  const mean = sum / g.length;

  let sq = 0;
  for (let i = 0; i < g.length; i++) {
    const d = g[i] - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / g.length);

  let lapSum = 0;
  let lapSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      lapSum += l;
      lapSq += l * l;
      n++;
    }
  }
  const lapMean = n ? lapSum / n : 0;
  const lap = n ? lapSq / n - lapMean * lapMean : 0;
  return { mean, std, lap };
}

// Blur score that does not depend on how much detail the subject has
// (idea: Crete et al. 2007). Compares the photo's pixel-to-pixel
// changes with those of a 3x3-blurred copy. 0 = sharp ... 1 = blurry.
// LOGGING ONLY for now.
function blurScore(src: Image): number {
  const w = src.width;
  const h = src.height;
  const p = src.bitmap;
  const g = new Float32Array(w * h);
  for (let i = 0, q = 0; i < g.length; i++, q += 4) {
    const a = p[q + 3] / 255;
    g[i] =
      (0.299 * p[q] + 0.587 * p[q + 1] + 0.114 * p[q + 2]) * a + 255 * (1 - a);
  }
  const b = new Float32Array(g.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += g[yy * w + xx];
          n++;
        }
      }
      b[y * w + x] = s / n;
    }
  }
  let sF = 0;
  let sV = 0;
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const dFx = Math.abs(g[i] - g[i + 1]);
      const dFy = Math.abs(g[i] - g[i + w]);
      const dBx = Math.abs(b[i] - b[i + 1]);
      const dBy = Math.abs(b[i] - b[i + w]);
      sF += dFx + dFy;
      sV += Math.max(0, dFx - dBx) + Math.max(0, dFy - dBy);
    }
  }
  return sF ? 1 - sV / sF : 1;
}

function measureQuality(img: Image) {
  const mid = shrinkTo(img, QC_MID_SIDE);
  const s800 = greyStats(mid);
  const blur800 = blurScore(mid);
  const blurFull = blurScore(img);
  const small = shrinkTo(mid, QC_MAX_SIDE);
  const { mean, std, lap } = greyStats(small);

  let problem: string | null = null;
  if (mean < QC_MIN_MEAN) {
    problem =
      "This photo is too dark. Move to better light (near a window or outdoors) and take it again.";
  } else if (mean > QC_MAX_MEAN) {
    problem =
      "This photo is too bright or washed out. Avoid direct flash or harsh sunlight and take it again.";
  } else if (std < QC_MIN_STD) {
    problem =
      "This photo looks blank or has almost no detail. Make sure the product or service fills the frame and take it again.";
  } else if (lap < QC_MIN_LAP) {
    problem = AI_BLUR_MESSAGE;
  }

  return {
    mean: Math.round(mean),
    std: Math.round(std * 10) / 10,
    lap: Math.round(lap * 10) / 10,
    lap800: Math.round(s800.lap * 10) / 10,
    blur800: Math.round(blur800 * 1000) / 1000,
    blurFull: Math.round(blurFull * 1000) / 1000,
    problem,
  };
}

// ===============================================================
// RULES PER UPLOAD CATEGORY
// ===============================================================

type Rule = {
  allowedTypes: string[];
  maxBytes: number; // cap for images (and for PDFs, when maxPdfBytes isn't set)
  maxPdfBytes?: number; // separate, tighter cap for PDFs — they are stored as-is, never compressed
  minWidth?: number;
  minHeight?: number;
  resizeTo?: number; // longest side, in px — images only
  bucket: string;
  folder: string; // subfolder inside the owner's own bucket path
  isPublic: boolean; // false for private buckets (verification docs, receipts) — no public URL exists for these
  ownerTable?: "vendors" | "partners"; // which table owns the uploader — defaults to "vendors" (every category except partner_nin)
  thumbnail?: boolean; // also save a small card copy at thumbs/<path> (2026-11-10)
  qualityCheck?: boolean; // refuse clearly bad photos (too dark/bright/blank/blurry) (2026-12)
  explicitCheck?: boolean; // hold photos that may be sexually explicit for admin approval (2026-12-26)
};

const RULES: Record<string, Rule> = {
  product: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    minWidth: 800,
    minHeight: 800,
    resizeTo: 1600,
    bucket: "vendor-gallery",
    folder: "products",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
    qualityCheck: true,
  },
  service: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    minWidth: 800,
    minHeight: 800,
    resizeTo: 1600,
    bucket: "vendor-gallery",
    folder: "services",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
    qualityCheck: true,
  },
  gallery: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    resizeTo: 1200,
    bucket: "vendor-branding",
    folder: "gallery",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
  },
  portfolio: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    minWidth: 800,
    minHeight: 800,
    resizeTo: 1600,
    bucket: "vendor-gallery",
    folder: "portfolio",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
    qualityCheck: true,
  },
  cover: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    resizeTo: 1200,
    bucket: "vendor-branding",
    folder: "cover",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
  },
  logo: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    resizeTo: 1200,
    bucket: "vendor-branding",
    folder: "logo",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
  },
  video_thumbnail: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    resizeTo: 1280,
    bucket: "vendor-branding",
    folder: "video-thumbs",
    isPublic: true,
    thumbnail: true,
    explicitCheck: true,
  },
  verification: {
    allowedTypes: ["image/jpeg", "image/png", "application/pdf"],
    maxBytes: MAX_PHOTO_BYTES,
    maxPdfBytes: 2 * 1024 * 1024,
    resizeTo: 1600,
    bucket: "vendor-verifications",
    folder: "documents",
    isPublic: false,
  },
  receipt: {
    allowedTypes: ["image/jpeg", "image/png", "application/pdf"],
    maxBytes: MAX_PHOTO_BYTES,
    maxPdfBytes: 2 * 1024 * 1024,
    resizeTo: 1600,
    bucket: "payment-receipts",
    folder: "bank-receipts",
    isPublic: false,
  },
  sponsorship_receipt: {
    allowedTypes: ["image/jpeg", "image/png", "application/pdf"],
    maxBytes: MAX_PHOTO_BYTES,
    maxPdfBytes: 2 * 1024 * 1024,
    resizeTo: 1600,
    bucket: "sponsorship-receipts",
    folder: "bank-receipts",
    isPublic: false,
  },
  partner_nin: {
    allowedTypes: ["image/jpeg", "image/png", "application/pdf"],
    maxBytes: MAX_PHOTO_BYTES,
    maxPdfBytes: 2 * 1024 * 1024,
    resizeTo: 1600,
    bucket: "partner-verifications",
    folder: "nin",
    isPublic: false,
    ownerTable: "partners",
  },
  partner_photo: {
    allowedTypes: ["image/jpeg", "image/png"],
    maxBytes: MAX_PHOTO_BYTES,
    resizeTo: 800,
    bucket: "partner-verifications",
    folder: "photo",
    isPublic: false,
    ownerTable: "partners",
  },
};

function detectRealType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    return "application/pdf";
  }
  return null;
}

function extensionFor(type: string): string {
  if (type === "image/jpeg") return "jpg";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  if (type === "application/pdf") return "pdf";
  return "bin";
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1)}MB`;
  }
  return `${(bytes / 1024).toFixed(0)}KB`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ success: false, error: "Method not allowed" }),
      { status: 405, headers: corsHeaders }
    );
  }

  try {
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing authorization." }),
        { status: 401, headers: corsHeaders }
      );
    }

    const token = authHeader.replace("Bearer ", "");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: userData, error: authError } = await supabase.auth.getUser(
      token
    );

    if (authError || !userData?.user) {
      return new Response(
        JSON.stringify({ success: false, error: "Not authenticated." }),
        { status: 401, headers: corsHeaders }
      );
    }

    const body = await req.json();
    const { category, fileName, fileBase64 } = body;

    if (!category || !RULES[category]) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Unknown upload category: ${category}`,
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    if (!fileBase64) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Missing file data.",
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    const rule = RULES[category];

    let ownerId: string;

    if (rule.ownerTable === "partners") {
      const { data: partnerRow, error: partnerLookupError } = await supabase
        .from("partners")
        .select("id")
        .eq("user_id", userData.user.id)
        .maybeSingle();

      if (partnerLookupError || !partnerRow) {
        return new Response(
          JSON.stringify({ success: false, error: "Partner record not found." }),
          { status: 403, headers: corsHeaders }
        );
      }
      ownerId = partnerRow.id;
    } else {
      const { data: vendorRow, error: vendorLookupError } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", userData.user.id)
        .maybeSingle();

      if (vendorLookupError || !vendorRow) {
        return new Response(
          JSON.stringify({ success: false, error: "Vendor record not found." }),
          { status: 403, headers: corsHeaders }
        );
      }
      ownerId = vendorRow.id;
    }

    const bytes = Uint8Array.from(atob(fileBase64), (c) => c.charCodeAt(0));

    const realType = detectRealType(bytes);

    if (!realType || !rule.allowedTypes.includes(realType)) {
      return new Response(
        JSON.stringify({
          success: false,
          error:
            realType === "image/webp"
              ? "WEBP is not supported for this upload — please use JPG or PNG."
              : "File type not recognized or not allowed for this upload type.",
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    const effectiveMaxBytes =
      realType === "application/pdf" && rule.maxPdfBytes
        ? rule.maxPdfBytes
        : rule.maxBytes;

    if (bytes.length > effectiveMaxBytes) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `File exceeds the ${formatSize(
            effectiveMaxBytes
          )} limit for this upload type.`,
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    let finalBytes = bytes;
    let finalType = realType;
    // The processed (resized, white-backed) photo, kept so the small
    // card copy can be made from it after the original is stored.
    let processed: Image | null = null;
    let holdReason: string | null = null; // set when the photo must wait for admin approval

    if (realType !== "application/pdf") {
      // Refuse absurdly large pictures BEFORE decoding (protects memory).
      const dims = readDimensions(bytes);
      if (dims && dims.w * dims.h > MAX_PIXELS) {
        return new Response(
          JSON.stringify({
            success: false,
            error:
              "This photo is extremely large. Please lower your camera resolution (or pick a normal photo) and try again.",
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      let img: Image;

      try {
        img = await Image.decode(bytes);
      } catch {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Could not read image file. Please try a different JPG or PNG.",
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      const originalW = img.width;
      const originalH = img.height;

      if (
        (rule.minWidth && img.width < rule.minWidth) ||
        (rule.minHeight && img.height < rule.minHeight)
      ) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Image must be at least ${rule.minWidth}x${rule.minHeight}px.`,
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      // Shrink to the final size first (also lowers memory use).
      if (
        rule.resizeTo &&
        (img.width > rule.resizeTo || img.height > rule.resizeTo)
      ) {
        if (img.width > img.height) {
          img.resize(rule.resizeTo, Image.RESIZE_AUTO);
        } else {
          img.resize(Image.RESIZE_AUTO, rule.resizeTo);
        }
      }

      // Turn the photo upright using the phone's EXIF note (2026-12-25).
      // A failure here never blocks the upload: the photo is then kept as is.
      let exifOrientation = 1;
      if (realType === "image/jpeg") {
        try {
          exifOrientation = readExifOrientation(bytes);
          img = applyOrientation(img, exifOrientation);
        } catch (oErr) {
          console.error("Orientation error (upload continues):", oErr);
        }
      }

      // Photo quality check (2026-12). Never lets a failure of the check
      // itself block an upload: if measuring throws, the photo goes through.
      let qLap = 0;
      if (rule.qualityCheck) {
        // 320px Laplacian sharpness, kept for the AI step below (0 if the
        // measuring failed, which means a "soft" verdict is then enforced).
        try {
          const q = measureQuality(img);
          qLap = q.lap;
          console.log(
            JSON.stringify({
              imgQuality: true,
              category,
              mean: q.mean,
              std: q.std,
              lap: q.lap,
              lap800: q.lap800,
              blur800: q.blur800,
              blurFull: q.blurFull,
              origW: originalW,
              origH: originalH,
              exif: exifOrientation,
              refused: QUALITY_CHECK_ENFORCE && !!q.problem,
            })
          );
          if (QUALITY_CHECK_ENFORCE && q.problem) {
            return new Response(
              JSON.stringify({ success: false, error: q.problem }),
              { status: 400, headers: corsHeaders }
            );
          }
        } catch (qErr) {
          console.error("Quality check error (upload continues):", qErr);
        }

      }

        // AI photo check (2026-12-25). A "blurry" verdict, or a "soft"
        // verdict on a photo whose maths sharpness is NOT high, with high or
        // medium confidence refuses the upload (when AI_CHECK_ENFORCE).
        // Fail-open: any problem lets the upload continue.
        if (AI_CHECK_ENABLED && (rule.qualityCheck || rule.explicitCheck)) {
          try {
            const ai = await aiPhotoCheck(img, !!rule.qualityCheck);
            if (ai) {
              const confident =
                ai.confidence === "high" || ai.confidence === "medium";
              const refuse =
                !!rule.qualityCheck &&
                AI_CHECK_ENFORCE &&
                confident &&
                (ai.verdict === "blurry" ||
                  (ai.verdict === "soft" && qLap < SOFT_IGNORE_IF_LAP_AT_LEAST));
              console.log(
                JSON.stringify({
                  aiCheck: true,
                  category,
                  verdict: ai.verdict,
                  confidence: ai.confidence,
                  reason: ai.reason,
                  ms: ai.ms,
                  inTok: ai.inTok,
                  outTok: ai.outTok,
                  stop: ai.stop,
                  lap: qLap,
                  refused: refuse,
                  explicit: ai.explicit,
                })
              );
              if (refuse) {
                return new Response(
                  JSON.stringify({
                    success: false,
                    error: AI_BLUR_MESSAGE,
                  }),
                  { status: 400, headers: corsHeaders }
                );
              }
              if (
                AI_EXPLICIT_HOLD &&
                rule.explicitCheck &&
                (ai.explicit === "explicit" ||
                  (ai.explicit === "suggestive" && confident))
              ) {
                holdReason = `AI: ${ai.explicit} (${ai.confidence}) - ${ai.reason}`.slice(0, 200);
                console.log(
                  JSON.stringify({ aiHold: true, category, explicit: ai.explicit, confidence: ai.confidence })
                );
              }
            }
          } catch (aiErr) {
            console.error("AI check error (upload continues):", aiErr);
          }
        }

      const whiteBackground = new Image(img.width, img.height);
      whiteBackground.fill(0xffffffff);
      whiteBackground.composite(img, 0, 0);

      finalBytes = await whiteBackground.encodeJPEG(80);
      finalType = "image/jpeg";
      processed = whiteBackground;
    }

    const ext = extensionFor(finalType);
    const safeName = (fileName || "file").replace(/[^a-zA-Z0-9.-]/g, "_");
    const path = `${ownerId}/${rule.folder}/${Date.now()}-${safeName}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from(rule.bucket)
      .upload(path, finalBytes, {
        contentType: finalType,
        upsert: true,
      });

    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      return new Response(
        JSON.stringify({ success: false, error: "Upload failed." }),
        { status: 500, headers: corsHeaders }
      );
    }

    // Small card copy (2026-11-10). Never blocks the upload: if it
    // fails, cards simply fall back to the original photo.
    if (rule.thumbnail && processed) {
      try {
        const thumb = processed.clone();
        if (thumb.width > THUMB_SIZE || thumb.height > THUMB_SIZE) {
          if (thumb.width > thumb.height) {
            thumb.resize(THUMB_SIZE, Image.RESIZE_AUTO);
          } else {
            thumb.resize(Image.RESIZE_AUTO, THUMB_SIZE);
          }
        }
        const thumbBytes = await thumb.encodeJPEG(THUMB_QUALITY);
        const { error: thumbError } = await supabase.storage
          .from(rule.bucket)
          .upload(`thumbs/${path}`, thumbBytes, {
            contentType: "image/jpeg",
            upsert: true,
          });
        if (thumbError) console.error("Thumbnail upload error:", thumbError);
      } catch (thumbErr) {
        console.error("Thumbnail error:", thumbErr);
      }
    }

    const { data: publicUrlData } = rule.isPublic
      ? supabase.storage.from(rule.bucket).getPublicUrl(path)
      : { data: { publicUrl: null } };

    // Photo that may be sexually explicit: kept off the public pages and
    // put on the admin Media Review list. If it cannot be recorded, the
    // upload is cancelled (we never let an unrecorded flagged photo through).
    if (holdReason && rule.ownerTable !== "partners") {
      const { error: holdError } = await supabase.from("media_review").insert({
        vendor_id: ownerId,
        kind: "image",
        category,
        bucket: rule.bucket,
        path,
        public_url: publicUrlData.publicUrl,
        reason: holdReason,
      });
      if (holdError) {
        console.error("media_review insert failed:", holdError);
        await supabase.storage.from(rule.bucket).remove([path, `thumbs/${path}`]);
        return new Response(
          JSON.stringify({
            success: false,
            error: "We could not process this photo right now. Please try again in a moment.",
          }),
          { status: 500, headers: corsHeaders }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          path,
          publicUrl: publicUrlData.publicUrl,
          held: true,
          message: AI_HELD_MESSAGE,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        path,
        publicUrl: publicUrlData.publicUrl,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("validate-upload error:", err);
    return new Response(
      JSON.stringify({ success: false, error: "Unexpected server error." }),
      { status: 500, headers: corsHeaders }
    );
  }
});

