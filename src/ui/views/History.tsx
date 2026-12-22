import { useState } from "react";
import { api } from "../api.ts";
import { dateTime, duration, State, useApp } from "../context.tsx";
import { Terminal } from "../Terminal.tsx";

interface Found {
  sessionId: string;
  line: number;
  text: string;
}

export function History() {
  const app = useApp();
  const { t, snapshot, project, agentName } = app;
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const sessions = snapshot.sessions.filter((session) => session.projectId === project!.id);
  const session = sessions.find((candidate) => candidate.id === selected);
  const taskLabel = (id: string | null) => {
    const task = snapshot.tasks.find((candidate) => candidate.id === id);
    return task ? `#${task.number} ${task.title}` : "–";
  };
  const report = () => app.run(async () => {
    const text = await api<string>("GET", `/api/projects/${project!.id}/report`);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
    link.download = `agentdeck-${project!.name.replace(/[^\p{L}\p{N}_-]+/gu, "-")}-${new Date().toISOString().slice(0, 10)}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  const search = () => app.run(async () => setFound(await api<Found[]>("GET", `/api/projects/${project!.id}/search?q=${encodeURIComponent(query)}`)));
  return (
    <div className="page">
      <div className="page-bar">
        <h1>{t("nav.history")}</h1>
        <form className="search" onSubmit={(event) => { event.preventDefault(); void search(); }}>
          <input type="search" required value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("history.searchLabel")} placeholder={t("history.searchLabel")} />
          <button>{t("common.search")}</button>
          {found && <button type="button" onClick={() => { setFound(null); setQuery(""); }}>{t("history.clear")}</button>}
        </form>
        <button className="primary" onClick={() => void report()}>{t("history.report")}</button>
      </div>
      <div className="split">
        <div className="list-pane">
          {found ? (
            <>
              <p className="muted" role="status">{found.length === 0 ? t("history.noResults") : t("history.results", { count: found.length })}</p>
              <ul className="rows found">
                {found.map((item) => {
                  const source = sessions.find((candidate) => candidate.id === item.sessionId);
                  return (
                    <li key={`${item.sessionId}:${item.line}`}>
                      <button aria-pressed={selected === item.sessionId} onClick={() => setSelected(item.sessionId)}>
                        <span>{source ? `${agentName(source.agentId)} · ${dateTime(source.startedAt)}` : item.sessionId}</span><span className="mono">{item.line}: {item.text}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : sessions.length === 0 ? <p className="muted">{t("history.empty")}</p> : (
            <ul className="rows sessions">
              {sessions.map((item) => (
                <li key={item.id}>
                  <button aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
                    <State value={item.status === "exited" && item.exitCode !== 0 ? "failed" : item.status} label={t(`session.${item.status}`)} />
                    <span><b>{agentName(item.agentId)}</b> · {t(`kind.${item.kind}`)}<small>{item.taskId ? `${taskLabel(item.taskId)} · ` : ""}{dateTime(item.startedAt)}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="log-pane">
          {!session ? <p className="muted">{t("history.select")}</p> : (
            <>
              <dl className="facts">
                <div><dt>{t("history.task")}</dt><dd>{taskLabel(session.taskId)}</dd></div>
                <div><dt>{t("history.duration")}</dt><dd>{session.endedAt || session.status === "running" ? duration(session.startedAt, session.endedAt) : t("history.unknown")}</dd></div>
                <div><dt>{t("history.exit")}</dt><dd>{session.exitCode ?? t("history.unknown")}</dd></div>
                <div><dt>{t("history.files")}</dt><dd className="mono">{session.changedFiles === null ? t("history.unknown") : session.changedFiles.join(", ") || "0"}</dd></div>
                <div className="full"><dt>{t("history.command")}</dt><dd className="mono">{session.command}</dd></div>
              </dl>
              <div className="actions start">
                <button aria-pressed={searchOpen} onClick={() => setSearchOpen(!searchOpen)}>{t("terminal.search")}</button>
                {session.status !== "running" && <button className="danger" onClick={async () => {
                  if (await app.confirm(t("history.deleteText"), t("common.delete"))) await app.run(() => api("DELETE", `/api/sessions/${session.id}`));
                }}>{t("common.delete")}</button>}
              </div>
              <Terminal key={session.id} session={session} searchOpen={searchOpen} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
