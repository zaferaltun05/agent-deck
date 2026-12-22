import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { dateTime, Field, useApp } from "../context.tsx";

export function Messages() {
  const app = useApp();
  const { t, snapshot, project, agentName } = app;
  const messages = snapshot.messages.filter((message) => message.projectId === project!.id);
  const [to, setTo] = useState("all");
  const [body, setBody] = useState("");
  const [typeInto, setTypeInto] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Newer browsers return a promise here, which must not become the cleanup of the effect.
    void end.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);
  const name = (id: string) => (id === "user" ? t("common.user") : id === "all" ? t("common.all") : agentName(id));
  const send = async () => {
    if (await app.run(() => api("POST", `/api/projects/${project!.id}/messages`, { to, body, typeInto: typeInto && to !== "all" }))) setBody("");
  };
  return (
    <div className="page messages">
      <div className="page-bar"><h1>{t("nav.messages")}</h1></div>
      <div className="message-list" role="log" tabIndex={0} aria-label={t("nav.messages")}>
        {messages.length === 0 && <p className="muted">{t("messages.empty")}</p>}
        {messages.map((message) => {
          const task = snapshot.tasks.find((candidate) => candidate.id === message.taskId);
          return (
            <article key={message.id} className={message.from === "user" ? "message mine" : "message"}>
              <header><b>{name(message.from)}</b> → {name(message.to)}{task && <span className="mono"> #{task.number}</span>}<time>{dateTime(message.createdAt)}</time></header>
              <p>{message.body}</p>
            </article>
          );
        })}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <Field label={t("messages.to")}>
          <select value={to} onChange={(event) => setTo(event.target.value)}>
            <option value="all">{t("common.all")}</option>
            {snapshot.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </select>
        </Field>
        <Field label={t("messages.text")} hint={t("messages.hint")}>
          <textarea required rows={2} value={body} onChange={(event) => setBody(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Enter" && event.ctrlKey) event.currentTarget.form!.requestSubmit();
          }} />
        </Field>
        <button className="primary">{t("messages.send")}</button>
        <label className="check"><input type="checkbox" disabled={to === "all"} checked={typeInto && to !== "all"} onChange={(event) => setTypeInto(event.target.checked)} /> {t("messages.type")}</label>
      </form>
    </div>
  );
}
