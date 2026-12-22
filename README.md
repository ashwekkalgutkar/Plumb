# Plumb

**Squat analysis that shows its proof.**

Plumb is a browser-local side-view barbell squat analysis prototype. It identifies complete reps,
draws pose and bar evidence over the source video, evaluates configurable rules deterministically,
and makes uncertain evidence explicit. It does not make medical or injury claims.

**Live demo:** [squats-measuring.vercel.app](https://squats-measuring.vercel.app)  
The production deployment now includes the M2–M6 analysis, rulebook, method, and 30-frame Accuracy
tool. Video and annotations remain local to the browser.

## Screenshots

These are real browser captures of the current local build. The result, evidence, and suitability
captures show only the paper UI panels; video pixels are intentionally excluded. No separate
unsuitable clip was supplied, so the last image is labeled as the actual suitability downgrade
from the supplied single-lifter clip—not as an unsuitable-video result.

| Upload | Results |
| --- | --- |
| ![Plumb upload screen](./public/screenshots/upload.png) | ![Rep results and timeline](./public/screenshots/results.png) |
| **Evidence view** | **Rulebook** |
| ![Finding with verdict, measurement, tolerance, reference, and timestamp](./public/screenshots/evidence-view.png) | ![Editable rulebook](./public/screenshots/rulebook.png) |
| **Method & limits** | **Suitability gate — downgrade, not a second-person finding** |
| ![Method pipeline and original diagrams](./public/screenshots/method.png) | ![Suitability downgrade with uncertainty reason](./public/screenshots/suitability-downgrade.png) |

## Run locally

Requirements: Node.js 20+ and npm.

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`. To validate:

```powershell
npm run typecheck
npm run test
npm run build
```

Copy `.env.example` to `.env.local` only to configure the optional explanation provider:

| Variable | Purpose |
| --- | --- |
| `LLM_API_KEY` | Server-only provider key |
| `LLM_MODEL` | Server-only model name |
| `LLM_BASE_URL` | Optional OpenAI-compatible endpoint |

Without a key, explanations use deterministic template feedback. Never put these values in
`NEXT_PUBLIC_*` variables.

## Architecture and data flow

1. **Probe and suitability:** validate video limits and screen for view, person, feet, squat, and
   bar evidence. Refuse or downgrade with the observed reason before trusting measurements.
2. **Decode locally:** read video frames in the browser and keep their real media timestamps.
3. **Pose:** run MediaPipe Pose Landmarker Heavy through `PoseProvider` (Worker-first, with a
   main-thread fallback); choose the camera-facing side once for the whole clip.
4. **Bar:** suggest a near-plate center, ask the lifter to confirm or correct it, then track from
   that seed. Lost samples break the path rather than being invented or interpolated.
5. **Reps and measurements:** use smoothed hip motion and standing-return hysteresis to exclude
   walkout, racking, and partial movements. Pure TypeScript computes measurements and uncertainty.
6. **Rules and explanation:** `skills/squat/rules.yaml` is canonical rule metadata. Deterministic
   TypeScript owns every verdict; the optional `/api/explain` receives only structured analysis,
   rule metadata, and `skills/squat/SKILL.md`, never video or frames. Zod validates responses;
   failures disclose deterministic template feedback.

All video decoding, frames, pose landmarks, bar samples, annotations, and rule evaluations stay in
the browser. Model/runtime assets are fetched by the browser from MediaPipe endpoints. Only a
user-requested explanation sends structured measurements and findings to this app’s server and,
if configured, the selected model provider.

## Accuracy spot check

The user hand-labeled 30 frames from the one supplied video. These figures describe that video and
those labels only; they are not general model-accuracy claims:

| Comparison | Result | Caveat |
| --- | --- | --- |
| Hip joint center | 29.5 px mean; 8.9 px median error | Pose estimate vs. hand label |
| Knee joint center | 11.4 px mean; 6.3 px median | Includes 9 low-visibility estimates |
| Ankle joint center | 27.9 px mean; 15.2 px median | Includes 7 low-visibility estimates |
| Near-plate center candidate | 75.8 px mean; 23.6 px median | Detector candidate only; not tracker accuracy |
| Depth proxy | 27/29 comparable calls agreed (93.1%) | Joint-center order is only a proxy for visible hip-crease/kneecap landmarks; 2 disagreements and 1 manually uncertain call |

The suitability check downgraded because overlapping pose candidates were ambiguous in 6 of 30
sampled frames. This does **not** establish a second person; the user confirmed the video has one
lifter. See [BUILD_LOG.md](./BUILD_LOG.md) for the reported frame details and verification record.

## Costs and time

- No live LLM request was made during verification; `LLM_API_KEY` was unset.
- Vercel and provider billing data was not available, so a total dollar cost cannot be verified.
- Elapsed project window through final browser verification: about 4 hours 47 minutes
  (17:36–22:23 IST on 2026-12-22). This is wall-clock time, not focused coding time.

## Known limits

- Only the supplied side-view sample was available for real-video verification. No second
  independent good clip or truly unsuitable clip was supplied; suitability edge cases were also
  tested with synthetic frames.
- Occlusion, camera angle, lighting, clothing, body proportions, and motion blur can reduce
  landmark and tracking reliability. Image joint centers are estimates, not anatomical surface
  measurements.
- The depth comparison is a proxy; the plate error is for the detector candidate, not the tracker.
- Side-view footage cannot establish every criterion. Unsupported or unimplemented measurements
  remain **Cannot assess**; uncertainty-flipped verdicts are downgraded.
- Pose and suitability judgments remain estimates; review each call’s evidence rather than treating
  this prototype as an authoritative assessment.

## AI use

Copilot SDK in VS Code assisted with implementation, tests, and documentation; see
[AI_USE_LOG.md](./AI_USE_LOG.md). MediaPipe inference runs locally in the browser. The optional
LLM explanation is not verdict-authoritative and was not live-tested for this build. No code was
copied from other submissions.
