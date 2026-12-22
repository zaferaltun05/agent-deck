import { cloneElement, createContext, type HTMLAttributes, type ReactElement, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import type { CommandPreview, Project, Snapshot, TaskView } from "../shared/types.ts";
import type { ApiError } from "./api.ts";
import { en, type Key, type Translate } from "./i18n.ts";

export type View = "tower" | "tasks" | "messages" | "changes" | "history" | "settings";

export interface App {
  t: Translate;
  snapshot: Snapshot;
  project: Project | null;
  go(view: View): void;
  /** Runs an action, shows its error, and asks for a command approval when one is needed. Resolves to true on success. */
  run(action: () => Promise<unknown>): Promise<boolean>;
  notify(text: string): void;
  confirm(text: string, label: string): Promise<boolean>;
  agentName(id: string): string;
  showSession(id: string): void;
  shownSession: string | null;
}

export const AppContext = createContext<App>(null!);
export const useApp = () => useContext(AppContext);

export interface ApprovalRequest {
  preview: CommandPreview;
  kind: "terminal" | "task";
  resolve(approved: boolean): void;
}

export function errorText(t: Translate, error: ApiError): string {
  const key = `error.${error.code}` as Key;
  const detail = typeof error.detail === "string" || typeof error.detail === "number" ? String(error.detail) : "";
  if (error.code === "TASK_WAITS") return waitText(t, error.detail);
  return key in KNOWN ? t(key, { detail }) : t("error.unknown", { detail: `${error.code} ${detail}` });
}

const KNOWN: Record<string, string> = en;

export function waitText(t: Translate, wait: NonNullable<TaskView["wait"]>, agentName: (id: string) => string = (id) => id): string {
  switch (wait.kind) {
    case "dependency":
    case "conflict":
      return t(`wait.${wait.kind}`, { tasks: wait.tasks.map((number) => `#${number}`).join(", ") });
    case "approval":
      return t("wait.approval", { agent: agentName(wait.agentId) });
    case "retry":
      return t("wait.retry", { time: clock(wait.at) });
    default:
      return t(`wait.${wait.kind}`);
  }
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(document.documentElement.lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(document.documentElement.lang, { dateStyle: "short", timeStyle: "short" });
}

export function duration(from: string, to: string | null, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor(((to === null ? now : Date.parse(to)) - Date.parse(from)) / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return `${hours > 0 ? `${hours}:` : ""}${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

/** Elapsed time that counts up while the session runs. */
export function Elapsed({ from, to }: { from: string; to: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (to !== null) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [to]);
  return <time className="mono">{duration(from, to)}</time>;
}

export const SYMBOL = { todo: "○", running: "▶", review: "◇", changes: "↺", done: "✓", failed: "✕", cancelled: "–", exited: "✓", stopped: "■", interrupted: "!" } as const;

export function State({ value, label }: { value: keyof typeof SYMBOL; label: string }) {
  return <span className={`state state-${value}`}><span aria-hidden="true">{SYMBOL[value]}</span> {label}</span>;
}

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useApp();
  useEffect(() => {
    ref.current!.showModal();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={t("common.close")}>✕</button>
      </header>
      {children}
    </dialog>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactElement<HTMLAttributes<HTMLElement>> }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, ...(hint ? { "aria-describedby": `${id}-hint` } : {}) })}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export const lines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
