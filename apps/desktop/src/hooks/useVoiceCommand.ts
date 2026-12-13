import { useEffect, useRef, useState } from "react";
import { zaruApi } from "../app/zaruApi";
import { arrayBufferToBase64, recordingToWav } from "./audioWav";
import { SpeechEndpointer, rms } from "./endpointing";

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

const MAX_RECORDING_MS = 60_000;
/** A manual tap waits this long for speech to start; a follow-up turn waits less. */
const WAIT_FOR_SPEECH_MS = 12_000;
const FOLLOW_UP_WAIT_MS = 7_000;
/** Give up on a follow-up if the spoken reply never arrives. */
const REPLY_TIMEOUT_MS = 90_000;

export interface VoiceCommandOptions {
  /** Silence after speech that sends the command. */
  pauseMs?: number;
  /** Listen again after Zaru has spoken its reply. */
  conversation?: boolean;
}

export function useVoiceCommand(
  onCommand: (text: string) => void,
  options: VoiceCommandOptions = {}
) {
  const [isListening, setIsListening] = useState(false);
  const [status, setStatus] = useState("Voice ready");
  const recognitionRef = useRef<SpeechRecognitionLike>();
  const recorderRef = useRef<MediaRecorder>();
  const streamRef = useRef<MediaStream>();
  const chunksRef = useRef<Blob[]>([]);
  const timeoutRef = useRef<number>();
  const commandRef = useRef(onCommand);
  const toggleRef = useRef<() => Promise<void>>(async () => undefined);
  const optionsRef = useRef(options);
  const audioContextRef = useRef<AudioContext>();
  const monitorRef = useRef<number>();
  const discardRef = useRef(false);
  const listeningRef = useRef(false);
  const awaitingReplyRef = useRef<{ since: number }>();
  const startRef = useRef<(waitForSpeechMs: number) => Promise<void>>(async () => undefined);
  const endpointerRef = useRef<SpeechEndpointer>();
  /** False once the user stops the conversation: no more automatic listening. */
  const conversationRef = useRef(false);
  const [conversationActive, setConversationActive] = useState(false);
  const setConversation = (active: boolean) => {
    conversationRef.current = active;
    setConversationActive(active);
  };
  commandRef.current = onCommand;
  optionsRef.current = options;
  listeningRef.current = isListening;

  useEffect(
    () => () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      stopMonitor();
      recognitionRef.current?.stop();
      if (recorderRef.current?.state === "recording") {
        discardRef.current = true;
        recorderRef.current.stop();
      }
      stopStream(streamRef.current);
    },
    []
  );

  // The global hotkey mirrors the mic button: during a conversation it ends it.
  useEffect(
    () =>
      zaruApi.voice.subscribeToToggle(() => {
        if (conversationRef.current && !listeningRef.current) {
          stopConversationRef.current({ sendSpeech: false });
          return;
        }
        void toggleRef.current();
      }),
    []
  );

  // Esc ends the voice conversation: stop listening, stop speaking, no follow-up.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!listeningRef.current && !awaitingReplyRef.current) {
        void zaruApi.speech.stop();
        return;
      }
      stopConversationRef.current({ sendSpeech: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Conversation mode: once Zaru has finished *speaking* its reply (not just streaming
  // the text), listen for a follow-up. Opening the mic earlier would cut the reply off.
  useEffect(
    () =>
      zaruApi.conversations.subscribeToEvents((event) => {
        const awaiting = awaitingReplyRef.current;
        if (!awaiting || event.type !== "speech" || event.phase !== "end") return;
        awaitingReplyRef.current = undefined;
        if (Date.now() - awaiting.since > REPLY_TIMEOUT_MS || !event.completed) return;
        if (optionsRef.current.conversation && conversationRef.current && !listeningRef.current) {
          void startRef.current(FOLLOW_UP_WAIT_MS);
        }
      }),
    []
  );

  /**
   * Ends the voice conversation. A tap keeps what was already said (sends it,
   * but without listening again afterwards); Esc throws it away.
   */
  function stopConversation({ sendSpeech }: { sendSpeech: boolean }) {
    setConversation(false);
    awaitingReplyRef.current = undefined;
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    const spoke = endpointerRef.current?.speechDetected ?? false;
    stopMonitor();
    recognitionRef.current?.stop();
    const recorder = recorderRef.current;
    if (recorder?.state === "recording") {
      discardRef.current = !(sendSpeech && spoke);
      setStatus(discardRef.current ? "Voice off" : "Transcribing command...");
      recorder.stop();
    } else {
      setStatus("Voice off");
    }
    setIsListening(false);
    void zaruApi.speech.stop();
  }
  const stopConversationRef = useRef(stopConversation);
  stopConversationRef.current = stopConversation;

  async function toggleListening() {
    if (isListening) {
      stopConversation({ sendSpeech: true });
      return;
    }
    setConversation(true);
    if (supportsRecordedTranscription()) {
      await startRecordedTranscription(WAIT_FOR_SPEECH_MS);
      return;
    }
    startBrowserRecognition();
  }
  toggleRef.current = toggleListening;

  function stopMonitor() {
    if (monitorRef.current) window.clearInterval(monitorRef.current);
    monitorRef.current = undefined;
    void audioContextRef.current?.close();
    audioContextRef.current = undefined;
  }

  /** Watches loudness and ends the recording by itself: send after a pause, drop if silent. */
  function startMonitor(stream: MediaStream, recorder: MediaRecorder, waitForSpeechMs: number) {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    audioContextRef.current = context;
    const samples = new Float32Array(analyser.fftSize);
    const endpointer = (endpointerRef.current = new SpeechEndpointer(
      {
        pauseMs: optionsRef.current.pauseMs ?? 2_200,
        waitForSpeechMs,
        maxMs: MAX_RECORDING_MS
      },
      Date.now()
    ));
    monitorRef.current = window.setInterval(() => {
      if (recorder.state !== "recording") return stopMonitor();
      analyser.getFloatTimeDomainData(samples);
      const decision = endpointer.update(rms(samples), Date.now());
      if (decision === "continue") return;
      stopMonitor();
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      discardRef.current = decision === "cancel";
      // Nobody answered the follow-up: the conversation is over until the next tap.
      if (decision === "cancel") setConversation(false);
      setIsListening(false);
      setStatus(decision === "send" ? "Transcribing command..." : "Voice off");
      recorder.stop();
    }, 100);
  }

  async function startRecordedTranscription(waitForSpeechMs: number) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      const mimeType = preferredMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        stopStream(streamRef.current);
        setIsListening(false);
        setStatus("Microphone recording failed");
      };
      discardRef.current = false;
      recorder.onstop = () => {
        if (discardRef.current) {
          discardRef.current = false;
          stopStream(streamRef.current);
          streamRef.current = undefined;
          chunksRef.current = [];
          zaruApi.companion.report("idle");
          return;
        }
        void transcribeRecording(recorder.mimeType || mimeType || "audio/webm");
      };

      recorder.start(250);
      setStatus("Listening... I'll send when you pause");
      setIsListening(true);
      zaruApi.companion.report("listening");
      startMonitor(stream, recorder, waitForSpeechMs);
      timeoutRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") {
          stopMonitor();
          setStatus("Transcribing command...");
          setIsListening(false);
          recorder.stop();
        }
      }, MAX_RECORDING_MS + 1_000);
    } catch (error) {
      setIsListening(false);
      setStatus(voiceErrorStatus(error));
    }
  }

  async function transcribeRecording(mimeType: string) {
    stopStream(streamRef.current);
    streamRef.current = undefined;
    zaruApi.companion.report("thinking", "Transcribing");
    const blob = new Blob(chunksRef.current, { type: mimeType });
    chunksRef.current = [];
    if (blob.size < 800) {
      setStatus("No speech detected - tap the mic and try again");
      zaruApi.companion.report("idle");
      return;
    }

    try {
      const audioBase64 = arrayBufferToBase64(await recordingToWav(blob));
      const result = await zaruApi.voice.transcribe({ audioBase64, mimeType: "audio/wav" });
      setStatus(`Heard: ${result.text}`);
      awaitingReplyRef.current = { since: Date.now() };
      commandRef.current(result.text);
    } catch (error) {
      // Nothing recognisable was said: end the conversation instead of looping.
      setConversation(false);
      setStatus(voiceErrorStatus(error));
      zaruApi.companion.report("idle");
    }
  }

  startRef.current = startRecordedTranscription;

  function startBrowserRecognition() {
    const Recognition = getSpeechRecognitionConstructor();
    if (!Recognition) {
      setStatus("Voice input requires the Electron app");
      return;
    }

    const recognition = new Recognition();
    recognition.lang = "ru-RU";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let finalText = "";
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) finalText += result[0].transcript;
      }
      if (!finalText.trim()) return;
      setStatus(`Heard: ${finalText.trim()}`);
      commandRef.current(finalText.trim());
    };
    recognition.onerror = (event) => {
      setStatus(
        event.error === "aborted"
          ? "Voice paused"
          : event.error === "no-speech"
            ? "No speech detected - tap the mic and try again"
            : event.error === "not-allowed"
              ? "Microphone permission is required"
              : "Voice recognition failed"
      );
      setIsListening(false);
    };
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    setStatus("Listening for a command...");
    setIsListening(true);
    recognition.start();
  }

  return {
    isListening,
    /** Listening now, or waiting to listen again after Zaru's spoken reply. */
    conversationActive,
    stop: () => stopConversation({ sendSpeech: false }),
    status,
    supported: supportsRecordedTranscription() || getSpeechRecognitionConstructor() !== undefined,
    toggleListening
  };
}

function supportsRecordedTranscription(): boolean {
  return Boolean(
    zaruApi.runtime?.mode === "electron" &&
    typeof navigator.mediaDevices !== "undefined" &&
    typeof MediaRecorder !== "undefined"
  );
}

function preferredMimeType(): string | undefined {
  return ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((type) =>
    MediaRecorder.isTypeSupported(type)
  );
}

function stopStream(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function voiceErrorStatus(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/notallowed|permission|denied/i.test(message)) return "Microphone permission is required";
  if (/did not detect speech/i.test(message)) return "No speech detected - try again";
  if (/not installed|not configured/i.test(message))
    return "Install whisper.cpp and the Whisper model in Settings → Voice";
  if (/network|fetch|unreachable/i.test(message))
    return "Voice service is offline - check your connection";
  return "Voice transcription failed - try again";
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | undefined {
  const voiceWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return voiceWindow.SpeechRecognition ?? voiceWindow.webkitSpeechRecognition;
}
