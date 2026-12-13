import { useEffect, useState } from "react";
import { Brush, RefreshCw, Undo2 } from "lucide-react";
import type { CleanupAction, CleanupItemView, CleanupPreviewView, CleanupReportView } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const GROUPS: Array<{ kind: CleanupItemView["kind"]; title: string; actions: Array<[CleanupAction, string]> }> = [
  { kind: "duplicate", title: "Дубли", actions: [["trash", "Сравнить"], ["dismiss", "Оставить"]] },
  { kind: "empty", title: "Пустые заметки", actions: [["trash", "В корзину"], ["dismiss", "Оставить"]] },
  { kind: "task", title: "Забытые задачи", actions: [["tick", "Сделано"], ["dismiss", "Не трогать"]] },
  { kind: "stale", title: "Проекты без движения", actions: [["pause", "На паузу"], ["dismiss", "Ещё в работе"]] }
];

function errorText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

/**
 * «Уборка» on the Today screen. Nothing changes without a click; duplicates are compared side by
 * side first; «в корзину» = the vault's .trash after a snapshot; every click can be taken back.
 */
export function CleanupCard(props: { enabled: boolean; onEnable: () => void }) {
  const [report, setReport] = useState<CleanupReportView>();
  const [open, setOpen] = useState<CleanupItemView["kind"]>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [canUndo, setCanUndo] = useState(false);
  const [compare, setCompare] = useState<{ id: string; preview: CleanupPreviewView }>();

  useEffect(() => {
    void zaruApi.cleanup.get().then(setReport);
  }, []);

  const scan = async () => {
    setBusy(true);
    try {
      setReport(await zaruApi.cleanup.scan());
      setNote(undefined);
    } finally {
      setBusy(false);
    }
  };

  const act = async (item: CleanupItemView, action: CleanupAction) => {
    // A duplicate is never trashed straight from the list: first both notes side by side.
    if (item.kind === "duplicate" && action === "trash" && compare?.id !== item.id) {
      try {
        setCompare({ id: item.id, preview: await zaruApi.cleanup.preview(item.id) });
      } catch (cause) {
        setNote(errorText(cause));
      }
      return;
    }
    setBusy(true);
    try {
      const result = await zaruApi.cleanup.act(item.id, action);
      if (result.report) setReport(result.report);
      setNote(result.message);
      setCanUndo(!!result.canUndo);
      setCompare(undefined);
    } catch (cause) {
      setNote(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    try {
      const result = await zaruApi.cleanup.undo();
      if (result.report) setReport(result.report);
      setNote(result.message);
      setCanUndo(!!result.canUndo);
    } catch (cause) {
      setNote(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const items = report?.items ?? [];
  return (
    <article className="today-card today-wide">
      <h2>
        <Brush size={16} /> Уборка
        <button className="link-button today-card-action" disabled={busy} onClick={() => void scan()}>
          <RefreshCw size={12} className={busy ? "spin" : ""} /> {report ? "Проверить снова" : "Проверить хранилище"}
        </button>
      </h2>
      {!report && <p className="muted">Найду дубли, пустые заметки, забытые задачи и проекты без движения. Ничего не меняю без твоего клика.</p>}
      {report && !items.length && <p className="muted">Всё чисто ({report.scanned} заметок).</p>}
      {report && items.length > 0 && (
        <div className="cleanup-groups">
          {GROUPS.map((group) => {
            const list = items.filter((item) => item.kind === group.kind);
            if (!list.length) return null;
            const expanded = open === group.kind;
            return (
              <div key={group.kind} className="cleanup-group">
                <button className="cleanup-head" onClick={() => setOpen(expanded ? undefined : group.kind)}>
                  <span>{group.title}</span>
                  <b>{list.length}</b>
                </button>
                {expanded && (
                  <ul className="cleanup-list">
                    {list.slice(0, 40).map((item) => (
                      <li key={item.id} className={compare?.id === item.id ? "comparing" : ""}>
                        <div className="cleanup-row">
                          <span className="cleanup-text">
                            {item.title}
                            <small className="muted"> — {item.detail}</small>
                          </span>
                          <span className="cleanup-actions">
                            {group.actions.map(([action, label]) => (
                              <button key={action} disabled={busy} className={action === "dismiss" ? "subtle" : ""} onClick={() => void act(item, action)}>
                                {label}
                              </button>
                            ))}
                          </span>
                        </div>
                        {compare?.id === item.id && (
                          <div className="cleanup-compare">
                            <div>
                              <p className="compare-label">Остаётся: {compare.preview.keep}</p>
                              <pre>{compare.preview.keepText}</pre>
                            </div>
                            <div>
                              <p className="compare-label">В корзину: {compare.preview.path}</p>
                              <pre>{compare.preview.text}</pre>
                            </div>
                            <div className="compare-foot">
                              {compare.preview.same ? (
                                <span className="muted">Тексты совпадают полностью: заголовки, слова, ссылки и картинки.</span>
                              ) : (
                                <span className="compare-diff">Заметки уже различаются — удалять не буду.</span>
                              )}
                              <button disabled={busy || !compare.preview.same} onClick={() => void act(item, "trash")}>
                                Убрать копию в корзину
                              </button>
                              <button className="subtle" onClick={() => setCompare(undefined)}>
                                Отмена
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                    {list.length > 40 && <li className="muted">…и ещё {list.length - 40}</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
      {note && (
        <p className="today-hint cleanup-note">
          {note}
          {canUndo && (
            <button className="link-button" disabled={busy} onClick={() => void undo()}>
              <Undo2 size={12} /> Вернуть
            </button>
          )}
        </p>
      )}
      <p className="today-hint">
        Перед каждым «в корзину» Zaru делает снимок хранилища; файл уходит в .trash, а не удаляется.
        {!props.enabled && (
          <>
            {" "}
            По воскресеньям может сам собирать этот список.{" "}
            <button className="link-button" onClick={props.onEnable}>
              Включить
            </button>
          </>
        )}
      </p>
    </article>
  );
}
