import styles from "./home.module.css";

/** Part of a study timer: minute marks, the 25 minutes about to run, and its hand. */
export function TimerArt() {
  const at = (minute: number, radius: number) => {
    const angle = (minute / 60) * Math.PI * 2 - Math.PI / 2;
    // Rounded, so server and browser draw the very same numbers.
    return { x: Number((100 + radius * Math.cos(angle)).toFixed(2)), y: Number((100 + radius * Math.sin(angle)).toFixed(2)) };
  };
  // The face is turned so the 25-minute sweep sits in the part of the card that shows.
  const end = at(25, 74);
  return (
    <svg className={styles.timerArt} viewBox="0 0 200 200" aria-hidden="true">
      <g transform="rotate(-100 100 100)">
        <path d={`M100 100 L100 26 A74 74 0 0 1 ${end.x} ${end.y} Z`} fill="currentColor" opacity="0.1" />
        <path d={`M100 26 A74 74 0 0 1 ${end.x} ${end.y}`} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.5" />
        {Array.from({ length: 60 }, (_, minute) => {
          const major = minute % 5 === 0;
          const from = at(minute, major ? 80 : 85);
          const to = at(minute, 92);
          return <line key={minute} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="currentColor" strokeWidth={major ? 2.4 : 1} opacity={major ? 0.5 : 0.28} />;
        })}
        <line x1="100" y1="100" x2={at(25, 66).x} y2={at(25, 66).y} stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" opacity="0.65" />
        <circle cx="100" cy="100" r="7" fill="currentColor" opacity="0.65" />
      </g>
    </svg>
  );
}
