# AI-use log

## Development assistance

- Copilot SDK in VS Code assisted with repository inspection, implementation, tests, and
  documentation. The project requirements and initial plan approval came from the project owner.
- The coding assistant did not provide a completed 30-frame manual-label dataset or claim an
  accuracy score. Test metrics use explicitly synthetic fixtures only.
- Implemented changes were checked with the commands and browser runs recorded in
  [`BUILD_LOG.md`](./BUILD_LOG.md); automated checks do not replace review of the source and
  suitability of any real-world use.

## AI components in the application

- MediaPipe Pose Landmarker Heavy runs client-side. Its model/runtime assets are fetched by the
  browser from the configured MediaPipe asset endpoints; user video and decoded frames remain
  local.
- The optional `/api/explain` feature can call the configured server-side language model with
  structured rep measurements, rule metadata, suitability, and findings, plus the squat skill
  document. It never receives video or frames, and it has no verdict authority.
- The development environment had no `LLM_API_KEY`; only deterministic template fallback was
  verified. No live language-model provider response was tested for this build.
- Accuracy estimates are compared against user-entered annotations. The displayed report is
  scoped to one video and the labels entered for it; no general performance statistic is asserted.
