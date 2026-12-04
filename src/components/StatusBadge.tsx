import { ATTENDANCE_STATUS, APPROVAL_STATUS, LOCATION_STATUS, type Tone } from '../lib/labels';

const MAPS = { location: LOCATION_STATUS, attendance: ATTENDANCE_STATUS, approval: APPROVAL_STATUS };

export function StatusBadge({ kind, value }: { kind: keyof typeof MAPS; value?: string | null }) {
  if (!value) return <span className="badge tone-neutral">–</span>;
  const m = MAPS[kind][value] ?? { label: value, tone: 'neutral' as Tone };
  return <span className={`badge tone-${m.tone}`} data-status={value}>{m.label}</span>;
}
