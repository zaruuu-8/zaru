import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import { Copy, CornerDownLeft, MessageSquare, Mic, Square, X } from "lucide-react";
import { zaruApi } from "../../app/zaruApi";
import { useVoiceCommand } from "../../hooks/useVoiceCommand";
import "./quickbar.css";

/** What to do with text selected in another app. */
const ACTIONS: Array<{ label: string; message: (text: string) => string }> = [
  { label: "Сохранить в Second Brain", message: (text) => `сохрани:\n${text}` },
  { label: "Объяснить", message: (text) => `Объясни простыми словами:\n\n${text}` },
  { label: "Кратко", message: (text) => `Кратко перескажи главное, списком:\n\n${text}` },
  { label: "Перевести", message: (text) => `Переведи (русский ↔ английский), сохрани смысл и тон:\n\n${text}` },
  {
    label: "Черновик ответа",
    message: (text) => `Напиши черновик ответа на это сообщение от моего имени — коротко и по-человечески. Ничего не отправляй:\n\n${text}`
  }
];

/** Rendered in the ⌥Space window (index.html#quickbar). */
export function QuickBar() {
  const [text, setText] = useState("");
  const [selection, setSelection] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<string>();
  const [reply, setReply] = useState<string>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const send = useCallback(
    async (message: string, shown?: string) => {
      const value = message.trim();
      if (!value || busy) return;
      setBusy(true);
      setError(undefined);
      setReply(undefined);
      setCopied(false);
      setAsked(shown ?? value);
      setText("");
      try {
        const result = await zaruApi.quickbar.ask(value);
        setReply(result.reply || "(пустой ответ)");
        setSelection(undefined);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': /, "") : String(cause));
        setText(shown ?? value);
      } finally {
        setBusy(false);
      }
    },
    [busy]
  );

  const voice = useVoiceCommand((command) => void send(command), { conversation: false });

  useEffect(() => {
    document.documentElement.classList.add("quickbar-mode");
    return zaruApi.quickbar.onOpened((open) => {
      // Each opening starts fresh, except a draft that was never sent.
      setSelection(open.selection);
      setNote(open.note);
      setReply(undefined);
      setAsked(undefined);
      setError(undefined);
      setTimeout(() => inputRef.current?.focus(), 30);
    });
  }, []);

  // The window follows the content: small when empty, taller with an answer.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => void zaruApi.quickbar.resize(root.offsetHeight + 2));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 160)}px`;
  }, [text]);

  function withSelection(instruction: string): string {
    return selection ? `${instruction}\n\n---\n${selection}` : instruction;
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      void zaruApi.quickbar.hide();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void zaruApi.quickbar.openChat();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (text.trim()) void send(withSelection(text), text.trim());
    }
  }

  return (
    <div className="quickbar" ref={rootRef} onKeyDown={(event) => event.key === "Escape" && void zaruApi.quickbar.hide()}>
      <div className="quickbar-row">
        <span className={`quickbar-dot ${busy ? "busy" : voice.isListening ? "listening" : ""}`} aria-hidden />
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          autoFocus
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={
            voice.isListening ? "Слушаю…" : selection ? "Что сделать с выделенным? Или выбери ниже" : "Спроси Zaru или дай команду…"
          }
          aria-label="Ask Zaru"
        />
        <button
          type="button"
          className={`quickbar-icon ${voice.isListening ? "active" : ""}`}
          onClick={voice.isListening || voice.conversationActive ? voice.stop : voice.toggleListening}
          title="Сказать голосом"
          aria-label="Voice"
        >
          {voice.isListening ? <Square size={15} /> : <Mic size={16} />}
        </button>
      </div>

      {selection && (
        <div className="quickbar-selection">
          <div className="quickbar-chip">
            <span>Выделенный текст · {selection.length.toLocaleString("ru-RU")} знаков</span>
            <button type="button" onClick={() => setSelection(undefined)} aria-label="Убрать выделенный текст">
              <X size={12} />
            </button>
          </div>
          <p className="quickbar-preview">{selection.slice(0, 220)}</p>
          <div className="quickbar-actions">
            {ACTIONS.map((action) => (
              <button key={action.label} type="button" disabled={busy} onClick={() => void send(action.message(selection), action.label)}>
                {action.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {note && !selection && <p className="quickbar-note">{note}</p>}

      {(busy || reply || error) && (
        <div className="quickbar-answer">
          {asked && <p className="quickbar-asked">{asked.length > 140 ? `${asked.slice(0, 140)}…` : asked}</p>}
          {busy && <p className="quickbar-thinking">Zaru думает…</p>}
          {error && <p className="quickbar-error">Не получилось: {error}</p>}
          {reply && (
            <div className="quickbar-reply">
              <ReactMarkdown>{reply}</ReactMarkdown>
            </div>
          )}
          {reply && (
            <div className="quickbar-footer">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(reply);
                  setCopied(true);
                }}
              >
                <Copy size={13} /> {copied ? "Скопировано" : "Копировать"}
              </button>
              <button type="button" onClick={() => void zaruApi.quickbar.openChat()}>
                <MessageSquare size={13} /> Открыть в чате
              </button>
            </div>
          )}
        </div>
      )}

      <div className="quickbar-hints">
        <span>
          <CornerDownLeft size={11} /> отправить
        </span>
        <span>⇧↵ новая строка</span>
        <span>⌘↵ открыть чат</span>
        <span>Esc закрыть</span>
      </div>
    </div>
  );
}
