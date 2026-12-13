import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import {
  BookOpen,
  Copy,
  LockKeyhole,
  Mic,
  Plus,
  Radio,
  Send,
  Square,
  Volume2,
  VolumeX
} from "lucide-react";
import type {
  CompanionState,
  Conversation,
  ConversationSummary,
  MemorySource,
  Message
} from "@zaru/shared";
import { CompanionCore } from "../../components/CompanionCore";
import { useVoiceCommand, type VoiceCommandOptions } from "../../hooks/useVoiceCommand";
import { zaruApi } from "../../app/zaruApi";

export function ConversationView(props: {
  conversation: Conversation | undefined;
  conversations: ConversationSummary[];
  companionState: CompanionState;
  onSelectConversation: (id: string) => Promise<void>;
  onCreateConversation: () => void;
  onSendMessage: (text: string, allowSensitiveContext?: boolean, speak?: boolean) => Promise<void>;
  onCancel: () => void;
  speakAllResponses: boolean;
  onToggleSpeakAll: (next: boolean) => void;
  voiceOptions: VoiceCommandOptions;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string>();
  const transcriptRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const speakResponses = props.speakAllResponses;
  const messages = useMemo(() => props.conversation?.messages ?? [], [props.conversation?.messages]);
  const lastRole = messages.at(-1)?.role;
  const lastText = messages.at(-1)?.content.map((block) => (block.type === "text" ? block.text : "")).join("") ?? "";

  // Follow the conversation as it grows, unless the user scrolled up to read.
  useEffect(() => {
    const box = transcriptRef.current;
    if (!box) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
    if (nearBottom || lastRole === "user") box.scrollTop = box.scrollHeight;
  }, [messages.length, lastText, lastRole]);

  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }, [props.conversation?.id]);

  // The box grows with the text up to a limit, then scrolls.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 260)}px`;
  }, [text]);

  async function send() {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setSendError(undefined);
    try {
      await props.onSendMessage(value);
      setText("");
    } catch (error) {
      // Keep what was typed: nothing is lost when sending fails.
      setSendError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': /, "") : String(error));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }
  // Voice commands are always answered aloud by the main process.
  const voice = useVoiceCommand((command) => {
    void props.onSendMessage(command, false, true);
    setText("");
  }, props.voiceOptions);

  return (
    <section className="conversation-layout">
      <aside className="conversation-list">
        <div className="panel-kicker">
          <Radio size={13} /> Session archive
        </div>
        <button className="primary-action" onClick={props.onCreateConversation}>
          <Plus size={16} />
          New conversation
        </button>
        {props.conversations.map((conversation) => (
          <button
            key={conversation.id}
            className={props.conversation?.id === conversation.id ? "selected" : ""}
            onClick={() => void props.onSelectConversation(conversation.id)}
          >
            <strong>{conversation.title}</strong>
            <span>{conversation.messageCount} messages</span>
          </button>
        ))}
      </aside>
      <div className="conversation-main">
        <div className="conversation-header">
          <CompanionCore state={props.companionState} />
          <div>
            <p className="eyebrow">Conversation</p>
            <h1>{props.conversation?.title ?? "Start a conversation"}</h1>
            <div className="conversation-meta">
              <span>{props.conversation?.provider ?? "local"}</span>
              <span>{props.conversation?.model ?? "standby"}</span>
              <span>{props.conversation?.messages.length ?? 0} events</span>
            </div>
          </div>
        </div>
        <div className="transcript" aria-live="polite" ref={transcriptRef}>
          {messages.length ? (
            messages.map((message) => {
              const sources = readMemorySources(message);
              const omittedSensitiveCount = readNumber(message.metadata?.omittedSensitiveCount);
              const originalQuery =
                typeof message.metadata?.originalQuery === "string"
                  ? message.metadata.originalQuery
                  : "";
              return (
                <article key={message.id} className={`message ${message.role}`}>
                  {message.role === "assistant" && message.status !== "completed" && (
                    <header>
                      <small className={message.status === "failed" ? "failed" : "thinking"}>
                        {message.status === "streaming" ? "Zaru думает…" : message.status === "failed" ? "Ошибка" : message.status}
                      </small>
                    </header>
                  )}
                  {message.content.map((block, index) =>
                    block.type === "text" ? (
                      message.role === "assistant" ? (
                        block.text ? (
                          <div key={index} className="message-markdown">
                            <ReactMarkdown>{block.text}</ReactMarkdown>
                          </div>
                        ) : null
                      ) : (
                        <UserText key={index} text={block.text} />
                      )
                    ) : block.type === "artifactReference" ? (
                      <p key={index}>Artifact: {block.title}</p>
                    ) : null
                  )}
                  {message.role === "assistant" && (
                    <div className="message-tools">
                      {sources.length > 0 && (
                        <div className="memory-sources">
                          <span>
                            <BookOpen size={13} /> Sources from Second Brain
                          </span>
                          {sources.map((source) => (
                            <button
                              key={source.path}
                              onClick={() => void zaruApi.vault.openMemory(source.path)}
                              title={source.excerpt}
                            >
                              <strong>{source.title}</strong>
                              <small>{source.path}</small>
                            </button>
                          ))}
                        </div>
                      )}
                      {omittedSensitiveCount > 0 && originalQuery && (
                        <button
                          className="sensitive-context"
                          onClick={() => void props.onSendMessage(originalQuery, true)}
                        >
                          <LockKeyhole size={14} /> Use {omittedSensitiveCount} private source
                          {omittedSensitiveCount === 1 ? "" : "s"}
                        </button>
                      )}
                      <button
                        className="icon-button"
                        onClick={() =>
                          void navigator.clipboard?.writeText(
                            message.content
                              .map((block) => (block.type === "text" ? block.text : ""))
                              .join("\n")
                          )
                        }
                      >
                        <Copy size={14} /> Copy
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          ) : (
            <div className="empty-state">Напиши Zaru что угодно: вопрос, задачу, «запомни …» или вставь длинный текст.</div>
          )}
        </div>
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <button type="button" onClick={props.onCancel} aria-label="Stop current response">
            <Square size={17} />
          </button>
          <button
            type="button"
            className={voice.isListening ? "voice-button active" : "voice-button"}
            onClick={voice.conversationActive ? voice.stop : voice.toggleListening}
            title={voice.conversationActive ? "End conversation (Esc)" : voice.status}
            aria-label={voice.conversationActive ? "End voice conversation" : "Start voice input"}
          >
            {voice.conversationActive ? <Square size={16} /> : <Mic size={17} />}
          </button>
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Сообщение Zaru… (Enter — отправить, Shift+Enter — новая строка)"
            aria-label="Message"
          />
          <button
            type="button"
            className={speakResponses ? "voice-button active" : "voice-button"}
            onClick={() => {
              const next = !speakResponses;
              props.onToggleSpeakAll(next);
              if (!next) void zaruApi.speech.stop();
            }}
            title={
              speakResponses
                ? "Speaking all replies"
                : "Speaking replies to voice commands only"
            }
            aria-label="Toggle spoken responses"
          >
            {speakResponses ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
          <button type="submit" disabled={sending || !text.trim()} aria-label="Send">
            <Send size={17} />
          </button>
        </form>
        {sendError && (
          <p className="send-error" role="alert">
            Не отправилось: {sendError}. Текст остался в поле — можно попробовать ещё раз.
          </p>
        )}
        {text.length > 2_000 && <p className="composer-count">{text.length.toLocaleString("ru-RU")} знаков</p>}
        <p className={`voice-status ${voice.isListening ? "active" : ""}`}>
          <span className="signal-dot" /> {voice.status}
        </p>
      </div>
    </section>
  );
}

/** Long pastes are folded so the conversation stays readable. */
function UserText(props: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = props.text.length > 900 || props.text.split("\n").length > 14;
  if (!long) return <p className="message-plain">{props.text}</p>;
  return (
    <div>
      <p className={`message-plain ${open ? "" : "folded"}`}>{open ? props.text : props.text.slice(0, 700)}</p>
      <button type="button" className="fold-toggle" onClick={() => setOpen(!open)}>
        {open ? "Свернуть" : `Показать полностью · ${props.text.length.toLocaleString("ru-RU")} знаков`}
      </button>
    </div>
  );
}

function readMemorySources(message: Message): MemorySource[] {
  const value = message.metadata?.memorySources;
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is MemorySource => {
    if (!item || typeof item !== "object") return false;
    const source = item as Record<string, unknown>;
    return (
      typeof source.path === "string" &&
      typeof source.title === "string" &&
      typeof source.excerpt === "string"
    );
  });
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
