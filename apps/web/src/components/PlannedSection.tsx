interface PlannedSectionProps {
  title: string;
  checkpoint: string;
  summary: string;
  items: string[];
}

/** Honest placeholder for a section that is not built yet. No controls pretend to work. */
export function PlannedSection({ title, checkpoint, summary, items }: PlannedSectionProps) {
  return (
    <section className="panel planned">
      <p className="eyebrow">Coming in {checkpoint}</p>
      <h2>{title}</h2>
      <p className="muted">{summary}</p>
      <ul className="planned-list">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
