import { useEffect, useState } from "react";
import type { CompanionState } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import "./capsule.css";

export const capsuleLabels: Record<CompanionState, string> = {
  idle: "Готов",
  listening: "Слушаю…",
  thinking: "Думаю…",
  speaking: "Говорю",
  working: "Работаю",
  waitingForPermission: "Нужен ваш ответ",
  offline: "Нет связи",
  error: "Ошибка"
};

/** Rendered in the separate always-on-top capsule window (index.html#capsule). */
export function StatusCapsule() {
  const [state, setState] = useState<CompanionState>("idle");
  const [label, setLabel] = useState<string>();

  useEffect(() => {
    document.documentElement.classList.add("capsule-mode");
    return zaruApi.conversations.subscribeToEvents((event) => {
      if (event.type !== "companionState") return;
      setState(event.state);
      setLabel(event.label);
    });
  }, []);

  const detail = label && state !== "listening" ? label : undefined;
  return (
    <button
      className={`status-capsule state-${state}`}
      onClick={() => void zaruApi.app.show()}
      title="Открыть Zaru"
    >
      <span className="capsule-dot" aria-hidden />
      <span className="capsule-title">{capsuleLabels[state]}</span>
      {detail && <span className="capsule-detail">{detail}</span>}
    </button>
  );
}
