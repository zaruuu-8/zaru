import { Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSettings } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

interface VoiceOptions {
  system: Array<{ name: string; locale: string }>;
  piper: string[];
  piperInstalled: boolean;
}

const piperLabels: Record<string, string> = {
  "kokoro-bm_george": "George (British, Kokoro)",
  "kokoro-bm_fable": "Fable (British, Kokoro)",
  "kokoro-bm_lewis": "Lewis (British, Kokoro)",
  "kokoro-bm_daniel": "Daniel (British, Kokoro)",
  "kokoro-bf_emma": "Emma (British female, Kokoro)",
  "kokoro-am_michael": "Michael (American, Kokoro)",
  "jarvis-medium": "JARVIS (British, Piper)",
  "ru_RU-dmitri-medium": "Dmitri (ru, male)",
  "ru_RU-denis-medium": "Denis (ru, male)",
  "ru_RU-ruslan-medium": "Ruslan (ru, male)",
  "ru_RU-irina-medium": "Irina (ru, female)",
  "ru_vosk-chonishvili_sergei": "Сергей Чонишвили (Vosk)",
  "ru_vosk-knyazev_igor": "Игорь Князев (Vosk)",
  "ru_vosk-kyznetsov_vsevolod": "Всеволод Кузнецов (Vosk)",
  "ru_vosk-prometey": "Прометей (Vosk)",
  "ru_vosk-zlatoustov_ivan": "Иван Златоустов (Vosk)",
  "ru_vosk-lazarev_yurii": "Юрий Лазарев (Vosk)",
  "ru_vosk-shabrov_dmitrii": "Дмитрий Шабров (Vosk)",
  "ru_vosk-che_daniel": "Даниэль Че (Vosk)",
  "ru_vosk-vedi_irina": "Ирина Веди (Vosk, female)",
  "ru_vosk-urbanskaya_natalia": "Наталья Урбанская (Vosk, female)"
};

export function GreetingSettings(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
}) {
  const [voices, setVoices] = useState<VoiceOptions>();
  const [lastGreeting, setLastGreeting] = useState<string>();

  useEffect(() => {
    void zaruApi.speech.voices().then(setVoices);
  }, []);

  const systemShown = (voices?.system ?? []).filter(
    (voice) => /^(ru|en)_/.test(voice.locale) || voice.name === props.settings.ttsVoice
  );
  const piperSelect = (key: "piperVoiceRu" | "piperVoiceEn", label: string) => (
    <label>
      {label}{" "}
      <select
        value={props.settings[key]}
        onChange={(event) => void props.onUpdate({ [key]: event.target.value })}
      >
        {!voices?.piper.includes(props.settings[key]) && (
          <option value={props.settings[key]}>{props.settings[key]} (not installed)</option>
        )}
        {voices?.piper
          .filter((name) => (key === "piperVoiceRu") === name.startsWith("ru_"))
          .map((name) => (
          <option key={name} value={name}>
            {piperLabels[name] ?? name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      <label>
        Speech engine{" "}
        <select
          value={props.settings.ttsEngine}
          onChange={(event) =>
            void props.onUpdate({ ttsEngine: event.target.value as AppSettings["ttsEngine"] })
          }
        >
          <option value="piper">Piper neural voices (local)</option>
          <option value="system">macOS system voice</option>
        </select>
      </label>
      {props.settings.ttsEngine === "piper" && voices && !voices.piperInstalled && (
        <p className="muted">Piper is not installed. Run scripts/setup-voices.sh.</p>
      )}
      {props.settings.ttsEngine === "piper" ? (
        <>
          {piperSelect("piperVoiceRu", "Russian voice")}
          {piperSelect("piperVoiceEn", "English voice")}
        </>
      ) : (
        <label>
          System voice{" "}
          <select
            value={props.settings.ttsVoice}
            onChange={(event) => void props.onUpdate({ ttsVoice: event.target.value })}
          >
            {systemShown.map((voice) => (
              <option key={voice.name} value={voice.name}>
                {voice.name} ({voice.locale})
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <input
          type="checkbox"
          checked={props.settings.greetingEnabled}
          onChange={(event) => void props.onUpdate({ greetingEnabled: event.target.checked })}
        />{" "}
        Spoken greeting with status on launch and ⌘⌥Z (at most every 20 min)
      </label>
      <label>
        <input
          type="checkbox"
          checked={props.settings.statusCapsuleEnabled}
          onChange={(event) => void props.onUpdate({ statusCapsuleEnabled: event.target.checked })}
        />{" "}
        Status capsule at the top of the screen
      </label>
      <label className="slider-row">
        Pause before sending: {(props.settings.voicePauseMs / 1000).toFixed(1)} s{" "}
        <input
          type="range"
          min="1000"
          max="5000"
          step="200"
          value={props.settings.voicePauseMs}
          onChange={(event) => void props.onUpdate({ voicePauseMs: Number(event.target.value) })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={props.settings.voiceConversation}
          onChange={(event) => void props.onUpdate({ voiceConversation: event.target.checked })}
        />{" "}
        Conversation mode: listen again after each spoken reply
      </label>
      <label>
        <input
          type="checkbox"
          checked={props.settings.speakAllResponses}
          onChange={(event) => void props.onUpdate({ speakAllResponses: event.target.checked })}
        />{" "}
        Also speak replies to typed messages
      </label>
      <button
        className="icon-button"
        onClick={() => void zaruApi.companion.greet().then(setLastGreeting)}
      >
        <Volume2 size={15} /> Speak status now
      </button>
      {lastGreeting && <p className="muted">{lastGreeting}</p>}
    </>
  );
}
