import { useEffect, useRef, useState } from "react";
import type { Session } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Elapsed, State, useApp, waitText } from "../context.tsx";
import { Terminal } from "../Terminal.tsx";

export function Tower() {
  const app = useApp();
  const { t, snapshot, project } = app;
  const sessions = snapshot.sessions.filter((session) => session.projectId === project!.id);
  const running = sessions.filter((session) => session.status === "running");
  const waiting = snapshot.tasks.filter((task) => task.projectId === project!.id && task.sessionId === null && !["done", "cancelled"].includes(task.status));
  const [layout, setLayout] = useState(2);
  const [panes, setPanes] = useState<string[]>([]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const installed = snapshot.agents.filter((agent) => agent.resolved !== null);
  const [agentId, setAgentId] = useState(installed[0]?.id ?? "");

  const show = (id: string) => setPanes((current) => (current.slice(0, layout).includes(id) ? current : [id, ...current.filter((other) => other !== id)]));
  useEffect(() => {
    if (app.shownSession) show(app.shownSession);
  }, [app.shownSession]);

  // New sessions take a free place or the place of an ended one; they never replace a running view.
  const runningIds = running.map((session) => session.id).join();
  useEffect(() => {
    setPanes((current) => {
      const next = current.filter((id) => sessions.some((session) => session.id === id));
      for (const session of [...running].reverse()) {
        if (next.includes(session.id) || closed.has(session.id)) continue;
        const ended = next.findIndex((id) => sessions.find((other) => other.id === id)?.status !== "running");
        if (next.length >= layout && ended >= 0) next[ended] = session.id;
        else next.push(session.id);
      }
      return next;
    });
  }, [runningIds, layout, project!.id]);

  const visible = panes.slice(0, layout).map((id) => sessions.find((session) => session.id === id)).filter((session) => session !== undefined);
  return (
    <div className="tower">
      <aside className="board">
        <form className="open-terminal" onSubmit={(event) => {
          event.preventDefault();
          void app.run(async () => app.showSession((await api<Session>("POST", `/api/projects/${project!.id}/terminals`, { agentId })).id));
        }}>
          <select value={agentId} onChange={(event) => setAgentId(event.target.value)} aria-label={t("tower.agent")}>
            {snapshot.agents.map((agent) => (
              <option key={agent.id} value={agent.id} disabled={agent.resolved === null}>{agent.name}{agent.resolved === null ? ` (${t("tower.notInstalled")})` : ""}</option>
            ))}
          </select>
          <button className="primary" disabled={!agentId}>{t("tower.open")}</button>
        </form>

        <h2>{t("tower.sessions")} <span className="count">{running.length}/{snapshot.settings.maxSessions}</span></h2>
        {running.length === 0 && <p className="muted">{t("tower.noSessions")}</p>}
        <ul className="strips">
          {running.map((session) => {
            const task = snapshot.tasks.find((candidate) => candidate.id === session.taskId);
            return (
              <li key={session.id}>
                <button className={`strip band-${session.kind === "review" ? "review" : "running"}`} aria-pressed={visible.some((pane) => pane.id === session.id)} onClick={() => show(session.id)}>
                  <span className="callsign">{task ? `#${task.number}` : "TTY"}</span>
                  <span className="strip-main"><b>{app.agentName(session.agentId)}</b><span>{task?.title ?? t("kind.terminal")}</span></span>
                  <span className="strip-side"><Elapsed from={session.startedAt} to={null} /><small>{t(`kind.${session.kind}`)}</small></span>
                </button>
              </li>
            );
          })}
        </ul>

        <h2>{t("tower.waiting")} <span className="count">{waiting.length}</span></h2>
        {waiting.length === 0 && <p className="muted">{t("tower.noWaiting")}</p>}
        <ul className="strips">
          {waiting.map((task) => (
            <li key={task.id}>
              <button className={`strip band-${task.status}`} onClick={() => app.go("tasks")}>
                <span className="callsign">#{task.number}</span>
                <span className="strip-main">
                  <b>{task.title}</b>
                  <span>{task.agentId ? app.agentName(task.agentId) : t("task.auto")}</span>
                  {task.wait && <small>{waitText(t, task.wait, app.agentName)}</small>}
                </span>
                <span className="strip-side"><State value={task.status} label={t(`state.${task.status}`)} /></span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="stage">
        <div className="stage-bar">
          <span className="muted">{t("terminal.keys")}</span>
          <div className="segmented" role="group" aria-label={t("tower.layout")}>
            {[1, 2, 4].map((count) => <button key={count} aria-pressed={layout === count} onClick={() => setLayout(count)}>{count}</button>)}
          </div>
        </div>
        {visible.length === 0
          ? <p className="stage-empty">{t("tower.empty")}</p>
          : (
            <div className={`panes panes-${Math.min(layout, visible.length)}`}>
              {visible.map((session) => (
                <Pane key={session.id} session={session} onClose={() => {
                  setClosed(new Set([...closed, session.id]));
                  setPanes(panes.filter((id) => id !== session.id));
                }} />
              ))}
            </div>
          )}
      </section>
    </div>
  );
}

function Pane({ session, onClose }: { session: Session; onClose(): void }) {
  const app = useApp();
  const { t, snapshot } = app;
  const [searchOpen, setSearchOpen] = useState(false);
  const findButton = useRef<HTMLButtonElement>(null);
  const task = snapshot.tasks.find((candidate) => candidate.id === session.taskId);
  const running = session.status === "running";
  const agent = snapshot.agents.find((candidate) => candidate.id === session.agentId);
  return (
    <article className="pane">
      <header>
        <State value={session.status} label={running ? t(`kind.${session.kind}`) : `${t(`session.${session.status}`)}${session.exitCode === null ? "" : ` (${session.exitCode})`}`} />
        <b className="pane-title" title={session.command}>{app.agentName(session.agentId)}{task ? ` · #${task.number} ${task.title}` : ""}</b>
        <Elapsed from={session.startedAt} to={running ? null : (session.endedAt ?? session.startedAt)} />
        <button ref={findButton} aria-pressed={searchOpen} onClick={() => setSearchOpen(!searchOpen)}>{t("common.search")}</button>
        {running && session.kind === "work" && agent?.promptMode === "type" && (
          <button onClick={() => app.run(() => api("POST", `/api/sessions/${session.id}/finish`))}>{t("terminal.finish")}</button>
        )}
        {running
          ? <button className="danger" onClick={async () => {
              if (await app.confirm(t("terminal.stopText"), t("terminal.stop"))) await app.run(() => api("POST", `/api/sessions/${session.id}/stop`));
            }}>{t("terminal.stop")}</button>
          : null}
        <button className="quiet" onClick={onClose} aria-label={t("terminal.close")} title={t("terminal.close")}>✕</button>
      </header>
      <Terminal session={session} searchOpen={searchOpen} onLeave={() => findButton.current?.focus()} />
    </article>
  );
}
