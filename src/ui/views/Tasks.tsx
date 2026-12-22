import { useState } from "react";
import type { TaskStatus, TaskView } from "../../shared/types.ts";
import { api } from "../api.ts";
import { dateTime, Dialog, Field, lines, State, useApp, waitText } from "../context.tsx";
import type { Key } from "../i18n.ts";

const COLUMNS: { key: Key; states: TaskStatus[] }[] = [
  { key: "column.waiting", states: ["failed", "changes", "todo"] },
  { key: "column.running", states: ["running"] },
  { key: "column.review", states: ["review"] },
  { key: "column.closed", states: ["done", "cancelled"] },
];

export function Tasks() {
  const { t, snapshot, project } = useApp();
  const tasks = snapshot.tasks.filter((task) => task.projectId === project!.id);
  const [editing, setEditing] = useState<TaskView | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = tasks.find((task) => task.id === openId);
  return (
    <div className="page">
      <div className="page-bar">
        <h1>{t("nav.tasks")}</h1>
        <button className="primary" onClick={() => setEditing("new")}>{t("task.new")}</button>
      </div>
      {tasks.length === 0 && <p className="muted">{t("task.first")}</p>}
      <div className="columns">
        {COLUMNS.map((column) => {
          const items = tasks.filter((task) => column.states.includes(task.status));
          return (
            <section key={column.key} aria-label={t(column.key)}>
              <h2>{t(column.key)} <span className="count">{items.length}</span></h2>
              {items.length === 0 && <p className="muted">{t("task.empty")}</p>}
              <ul className="strips">{items.map((task) => <li key={task.id}><TaskStrip task={task} onOpen={() => setOpenId(task.id)} /></li>)}</ul>
            </section>
          );
        })}
      </div>
      {open && !editing && <TaskDetails task={open} onClose={() => setOpenId(null)} onEdit={() => setEditing(open)} />}
      {editing && <TaskForm task={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskStrip({ task, onOpen }: { task: TaskView; onOpen(): void }) {
  const { t, agentName, snapshot } = useApp();
  const reviewing = task.status === "review" && task.sessionId !== null;
  const outside = snapshot.events.some((event) => event.taskId === task.id && event.kind === "outsidePaths");
  return (
    <button className={`strip task band-${task.status}`} onClick={onOpen}>
      <span className="callsign">#{task.number}</span>
      <span className="strip-main">
        <b>{task.title}</b>
        <span>{task.agentId ? agentName(task.agentId) : t("task.auto")} → {task.reviewerId ? agentName(task.reviewerId) : t("common.user")}</span>
        <span className="mono paths">{task.paths.length ? task.paths.join(", ") : t("task.wholeProject")}</span>
        <State value={reviewing ? "running" : task.status} label={reviewing ? t("event.reviewStarted") : t(`state.${task.status}`)} />
        {task.wait && <small>{waitText(t, task.wait, agentName)}</small>}
        {outside && <small className="warn">! {t("event.outsidePaths")}</small>}
      </span>
    </button>
  );
}

function TaskDetails({ task, onClose, onEdit }: { task: TaskView; onClose(): void; onEdit(): void }) {
  const app = useApp();
  const { t, snapshot, agentName } = app;
  const [form, setForm] = useState<"changes" | "handover" | null>(null);
  const [note, setNote] = useState("");
  const others = snapshot.agents.filter((agent) => agent.id !== task.agentId && agent.id !== task.reviewerId);
  const [target, setTarget] = useState(others[0]?.id ?? "");
  const events = snapshot.events.filter((event) => event.taskId === task.id);
  const idle = task.sessionId === null;
  const act = (name: string, body?: unknown) => app.run(() => api("POST", `/api/tasks/${task.id}/${name}`, body ?? {}));
  const submit = async () => {
    if (await act(form!, form === "changes" ? { note } : { agentId: target, note })) {
      setForm(null);
      setNote("");
    }
  };
  return (
    <Dialog title={`#${task.number} ${task.title}`} onClose={onClose} wide>
      <div className="details">
        <div className="detail-actions">
          <State value={task.status} label={t(`state.${task.status}`)} />
          {idle && (task.status === "todo" || task.status === "changes") && <button className="primary" onClick={() => act("start")}>{t("task.start")}</button>}
          {idle && task.status === "review" && <button className="primary" onClick={() => act("approve")}>{t("task.approve")}</button>}
          {idle && task.status === "review" && <button onClick={() => setForm("changes")}>{t("task.requestChanges")}</button>}
          {idle && task.status === "review" && task.reviewerId && <button onClick={() => act("start")}>{t("task.startReview")}</button>}
          {!idle && <button className="primary" onClick={() => app.showSession(task.sessionId!)}>{t("task.openTerminal")}</button>}
          {idle && (["failed", "cancelled", "done"].includes(task.status) || task.wait?.kind === "attempts") && <button onClick={() => act("reopen")}>{t("task.reopen")}</button>}
          {idle && !["done", "cancelled"].includes(task.status) && others.length > 0 && <button onClick={() => setForm("handover")}>{t("task.handover")}</button>}
          {idle && <button onClick={onEdit}>{t("common.edit")}</button>}
          {idle && !["done", "cancelled"].includes(task.status) && <button onClick={() => act("cancel")}>{t("task.cancel")}</button>}
          {idle && <button className="danger" onClick={async () => {
            if (await app.confirm(t("task.deleteText", { number: task.number }), t("common.delete")) && await app.run(() => api("DELETE", `/api/tasks/${task.id}`))) onClose();
          }}>{t("common.delete")}</button>}
        </div>
        {task.wait && <p className="wait">{waitText(t, task.wait, agentName)}</p>}
        {form && (
          <form className="inline-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            {form === "handover" && (
              <Field label={t("task.handoverTo")}>
                <select value={target} onChange={(event) => setTarget(event.target.value)}>{others.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select>
              </Field>
            )}
            <Field label={t(form === "changes" ? "task.requestText" : "task.handoverNote")}>
              <textarea autoFocus rows={3} required={form === "changes"} value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
            <div className="actions">
              <button type="button" onClick={() => setForm(null)}>{t("common.cancel")}</button>
              <button className="primary">{t(form === "changes" ? "task.requestChanges" : "task.handover")}</button>
            </div>
          </form>
        )}
        <dl className="facts">
          <div><dt>{t("task.agent")}</dt><dd>{task.agentId ? agentName(task.agentId) : t("task.auto")}</dd></div>
          <div><dt>{t("task.reviewer")}</dt><dd>{task.reviewerId ? agentName(task.reviewerId) : t("task.reviewUser")}</dd></div>
          <div><dt>{t("task.runs")}</dt><dd>{task.attempts} / {task.maxAttempts}</dd></div>
          <div><dt>{t("task.paths")}</dt><dd className="mono">{task.paths.join(", ") || t("task.wholeProject")}</dd></div>
        </dl>
        <pre className="prompt">{task.prompt}</pre>
        {task.summary && <><h3>{t("task.summary")}</h3><pre className="prompt">{task.summary}</pre></>}
        <h3>{t("task.history")}</h3>
        <ol className="timeline">
          {events.map((event) => (
            <li key={event.id} className={event.kind === "outsidePaths" || event.kind === "failed" ? "warn-item" : ""}>
              <time>{dateTime(event.createdAt)}</time>
              <span><b>{event.actor === "user" ? t("common.user") : agentName(event.actor)}</b> · {t(`event.${event.kind}`)}</span>
              {event.note && event.kind !== "finished" && <pre>{event.note}</pre>}
            </li>
          ))}
        </ol>
      </div>
    </Dialog>
  );
}

function TaskForm({ task, onClose }: { task: TaskView | null; onClose(): void }) {
  const app = useApp();
  const { t, snapshot, project } = app;
  const [title, setTitle] = useState(task?.title ?? "");
  const [prompt, setPrompt] = useState(task?.prompt ?? "");
  const [agentId, setAgentId] = useState(task?.agentId ?? "");
  const [reviewerId, setReviewerId] = useState(task?.reviewerId ?? "");
  const [paths, setPaths] = useState(task?.paths.join("\n") ?? "");
  const [dependsOn, setDependsOn] = useState<string[]>(task?.dependsOn ?? []);
  const [maxAttempts, setMaxAttempts] = useState(task?.maxAttempts ?? 3);
  const others = snapshot.tasks.filter((other) => other.projectId === project!.id && other.id !== task?.id && (other.status !== "cancelled" || dependsOn.includes(other.id)));
  const options = snapshot.agents.filter((agent) => agent.enabled || agent.id === task?.agentId || agent.id === task?.reviewerId);
  const save = async () => {
    const body = { title, prompt, agentId: agentId || null, reviewerId: reviewerId || null, paths: lines(paths), dependsOn, maxAttempts };
    const saved = await app.run(() => (task ? api("PUT", `/api/tasks/${task.id}`, body) : api("POST", `/api/projects/${project!.id}/tasks`, body)));
    if (saved) onClose();
  };
  return (
    <Dialog title={t(task ? "task.edit" : "task.new")} onClose={onClose} wide>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Field label={t("task.title")}><input autoFocus required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field label={t("task.prompt")}><textarea required rows={6} value={prompt} onChange={(event) => setPrompt(event.target.value)} /></Field>
        <div className="grid2">
          <Field label={t("task.agent")}>
            <select value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">{t("task.auto")}</option>
              {options.map((agent) => <option key={agent.id} value={agent.id} disabled={agent.id === reviewerId}>{agent.name}</option>)}
            </select>
          </Field>
          <Field label={t("task.reviewer")}>
            <select value={reviewerId} onChange={(event) => setReviewerId(event.target.value)}>
              <option value="">{t("task.reviewUser")}</option>
              {options.map((agent) => <option key={agent.id} value={agent.id} disabled={agent.id === agentId}>{agent.name}</option>)}
            </select>
          </Field>
          <Field label={t("task.paths")} hint={t("task.pathsHint")}><textarea className="mono" rows={3} value={paths} onChange={(event) => setPaths(event.target.value)} /></Field>
          <fieldset className="field">
            <legend>{t("task.depends")}</legend>
            <div className="checks">
              {others.length === 0 && <small>{t("task.dependsNone")}</small>}
              {others.map((other) => (
                <label key={other.id}>
                  <input type="checkbox" checked={dependsOn.includes(other.id)} onChange={(event) => setDependsOn(event.target.checked ? [...dependsOn, other.id] : dependsOn.filter((id) => id !== other.id))} />
                  #{other.number} {other.title}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={t("task.maxAttempts")} hint={t("task.maxAttemptsHint")}><input type="number" min={1} max={20} value={maxAttempts} onChange={(event) => setMaxAttempts(event.target.valueAsNumber)} /></Field>
        </div>
        <div className="actions">
          <button type="button" onClick={onClose}>{t("common.cancel")}</button>
          <button className="primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
