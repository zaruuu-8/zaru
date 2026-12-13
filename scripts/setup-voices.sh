#!/bin/sh
# Installs Zaru's local voice stack (speech recognition and neural voices): the Piper engine in its own Python env and
# the voice models, all inside Zaru's userData folder (nothing goes into the repo).
#   JARVIS (en_GB)  https://huggingface.co/jgkawell/jarvis              MIT
#   Russian voices  https://huggingface.co/rhasspy/piper-voices         MIT
#   Engine          https://pypi.org/project/piper-tts/ (OHF-Voice)     GPL-3.0
#   English voices  https://github.com/thewh1teagle/kokoro-onnx (Kokoro-82M, int8)  Apache-2.0
#   Russian voices  https://alphacephei.com/vosk/ (Vosk TTS ru 0.10 multi, 57 speakers, ~834 MB)  Apache-2.0
set -eu

ZARU_DATA="${ZARU_DATA:-$HOME/Library/Application Support/@zaru/desktop}"
MODELS="$ZARU_DATA/models/tts"
HF="https://huggingface.co"
VOICES="
jgkawell/jarvis/resolve/main/en/en_GB/jarvis/medium/jarvis-medium
rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium
rhasspy/piper-voices/resolve/main/ru/ru_RU/denis/medium/ru_RU-denis-medium
rhasspy/piper-voices/resolve/main/ru/ru_RU/ruslan/medium/ru_RU-ruslan-medium
"

command -v uv >/dev/null || { echo "Install uv first: brew install uv" >&2; exit 1; }
mkdir -p "$MODELS"

if [ ! -x "$ZARU_DATA/tts-venv/bin/python" ]; then
  uv venv -q -p 3.12 "$ZARU_DATA/tts-venv"
fi
uv pip install -q -p "$ZARU_DATA/tts-venv/bin/python" piper-tts kokoro-onnx vosk-tts

VOSK="$ZARU_DATA/models/vosk"
VOSK_MODEL="vosk-model-tts-ru-0.10-multi"
mkdir -p "$VOSK"
if [ ! -s "$VOSK/$VOSK_MODEL/model.onnx" ]; then
  echo "Downloading $VOSK_MODEL (~834 MB)"
  curl -fL --progress-bar -o "$VOSK/$VOSK_MODEL.zip.part" "https://alphacephei.com/vosk/models/$VOSK_MODEL.zip"
  unzip -q -o "$VOSK/$VOSK_MODEL.zip.part" -d "$VOSK"
  rm "$VOSK/$VOSK_MODEL.zip.part"
fi

KOKORO="$ZARU_DATA/models/kokoro"
KOKORO_URL="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
mkdir -p "$KOKORO"
for file in kokoro-v1.0.int8.onnx voices-v1.0.bin; do
  if [ ! -s "$KOKORO/$file" ]; then
    echo "Downloading $file"
    curl -fL --progress-bar -o "$KOKORO/$file.part" "$KOKORO_URL/$file"
    mv "$KOKORO/$file.part" "$KOKORO/$file"
  fi
done

# Speech recognition: Whisper large-v3-turbo (q5_0) + Silero VAD for whisper.cpp
WHISPER="$ZARU_DATA/models/whisper"
mkdir -p "$WHISPER"
for model in ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin \
             ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin; do
  file=$(basename "$model")
  if [ ! -s "$WHISPER/$file" ]; then
    echo "Downloading $file"
    curl -fL --progress-bar -o "$WHISPER/$file.part" "$HF/$model"
    mv "$WHISPER/$file.part" "$WHISPER/$file"
  fi
done
command -v whisper-server >/dev/null || echo "Install whisper.cpp for recognition: brew install whisper-cpp"

for voice in $VOICES; do
  name=$(basename "$voice")
  for ext in onnx onnx.json; do
    if [ ! -s "$MODELS/$name.$ext" ]; then
      echo "Downloading $name.$ext"
      curl -fL --progress-bar -o "$MODELS/$name.$ext.part" "$HF/$voice.$ext"
      mv "$MODELS/$name.$ext.part" "$MODELS/$name.$ext"
    fi
  done
done
echo "Voices ready in $MODELS"
