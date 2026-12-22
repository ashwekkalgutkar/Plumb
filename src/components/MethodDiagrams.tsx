function DiagramCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <figure className="min-w-0 rounded-sm border border-[var(--rule)] bg-[var(--paper)] p-3">
      <h3 className="text-sm font-semibold text-[var(--ink)]">{title}</h3>
      {children}
      <figcaption className="mt-2 text-xs leading-relaxed text-[var(--ink-muted)]">
        {description}
      </figcaption>
    </figure>
  );
}

export function MethodDiagrams() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <DiagramCard
        title="Depth comparison"
        description="Dashed rings show estimated joint centers. The hip proxy below knee level is only a side-view approximation of surface landmarks."
      >
        <svg viewBox="0 0 320 170" role="img" aria-label="Estimated hip point below knee reference">
          <line x1="20" y1="145" x2="300" y2="145" stroke="#16181D" strokeWidth="2" />
          <path d="M142 42 L158 98 L205 91 L217 140 L248 140" fill="none" stroke="#16181D" strokeWidth="3" />
          <path d="M142 42 L158 98" fill="none" stroke="#16181D" strokeWidth="3" />
          <circle cx="158" cy="104" r="8" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" strokeDasharray="4 3" />
          <circle cx="205" cy="91" r="8" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" strokeDasharray="4 3" />
          <line x1="202" y1="91" x2="292" y2="91" stroke="#16181D" strokeWidth="1.5" strokeDasharray="5 4" />
          <text x="211" y="83" fill="#16181D" fontSize="10">knee level</text>
          <text x="116" y="125" fill="#16181D" fontSize="10">hip proxy</text>
        </svg>
      </DiagramCard>

      <DiagramCard
        title="Bar over midfoot"
        description="The dashed plumb reference drops to the sole midpoint. Dashed bar path segments indicate estimated tracking, not continuous certainty."
      >
        <svg viewBox="0 0 320 170" role="img" aria-label="Bar aligned over midfoot with dashed plumb line">
          <line x1="28" y1="145" x2="292" y2="145" stroke="#16181D" strokeWidth="2" />
          <path d="M88 136 Q98 128 110 131 L215 136 Q224 140 220 145 L88 145 Z" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" />
          <line x1="154" y1="25" x2="154" y2="145" stroke="#16181D" strokeWidth="1.5" strokeDasharray="5 4" />
          <line x1="85" y1="39" x2="222" y2="39" stroke="#16181D" strokeWidth="4" strokeDasharray="7 4" />
          <circle cx="154" cy="39" r="13" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" strokeDasharray="4 3" />
          <circle cx="154" cy="138" r="4" fill="#16181D" />
          <text x="163" y="26" fill="#16181D" fontSize="10">estimated bar end</text>
          <text x="160" y="128" fill="#16181D" fontSize="10">midfoot</text>
        </svg>
      </DiagramCard>

      <DiagramCard
        title="Back-angle estimate"
        description="Shoulder-to-hip geometry is dashed when estimated or occluded. The angle is advisory and varies with the lifter and load."
      >
        <svg viewBox="0 0 320 170" role="img" aria-label="Dashed torso estimate and advisory angle">
          <line x1="25" y1="145" x2="295" y2="145" stroke="#16181D" strokeWidth="2" />
          <line x1="155" y1="112" x2="105" y2="45" stroke="#16181D" strokeWidth="3" strokeDasharray="6 4" />
          <line x1="155" y1="112" x2="220" y2="112" stroke="#16181D" strokeWidth="1.5" />
          <path d="M190 112 A35 35 0 0 0 175 84" fill="none" stroke="#16181D" strokeWidth="1.5" />
          <circle cx="105" cy="45" r="7" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" strokeDasharray="4 3" />
          <circle cx="155" cy="112" r="7" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" strokeDasharray="4 3" />
          <text x="194" y="102" fill="#16181D" fontSize="10">angle to floor</text>
          <text x="36" y="39" fill="#16181D" fontSize="10">estimated shoulder</text>
        </svg>
      </DiagramCard>

      <DiagramCard
        title="Camera setup"
        description="Place a steady camera perpendicular to the lifter’s side, near hip height, with the full body and both feet in frame."
      >
        <svg viewBox="0 0 320 170" role="img" aria-label="Side camera at hip height facing a lifter">
          <line x1="18" y1="145" x2="302" y2="145" stroke="#16181D" strokeWidth="2" />
          <rect x="30" y="70" width="32" height="23" rx="2" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" />
          <path d="M62 76 L76 70 L76 93 L62 87 Z" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" />
          <line x1="46" y1="94" x2="38" y2="137" stroke="#16181D" strokeWidth="2" />
          <line x1="46" y1="94" x2="57" y2="137" stroke="#16181D" strokeWidth="2" />
          <line x1="76" y1="81" x2="186" y2="81" stroke="#16181D" strokeWidth="1.5" strokeDasharray="5 4" />
          <circle cx="220" cy="37" r="9" fill="#F4F1EA" stroke="#16181D" strokeWidth="2" />
          <path d="M220 47 L220 94 L198 119 L193 143 M220 94 L244 119 L249 143 M220 65 L194 80 L183 75 M220 65 L244 79" fill="none" stroke="#16181D" strokeWidth="3" />
          <line x1="174" y1="31" x2="174" y2="144" stroke="#16181D" strokeWidth="1" strokeDasharray="3 4" />
          <text x="21" y="59" fill="#16181D" fontSize="10">camera</text>
          <text x="180" y="159" fill="#16181D" fontSize="10">lifter side profile</text>
          <text x="81" y="72" fill="#16181D" fontSize="9">line of sight</text>
        </svg>
      </DiagramCard>
    </div>
  );
}
