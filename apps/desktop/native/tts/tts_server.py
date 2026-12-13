"""Resident local TTS worker for Zaru: Piper (Russian) and Kokoro (English).

Keeps voices loaded so each utterance costs ~0.1-0.6 s instead of a Python cold start.
Protocol: one JSON request per stdin line, one JSON reply per stdout line.

  -> {"id": "1", "text": "...", "voice": "ru_RU-dmitri-medium", "rate": 1.0, "out": "/path.wav"}
  <- {"id": "1", "ok": true, "seconds": 2.4}
  <- {"id": "1", "ok": false, "error": "..."}

Voice names: a Piper model file name in <piper_dir> ("ru_RU-dmitri-medium"),
"kokoro-<voice>" ("kokoro-bm_george") using the Kokoro model in <kokoro_dir>,
or "ru_vosk-<speaker>" ("ru_vosk-chonishvili_sergei") using the Vosk model in <vosk_dir>.

usage: python -I tts_server.py <piper_dir> <output_dir> [<kokoro_dir>] [<vosk_dir>]
(an empty argument means "not installed")
Output files must stay inside <output_dir>.
"""

import json
import re
import sys
import wave
from pathlib import Path

VOICE_NAME = re.compile(r"^[A-Za-z0-9_.-]+$")
KOKORO_PREFIX = "kokoro-"
KOKORO_MODEL = "kokoro-v1.0.int8.onnx"
KOKORO_VOICES = "voices-v1.0.bin"
VOSK_PREFIX = "ru_vosk-"


def main() -> None:
    piper_dir = Path(sys.argv[1]).resolve()
    output_dir = Path(sys.argv[2]).resolve()
    kokoro_dir = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 and sys.argv[3] else None
    vosk_dir = Path(sys.argv[4]).resolve() if len(sys.argv) > 4 and sys.argv[4] else None
    vosk_engine: list = []  # (model, synth), lazily created
    piper_voices: dict = {}
    kokoro_engine: list = []  # lazily created, list used as a mutable holder

    def piper_voice(name: str):
        from piper import PiperVoice

        if name not in piper_voices:
            model = piper_dir / f"{name}.onnx"
            if not model.is_file():
                raise FileNotFoundError(f"voice not installed: {name}")
            piper_voices[name] = PiperVoice.load(str(model))
        return piper_voices[name]

    def kokoro():
        if not kokoro_engine:
            if not kokoro_dir or not (kokoro_dir / KOKORO_MODEL).is_file():
                raise FileNotFoundError("Kokoro model is not installed")
            from kokoro_onnx import Kokoro

            kokoro_engine.append(
                Kokoro(str(kokoro_dir / KOKORO_MODEL), str(kokoro_dir / KOKORO_VOICES))
            )
        return kokoro_engine[0]

    def vosk():
        if not vosk_engine:
            if not vosk_dir or not (vosk_dir / "model.onnx").is_file():
                raise FileNotFoundError("Vosk TTS model is not installed")
            from vosk_tts import Model, Synth

            model = Model(model_path=str(vosk_dir))
            vosk_engine.append((model, Synth(model)))
        return vosk_engine[0]

    def synthesize(text: str, voice: str, rate: float, out: Path) -> float:
        if not VOICE_NAME.match(voice):
            raise ValueError(f"invalid voice name: {voice}")
        if voice.startswith(VOSK_PREFIX):
            model, synth = vosk()
            speakers = model.config["speaker_id_map"]
            speaker = voice[len(VOSK_PREFIX):]
            if speaker not in speakers:
                raise ValueError(f"unknown Vosk speaker: {speaker}")
            synth.synth(text, str(out), speaker_id=speakers[speaker], speech_rate=rate)
            with wave.open(str(out), "rb") as wav:
                return wav.getnframes() / wav.getframerate()
        if voice.startswith(KOKORO_PREFIX):
            import numpy as np

            name = voice[len(KOKORO_PREFIX):]
            lang = "en-gb" if name.startswith("b") else "en-us"
            samples, sample_rate = kokoro().create(text, voice=name, speed=rate, lang=lang)
            pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()
            with wave.open(str(out), "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(sample_rate)
                wav.writeframes(pcm)
            return len(samples) / sample_rate

        from piper import SynthesisConfig

        config = SynthesisConfig(length_scale=1.0 / rate)
        with wave.open(str(out), "wb") as wav:
            piper_voice(voice).synthesize_wav(text, wav, syn_config=config)
        with wave.open(str(out), "rb") as wav:
            return wav.getnframes() / wav.getframerate()

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        request: dict = {}
        try:
            request = json.loads(line)
            out = Path(request["out"]).resolve()
            if output_dir not in out.parents:
                raise ValueError("output path is outside the allowed folder")
            rate = max(0.5, min(2.0, float(request.get("rate") or 1.0)))
            seconds = synthesize(str(request["text"]), str(request["voice"]), rate, out)
            reply = {"id": request.get("id"), "ok": True, "seconds": round(seconds, 2)}
        except Exception as error:  # report every failure to Zaru, keep serving
            reply = {"id": request.get("id"), "ok": False, "error": str(error)[:300]}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
