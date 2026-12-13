import { motion, useReducedMotion } from "framer-motion";
import type { CompanionState } from "@zaru/shared";
import coreImage from "../../assets/zaru-intelligence-core.png";

const stateLabel: Record<CompanionState, string> = {
  idle: "Idle",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  working: "Working",
  waitingForPermission: "Awaiting permission",
  offline: "Offline",
  error: "Needs attention"
};

export function CompanionCore({ state }: { state: CompanionState }) {
  const reducedMotion = useReducedMotion();
  const isActive = state !== "idle" && state !== "offline";

  return (
    <div
      className={`companion-core ${state}`}
      aria-label={`Zaru companion state: ${stateLabel[state]}`}
    >
      <motion.img
        className="core-visual"
        src={coreImage}
        alt=""
        animate={
          reducedMotion
            ? {}
            : { scale: isActive ? [1, 1.025, 1] : [1, 1.012, 1], opacity: [0.9, 1, 0.9] }
        }
        transition={{ repeat: Infinity, duration: isActive ? 1.8 : 4.2, ease: "easeInOut" }}
      />
      <div className="core-target" aria-hidden="true" />
      <div className="waveform" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, index) => (
          <motion.span
            key={index}
            animate={
              reducedMotion
                ? {}
                : { height: isActive ? [10, 28 + (index % 5) * 6, 12] : [8, 14, 8] }
            }
            transition={{ repeat: Infinity, duration: 1 + index * 0.025, delay: index * 0.035 }}
          />
        ))}
      </div>
      <div className="core-state">
        <span>Core state</span>
        <strong>{stateLabel[state]}</strong>
      </div>
    </div>
  );
}
