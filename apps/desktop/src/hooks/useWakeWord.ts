import { useEffect, useRef, useState } from "react";
import { zaruApi } from "../app/zaruApi";
import { arrayBufferToBase64, recordingToWav } from "./audioWav";

// \b does not work for Cyrillic in JS regexes, so Russian names use explicit boundaries.
const wakePattern =
  /\b(?:hey\s+)?(?:zaru|jarvis)\b|(?:^|[\s,.!?])(?:эй\s+)?(?:зару|джарвис)(?=$|[\s,.!?])/iu;

export function useWakeWord(enabled: boolean, onCommand: (text: string) => void) {
  const [status, setStatus] = useState(enabled ? "Wake word starting" : "Wake word off");
  const commandRef = useRef(onCommand);
  commandRef.current = onCommand;

  useEffect(() => {
    if (!enabled) {
      setStatus("Wake word off");
      return;
    }
    let cancelled = false;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let audioContext: AudioContext | undefined;
    let timer: number | undefined;
    let armedUntil = 0;
    let recording = false;

    void navigator.mediaDevices
      .getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      .then((nextStream) => {
        if (cancelled) return stopStream(nextStream);
        stream = nextStream;
        audioContext = new AudioContext();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;
        audioContext.createMediaStreamSource(nextStream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        setStatus("Say Hey Jarvis");
        timer = window.setInterval(() => {
          if (recording || !stream) return;
          analyser.getByteTimeDomainData(samples);
          const rms = Math.sqrt(
            samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length
          );
          if (rms > 0.035) void capturePhrase(stream, Date.now() < armedUntil ? 6500 : 2800);
        }, 140);
      })
      .catch(() => setStatus("Wake word needs microphone permission"));

    async function capturePhrase(activeStream: MediaStream, durationMs: number) {
      recording = true;
      const mimeType = MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "audio/webm";
      const chunks: Blob[] = [];
      recorder = new MediaRecorder(activeStream, { mimeType });
      recorder.ondataavailable = (event) => event.data.size > 0 && chunks.push(event.data);
      recorder.start(250);
      await new Promise((resolve) => window.setTimeout(resolve, durationMs));
      await new Promise<void>((resolve) => {
        recorder!.onstop = () => resolve();
        if (recorder!.state === "recording") recorder!.stop();
        else resolve();
      });
      try {
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 800) return;
        const result = await zaruApi.voice.transcribe({
          audioBase64: arrayBufferToBase64(await recordingToWav(blob)),
          mimeType: "audio/wav",
          localOnly: true
        });
        const heard = result.text.trim();
        if (Date.now() < armedUntil) {
          armedUntil = 0;
          setStatus("Say Hey Jarvis");
          if (heard) commandRef.current(heard);
          return;
        }
        if (wakePattern.test(heard)) {
          const trailing = heard
            .replace(wakePattern, "")
            .replace(/^[,.:;!?\s-]+/, "")
            .trim();
          if (trailing) commandRef.current(trailing);
          else {
            armedUntil = Date.now() + 10_000;
            setStatus("Listening for command");
          }
        }
      } catch {
        setStatus("Wake word paused - check local voice model");
      } finally {
        recording = false;
      }
    }

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      if (recorder?.state === "recording") recorder.stop();
      stopStream(stream);
      void audioContext?.close();
    };
  }, [enabled]);

  return status;
}

function stopStream(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}
