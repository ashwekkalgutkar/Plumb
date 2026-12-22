import type { Metadata } from 'next';
import { MethodDiagrams } from '@/components/MethodDiagrams';
import { SiteHeader } from '@/components/SiteHeader';

export const metadata: Metadata = { title: 'Method & Limits' };

export default function MethodPage() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
          Method & Limits · Current implementation
        </div>
        <h1 className="mt-1 text-2xl font-semibold text-[var(--ink)]">How Plumb works</h1>
        <div className="mt-5 space-y-4 text-sm leading-relaxed text-[var(--ink)]">
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Local video analysis</h2>
            <p className="mt-2 text-[var(--ink-muted)]">
              Video decoding, pose estimation, bar tracking, rep detection, measurements, and
              rule verdicts run in the browser. The video and decoded frames are never sent to a
              server or model provider. Suitability is checked before measurements are treated as
              usable; uncertain evidence is disclosed as a downgrade or Cannot assess.
            </p>
          </section>
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Pipeline</h2>
            <ol className="mt-3 grid gap-3 sm:grid-cols-2">
              {[
                ['01 · Probe & suitability', 'Check duration, format, view, person, feet and bar evidence before trusting analysis. Refuse or downgrade with a reason.'],
                ['02 · Decode', 'Sample frames offline in the browser and retain their real media timestamps.'],
                ['03 · Pose & side lock', 'Run Pose Landmarker Heavy, then choose one camera-facing side for the whole clip.'],
                ['04 · Confirm & track bar', 'Suggest a near plate center for user confirmation; track from that seed and leave gaps when tracking is lost.'],
                ['05 · Reps & geometry', 'Detect complete reps using smoothed hip motion; exclude walkout, racking and partial movements. Compute geometry and uncertainty in TypeScript.'],
                ['06 · Rules & explanation', 'Evaluate deterministic rules first. An optional explanation receives structured data plus the squat skill; it cannot change verdicts.'],
              ].map(([title, detail]) => (
                <li key={title} className="min-w-0 border-l-2 border-[var(--rule-strong)] pl-3">
                  <h3 className="text-sm font-semibold text-[var(--ink)]">{title}</h3>
                  <p className="mt-1 break-words text-xs leading-relaxed text-[var(--ink-muted)]">{detail}</p>
                </li>
              ))}
            </ol>
          </section>
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Evidence diagrams</h2>
            <p className="mb-4 mt-1 text-xs text-[var(--ink-muted)]">
              Original explanatory sketches; they are not reproduced from the reference book.
            </p>
            <MethodDiagrams />
          </section>
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Observed, estimated &amp; Cannot assess</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--ink-muted)]">
              <li><strong className="text-[var(--ink)]">Solid:</strong> landmark visibility is above the display threshold. It is still a pose estimate, not a direct measurement of surface anatomy.</li>
              <li><strong className="text-[var(--ink)]">Dashed:</strong> low-visibility or estimated landmark geometry. The bar path breaks when tracking is lost; it is not interpolated.</li>
              <li><strong className="text-[var(--ink)]">Cannot assess:</strong> a required landmark or measurement is unavailable, the view cannot support the rule, the rule has no matching measurement, or perturbing landmark uncertainty flips the verdict.</li>
            </ul>
          </section>
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Deterministic findings and optional explanation</h2>
            <p className="mt-2 text-[var(--ink-muted)]">
              TypeScript rule logic compares measured values and their uncertainty with the active
              engineering tolerances. An LLM cannot assign or change a verdict. Only when you
              request an explanation are structured reps, measurements, suitability, and rule
              settings sent to this app&rsquo;s server. If configured, the server also sends that
              structured data—never video or frames—to the selected model with
              <code className="mx-1 font-mono-num">skills/squat/SKILL.md</code> and canonical rule
              metadata. Schema, rule IDs, citations, and numeric grounding are validated; any
              missing configuration, request error, or invalid response is disclosed as a
              deterministic template.
            </p>
          </section>
          <section className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] p-5">
            <h2 className="font-semibold">Measurement limits</h2>
            <p className="mt-2 text-[var(--ink-muted)]">
              Pose landmarks are image estimates, not direct measurements of surface anatomy.
              Low visibility, occlusion, lost bar tracking, or a verdict that changes under the
              measurement uncertainty is explicitly downgraded. Side-view video cannot support
              every rule; unsupported measurements remain Cannot assess. Accuracy reports are
              scoped to the user-labeled video and are not generalized model-performance claims.
            </p>
            <p className="mt-2 text-[var(--ink-muted)]">
              The rep timeline seeks the decoded clip at measured timestamps. Comparison overlays
              map equal rep phases and align the selected camera-facing hip landmarks at the
              bottom; the dashed ghost is an estimate, not a second measurement.
            </p>
            <p className="mt-2 text-[var(--ink-muted)]">
              The Accuracy tool captures 30 evenly spaced samples and uses the actual decoded
              timestamps. It compares hand-labeled hip, knee, ankle, and plate points with local
              pose landmarks and the per-frame plate-center candidate, reporting mean and median
              Euclidean error in source-resolution pixels. The plate metric does not test the
              later tracker. Depth-call agreement uses hip/knee joint-center order as a proxy for
              visible surface landmarks. Frames where a point cannot be labeled can be marked
              unavailable; those are reported separately, not silently treated as zero error.
              Suitability is checked before metrics are shown. Labels stay in page memory and are
              not saved or uploaded; this is a per-video report, not a general accuracy claim.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
