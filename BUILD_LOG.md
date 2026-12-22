# Plumb — Build Log

Real timestamps (IST, +05:30). Every decision, verification run, and agent mistake caught and fixed is recorded here.

## 2026-12-22 17:36:26 +05:30 — Session start & discovery
- Read all 38 pages of `docs/AI_Engineer_Hiring_Assignment.pdf` (reference pages 1–35 = PDF pages 4–38).
- Inspected sample video `docs/vidssave.com Back Squat (side view) 720P.mp4`:
  - Portrait ~8 s clip, 2 complete reps facing left (`side = 'left'`).
  - Large black bumper plate occludes shoulder, arm, and head/face across most of both reps → `eye_gaze` must return `Cannot assess`, upper-body angles must degrade explicitly when visibility drops.
  - Bright metallic bar end inside solid black plate provides strong circular tracking target; vertical black rack upright is a nearby distractor to avoid.
  - Lower body (hip, knee, ankle, heel, toe) is unobstructed and clearly visible.
- Environment check: Node `v20.11.1`, npm `10.2.4`, Git `2.41.0`, no `ffprobe`, no `vercel` global CLI, no `LLM_*` env vars set.

## 2026-12-22 17:55:50 +05:30 — Plan approved & AGENTS.md updated
- Updated `AGENTS.md` with all 8 user amendments:
  1. `/api/explain` receives `SKILL.md` alongside rule metadata.
  2. Number validator allows measurements, `our_tolerance`, `source_value`, rep numbers, timestamps, frame numbers, and valid reference pages.
  3. Suitability gate runs first (refuse or downgrade with explicit reason).
  4. Real frame timestamps invariant; never count walkout, racking, or partial movements as reps.
  5. Exact verdict labels: `"Meets standard"`, `"Does not meet standard"`, `"Cannot assess"`.
  6. `"Cannot assess"` color updated to `#7A5F14`; verdict text shown only on paper backgrounds, never on the dark video stage.
  7. Non-blocking milestone explanations/questions.
  8. Deploy as soon as the first working overlay (M1) is verified.
- Beginning M1 scaffold (Next.js 15 + TypeScript + Tailwind v4 + Vitest).

## Agent mistakes caught & fixed
- `2026-12-22 17:43 +05:30`: Initial `write_file` call for `plan.md` included an invalid `RequestFeedbackSummary` field in `ArtifactMetadata`; fixed immediately and wrote valid artifact metadata.

## 2026-12-22 18:33:41 +05:30 — M1 sample overlay verified in browser
- Uploaded the supplied sample in the local browser. Offline decode completed with 189 frames and a measured 24 fps; MediaPipe Pose Landmarker Heavy completed on the `worker-gpu` backend and locked the camera-facing side to `left`.
- Confirmed the synchronized pose overlay on the real video at 2.50 s, including observed solid geometry and estimated dashed geometry. Saved the browser screenshot at `evidence/m1-sample-overlay.png`.
- Passed `npm run typecheck` and the complete Vitest suite (3 files, 11 tests).
- The first production build failed with `EPERM` opening `.next/trace` while the dev server was running. Stopped that server and restarted `npm run build`; the retry is still running and must be checked before deployment.
- Fixed the rep detector's trailing-partial regression: descent backtracking now stops at the hysteresis exit threshold so a new partial cannot be merged into the previous complete rep. The focused test now verifies the ignored segment starts no earlier than the complete rep's end.
- Fixed the upload stall: URL cleanup on `[videoUrl]` change was aborting the newly assigned analysis controller, and the abort handler intentionally returned without an error. URL revocation and unmount cancellation now have separate effects. Also register decoder load handlers before assigning its source and resolve immediately if data is already ready.

### Mistakes caught during M1 verification
- Initially suspected the decoder was missing the media `loadeddata` event. Browser instrumentation showed `loadeddata` and canvas initialization succeeded but the first seek never began; the actual cause was the controller abort in the URL effect cleanup. Corrected the root cause and verified the real clip progressed through decoding and pose inference.
- The initial attempt to stop the dev server ended its shell session but left its Node processes alive. Identified the exact project `next dev` PIDs and stopped only those processes; `npm run build` then completed successfully, including type validation, static generation, and trace collection.

## 2026-12-22 18:43:58 +05:30 — M1 production verification
- `npm run build` passed with no code errors after the lingering dev server was stopped.
- Authenticated the Vercel CLI with the existing account and deployed M1 to production. Deployment reached `READY`; `https://squats-measuring.vercel.app` returned HTTP 200 and rendered in the browser.
- `vercel curl` created an Automation Protection Bypass entry in the Vercel project. The account settings page requires a separate Vercel browser login, and the CLI requires the bypass secret to revoke it; no secret was exposed in this session. The bypass entry remains to be revoked by the account owner. Vercel also recommended enabling 2FA.

## 2026-12-22 19:15:42 +05:30 — M2 browser analysis verified
- Re-uploaded the supplied clip in the browser after the suitability and result-display changes. Pose inference completed on 189 decoded frames at measured 24 fps, camera-facing side locked to `left`, and the near plate candidate was reviewed and confirmed (candidate score 0.95; not a calibrated probability). Saved `evidence/m2-bar-confirmation.png` and `evidence/m2-analysis-results.png`.
- The sample produced two complete reps using real timestamps: 0.88–3.46 s (bottom 2.46 s, ROM 0.32 leg lengths) and 4.92–7.58 s (bottom 6.00 s, ROM 0.36 leg lengths). Bottom-depth measurements were -0.085 ± 0.122 and -0.038 ± 0.099 leg lengths; they remain estimates because hip/knee joint centers proxy surface landmarks. Bar tracking was lost in 14% and 11% of the respective rep windows, now shown correctly as percentages.
- The user confirmed there is only one lifter in this clip. MediaPipe still returned overlapping pose candidates in 22/189 frames; the available image geometry does not prove an additional person. The gate therefore remains downgraded but now labels this `person_count_uncertain` and explicitly says it does not establish a second person. Exact duplicate poses are ignored only when candidate geometry and shared landmarks closely coincide; overlapping, non-identical candidates remain downgraded. Synthetic tests cover both cases and a clearly distinct second person.
- Passed `npm run typecheck`, the complete Vitest suite (4 files, 17 tests), and a clean `npm run build` after the final suitability-label update. The production deployment remains M1; M2 has not been deployed.
- Verification scope limitation: only the supplied real clip was browser-tested. No second independent good video or unsuitable real video was available; suitability edge cases were covered with synthetic frames.

## 2026-12-22 19:31:32 +05:30 — M3 rule engine, findings & rulebook verified
- Added a runtime `/api/rules` endpoint that strictly parses the canonical `skills/squat/rules.yaml`; browser verification returned HTTP 200 with all 15 rules. The pure TypeScript evaluator produces per-rep findings, compares low/center/high values across each measurement uncertainty interval, and returns `Cannot assess` when that interval changes the verdict. Unimplemented measurements remain `Cannot assess`; advisory rules receive no pass/fail verdict.
- Added selectable findings with measured value ± uncertainty, explicit engineering tolerance and rationale, source text/reference pages, evidence frame/timestamp, and video seeking/geometry highlighting. On the real sample, clicking the first depth finding sought to frame 59 at 2.458 s. The result showed 30 findings across two reps, including uncertainty flips and non-side-view `Cannot assess` cases.
- Added the editable rulebook backed by YAML, browser-local threshold/enable overrides, and an inline results panel. Browser verification changed the depth threshold from 0 to 1 and observed the cached rep verdicts update immediately from `Cannot assess` to `Does not meet standard`; resetting restored the baseline. Disabling depth changed the count from 30 to 28; re-enabling restored 30. Overrides were reset after the test.
- Saved `evidence/m3-rulebook.png` and `evidence/m3-evidence-finding.png`.
- Passed `npm run typecheck`, full Vitest (6 files, 24 tests), and clean `npm run build`. Build includes dynamic `/api/rules` and static `/rulebook`.
- Browser runtime mistake caught and fixed: the numeric editor read `event.currentTarget.value` inside a deferred React state updater, where `currentTarget` was already null. The change handler now captures the value synchronously; the browser then saved/reset an override and completed live rejudging successfully.
- Production deployment remains M1; M3 has not been deployed.

## 2026-12-22 19:47:50 +05:30 — M4 grounded explanation & template fallback verified
- Added `POST /api/explain`. It reads `skills/squat/SKILL.md` and canonical `rules.yaml` on the server, validates the structured request, accepts only browser changes to enabled state/tolerance numbers, and recomputes findings with the deterministic rule engine. The model prompt contains skill text, canonical rule metadata, suitability, complete reps, measurements, and those server-computed findings; the request contract rejects raw-video fields.
- Added strict response validation for schema shape, known rule IDs and finding/rep pairs, deterministic top-fix selection, rule-specific reference pages 1–35, grounded numeric tokens (including source values, tolerances, rep numbers, timestamps, frames, and measurement rounding), and prohibited health-claim language. Any provider/request/validation failure returns an explicitly labeled `source: "template"` response. The UI exposes the source and fallback reason, supports evidence seeking from explanations, and clears/cancels stale explanation requests when analysis changes.
- Updated privacy copy and the Method & Limits page to distinguish local video processing from the optional server/model transfer of structured measurements. Updated `.env.example` for the OpenAI-compatible Gemini endpoint.
- Browser-tested the production build with the supplied video: 189 analyzed frames, 30 findings across two reps, and a template explanation marked `source: template` / `llm_api_key_missing`. Its deterministic top fix was bar-over-midfoot; selecting its evidence sought to 1.708 s. The explanation panel clearly states only structured measurements/findings are sent and excludes video/frames. Saved `evidence/m4-template-explanation.png`.
- Also exercised `/api/explain` against synthetic structured data: threshold override selected depth as top fix; disabling that rule removed it from the server-recomputed findings. The API returned the expected template fallback with HTTP 200 when no key was configured.
- Passed `npm run typecheck`, full Vitest (7 files, 29 tests), and clean `npm run build`. Production-mode browser checks confirmed the updated privacy copy, `/api/rules`, and `/api/explain`.
- The environment has no `LLM_API_KEY`; no third-party model request was made. The live provider response path is therefore not verified. Production deployment remains M1; M4 has not been deployed.

### M4 test-author mistake caught & fixed
- `2026-12-22 19:36 +05:30`: The initial prompt test expected raw Markdown, but the implementation correctly serializes the skill inside a JSON request envelope. Updated the test to parse and assert the `skillMarkdown` field; product behavior was unchanged.

## 2026-12-22 19:51:10 +05:30 — Final production verification & person-count wording
- The user confirmed the sample contains one lifter. Updated the uncertainty copy so it says image evidence does not establish an additional person, without suggesting that a second person was observed. The automated count remains downgraded while its image evidence is ambiguous.
- Re-ran TypeScript, all 29 tests (7 files), and `npm run build`; all passed.
- Repeated the sample-video flow against the final production build: 189 decoded frames, 30 findings, template fallback with the missing-key reason disclosed, and top-fix evidence seek at 1.708 s. Confirmed the final explanation uses the revised person-count wording and the structured-data privacy disclosure. Refreshed `evidence/m4-template-explanation.png`.

## 2026-12-22 19:58:16 +05:30 — M5 rep timeline & comparison verified
- Added an accessible rep-focused timeline with a keyboard-operable scrub range and Start/Bottom/Finish timestamp markers. It seeks the real clip through the same evidence-seek path and keeps the current rep selection synchronized with findings.
- Wired the dashed comparison ghost to the selected rep pair. The comparison frame maps equal normalized rep phase using the two reps' real start/end timestamps, and offsets the camera-facing hip positions so they align at the bottom. The overlay is shown only while the focused rep is in view; missing bottom landmarks produce an explicit comparison-unavailable message.
- Existing requestVideoFrameCallback/rAF overlay synchronization, true-timestamp bar-path drawing, frame-driven angle geometry, and global reduced-motion handling remain in place. Added documentation for timeline and ghost limitations to Method & Limits.
- Browser-tested the final production build with the supplied sample: timeline Start/Bottom/Finish sought within 10 ms of recorded timestamps (rep 1 bottom 2.458 s; rep 2 bottom 6.000 s); the dashed ghost rendered for the selected pair. Keyboard End/Home moved to rep end/start, and Space toggled comparison. Saved `evidence/m5-rep-comparison-overlay.png` and `evidence/m5-rep-timeline.png`.
- Passed `npm run typecheck`, full Vitest (8 files, 31 tests), and clean `npm run build`.

## 2026-12-22 20:13:54 +05:30 — M6 accuracy tool, README & AI-use log
- Replaced the Accuracy placeholder with a browser-local labeling workflow. It probes the selected video, captures 30 evenly spaced target times through one video element, keeps each actual decoded timestamp, runs Pose Landmarker Heavy on those 30 frames, and locks one camera-facing side for the sample.
- Added hand placement for hip/knee/ankle/near plate center, a manual depth call, and an explicit per-point “not visible” option. The report calculates mean/median Euclidean error in source-video pixels and joint-center-proxy depth-call agreement. Missing model estimates and manual unavailability are reported separately; the per-frame plate candidate metric is explicitly not represented as tracker accuracy. A suitability gate runs before report metrics are shown.
- Kept all video, frames, and annotations in browser memory. Added methodology to Method & Limits, project setup/privacy/status guidance to `README.md`, and AI component/development-use disclosure to `AI_USE_LOG.md`.
- Production-browser verification loaded the supplied sample locally, captured and inferred all 30 frames, exposed the per-frame labeling controls, and saved `evidence/m6-accuracy-labeling.png`. The screenshot shows the report disabled at 0/30 complete. No manual 30-frame annotation set was entered, so no real accuracy or agreement number was produced; the full numeric report still needs hand labels.
- Verified keyboard-assisted canvas placement and explicit unavailable marking; cleared the temporary UI-test annotation afterward. No production deployment was made; M2–M6 remain local.
- Passed `npm run typecheck`, all 34 Vitest tests (9 files), and `npm run build`.

### M6 mistakes caught & corrected
- A per-frame progress indicator initially reused the aggregate “all 30 complete” predicate, which would have reported every individual frame as incomplete. Added a separate per-annotation completeness check and covered both it and explicit unavailable labels with tests.
- A first browser test selector matched both the point button and its “mark not visible” action; tightened the selector and reran the interaction successfully.
- A viewport-only screenshot showed only the top of the portrait canvas. I initially inferred that the opening sample had no lifter; the full-page screenshot showed the person was visible below the viewport. Corrected that interpretation; no suitability or accuracy result was based on the mistaken inference. Explicit unavailable labels remain for genuinely absent or occluded points.
- `2026-12-22 21:38:16 +05:30`: After the user opted to hand-label the supplied clip, started the local development server and loaded the sample into `/accuracy`. It is staged at sample 1 with 0/30 annotations; the app is left running for manual entry. No labels were entered by the assistant and no accuracy result was generated.

## 2026-12-22 21:53:10 +05:30 — M6 hand-labeled sample report
- The user completed all 30 frames for `vidssave.com Back Squat (side view) 720P.mp4`. The Accuracy page displayed `30/30 labeled`, with one manually uncertain depth call, and computed this single-video report (camera-facing side locked to `left`):
  - Hip joint center: mean error 29.5 px; median 8.9 px (30 compared).
  - Knee joint center: mean 11.4 px; median 6.3 px (30 compared; 9 low-visibility estimates included).
  - Ankle joint center: mean 27.9 px; median 15.2 px (30 compared; 7 low-visibility estimates included).
  - Near plate-center candidate: mean 75.8 px; median 23.6 px (30 compared). This tests the per-frame candidate detector, not bar tracking.
  - Depth-call proxy agreement: 27 of 29 comparable calls (93.1%); 2 disagreements, 1 manually uncertain, and 0 unavailable estimates. Automated call uses hip/knee joint-center vertical order, not direct hip-crease/kneecap surface landmarks.
- The suitability gate downgraded the sample because overlapping pose candidates were ambiguous in 6/30 frames (first at sample frame 10, 2.719 s). Its text explicitly says the image evidence does not establish an additional person; this is uncertainty, not confirmation of another lifter, consistent with the user's clarification.
- Saved the completed report screenshot at `evidence/m6-accuracy-report.png`. Video and labels remained in browser memory; no frames or labels were uploaded. These values describe only the supplied video and annotations, not a generalized accuracy claim.
- `2026-12-22 21:56:01 +05:30`: Updated README and Method & Limits to describe the completed per-video report without implying a general accuracy benchmark. Re-ran `npm run typecheck`, all 34 tests, and `npm run build`; all passed. Verified the updated Method page against the production build and saved `evidence/m6-method-limitations.png`. Stopped the temporary local server after verification.

## 2026-12-22 18:52:23 +05:30 — M2 analysis pipeline started
- Added a pure suitability gate for person count, feet visibility, side-view evidence, squat motion, explicit bar confirmation, and shoulder/head occlusion downgrades.
- Added a keyboard-adjustable bar-end confirmation stage. The app now prepares local grayscale frames, asks the user to confirm/correct the detected location, then tracks the bar without interpolating lost frames, detects complete reps using real timestamps, and computes per-rep measurements.
- Added synthetic suitability tests. Current targeted analysis tests pass (4 files, 14 tests); TypeScript passes after correcting the `bitmapToGrayFrame` import.

### Mistakes caught during M2 implementation
- The first suitability fixture lacked visible paired hip landmarks, so a nominal "clear side view" correctly downgraded because the angle could not be verified. Added paired synthetic landmarks to the fixture rather than weakening the gate.
- The initial UI integration imported `bitmapToGrayFrame` from `frameDecoder.ts` instead of its actual module, `barTracker.ts`; TypeScript caught this and the import was corrected before browser verification.

## 2026-12-22 22:23:35 +05:30 — Plumb documentation, responsive checks & final verification
- Rebranded the visible header, upload tagline, page titles/metadata, and docs as Plumb. Kept existing code/storage identifiers unchanged.
- Completed Rulebook labels for source criterion, separate engineering tolerance, side-view assessability, references, and browser-local edits. Removed duplicate tolerance rationale from the edit controls.
- Completed Method & Limits pipeline, measured/estimated/Cannot assess explanation, limits, and four original SVG diagrams; estimates are shown dashed.
- Rewrote README with the live M1 deployment caveat, six real browser captures, setup/environment, architecture, costs/time caveats, the actual per-video spot check, known limits, and AI use. Public screenshots contain UI panels only; the supplied video, assignment PDF, and private evidence directory are excluded by `.gitignore`.
- No unsuitable clip was supplied. The screenshot and README call the actual single-lifter sample’s ambiguous-pose warning a suitability downgrade, explicitly not a second-person finding or an unsuitable-video example.
- Browser-tested `/`, `/rulebook`, `/method`, and `/accuracy` at 360, 768, and 1440 CSS pixels: all 12 checks had no horizontal overflow; each page’s initial content begins at the header bottom (no initial sticky-header overlap).
- Re-ran `npm run typecheck`, `npm run test` (9 files, 34 tests), and `npm run build`; all passed. Production-browser analysis of the supplied clip decoded 189 frames, confirmed the suggested bar center, detected 2 complete reps, and showed the documented suitability downgrade.
- A first screenshot crop used unsuitable viewport coordinates and produced a clipped/blank capture. Replaced it with verified browser captures that omit the video column; the final six README screenshots were visually inspected.

## 2026-12-22 22:24:52 +05:30 — Published to GitHub
- Pushed the verified source and UI-only screenshots to `https://github.com/ashwekkalgutkar/Plumb` on `main`. GitHub confirmed source commit `35bf13359fb38bd494d191eb55e1258b91f67148`; the local branch matched `origin/main` and the worktree was clean.

## 2026-12-22 22:48:50 +05:30 — M6 production deployment verified
- Deployed the current M6 build to Vercel production. Deployment `dpl_GTRetWhkqH6aQovnC9F9xtCYNwBF` reached `READY` and was aliased to `https://squats-measuring.vercel.app`.
- Browser verification of `/accuracy` showed the Plumb title/branding and the interactive 30-Frame Verification Tool with local-video instructions, replacing the earlier M1 placeholder.
- Vercel CLI warned that version 69.7.0 prefers Node >=22 while this environment has Node 20.11.1; despite the warning, the remote build and production alias completed successfully.
