import { useEffect, useState } from "react";
import type { Agent, PromptMode, Settings as Values } from "../../shared/types.ts";
import { api, live } from "../api.ts";
import { dateTime, Dialog, Field, lines, useApp } from "../context.tsx";

const MODES: PromptMode[] = ["stdin", "argument", "file", "type"];
const EMPTY: Agent = { id: "", name: "", command: "", interactiveArgs: [], taskArgs: [], promptMode: "stdin", envNames: [], enabled: true };

interface Approval {
  hash: string;
  command: string;
  folder: string;
  approvedAt: string;
}

export function Settings({ onGuide, onEditProject, onClosed }: { onGuide(): void; onEditProject(): void; onClosed(): void }) {
  const app = useApp();
  const { t, snapshot, project } = app;
  const [editing, setEditing] = useState<Agent | "new" | null>(null);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  useEffect(() => void app.run(async () => setApprovals(await api<Approval[]>("GET", "/api/approvals"))), [snapshot]);
  const save = (values: Partial<Values>) => app.run(() => api("PUT", "/api/settings", values));
  const number = (name: "maxSessions" | "retryDelaySeconds" | "logLimitMb", label: string, min: number, max: number) => (
    <Field label={label}>
      <input type="number" min={min} max={max} key={snapshot.settings[name]} defaultValue={snapshot.settings[name]} onBlur={async (event) => {
        const input = event.currentTarget;
        if (input.valueAsNumber === snapshot.settings[name]) return;
        if (await save({ [name]: input.valueAsNumber })) app.notify(t("settings.saved"));
        else input.value = String(snapshot.settings[name]);
      }} />
    </Field>
  );
  return (
    <div className="page settings">
      <div className="page-bar"><h1>{t("nav.settings")}</h1></div>
      <section className="card">
        <h2>{t("settings.general")}</h2>
        <div className="grid2">
          <Field label={t("settings.language")}>
            <select value={snapshot.settings.language} onChange={(event) => save({ language: event.target.value as Values["language"] })}>
              <option value="en">English</option><option value="tr">Türkçe</option>
            </select>
          </Field>
          <Field label={t("settings.theme")}>
            <select value={snapshot.settings.theme} onChange={(event) => save({ theme: event.target.value as Values["theme"] })}>
              <option value="dark">{t("settings.dark")}</option><option value="light">{t("settings.light")}</option>
            </select>
          </Field>
          {number("maxSessions", t("settings.maxSessions"), 1, 16)}
          {number("retryDelaySeconds", t("settings.retryDelay"), 0, 3600)}
          {number("logLimitMb", t("settings.logLimit"), 1, 200)}
        </div>
      </section>

      {project && (
        <section className="card">
          <h2>{t("project.label")}: {project.name}</h2>
          <p className="mono">{project.folder}</p>
          <div className="actions start">
            <button onClick={onEditProject}>{t("project.edit")}</button>
            <button className="danger" onClick={async () => {
              if (await app.confirm(t("project.removeText", { name: project.name }), t("project.remove"))) await app.run(() => api("DELETE", `/api/projects/${project.id}`));
            }}>{t("project.remove")}</button>
          </div>
        </section>
      )}

      <section className="card">
        <h2>{t("settings.agents")}</h2>
        <ul className="agents">
          {snapshot.agents.map((agent) => (
            <li key={agent.id}>
              <span><b>{agent.name}</b> <code>{agent.id}</code>{!agent.enabled && <small> · {t("agent.off")}</small>}
                <small className={agent.resolved ? "mono" : "warn"}>{agent.resolved ?? `${agent.command}: ${t("tower.notInstalled")}`}</small></span>
              <button onClick={() => setEditing(agent)} aria-label={`${t("common.edit")}: ${agent.name}`}>{t("common.edit")}</button>
              <button className="danger" aria-label={`${t("common.delete")}: ${agent.name}`} onClick={async () => {
                if (await app.confirm(t("agent.deleteText", { name: agent.name }), t("common.delete"))) await app.run(() => api("DELETE", `/api/agents/${agent.id}`));
              }}>{t("common.delete")}</button>
            </li>
          ))}
        </ul>
        <button className="primary" onClick={() => setEditing("new")}>{t("settings.addAgent")}</button>
      </section>

      <section className="card">
        <h2>{t("settings.approvals")}</h2>
        {approvals.length === 0 && <p className="muted">{t("settings.noApprovals")}</p>}
        <ul className="agents">
          {approvals.map((approval) => (
            <li key={approval.hash}>
              <span><code>{approval.command}</code><small className="mono">{approval.folder} · {dateTime(approval.approvedAt)}</small></span>
              <button onClick={() => app.run(() => api("DELETE", `/api/approvals/${approval.hash}`))}>{t("settings.revoke")}</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>{t("settings.app")}</h2>
        <p>{t("settings.version", { version: snapshot.version })}</p>
        <div className="actions start">
          <button onClick={onGuide}>{t("guide.open")}</button>
          <button className="danger" onClick={async () => {
            if (await app.confirm(t("settings.quitText"), t("settings.quit")) && await app.run(() => api("POST", "/api/quit"))) {
              live.end();
              onClosed();
            }
          }}>{t("settings.quit")}</button>
        </div>
      </section>
      {editing && <AgentForm agent={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AgentForm({ agent, onClose }: { agent: Agent | null; onClose(): void }) {
  const app = useApp();
  const { t } = app;
  const start = agent ?? EMPTY;
  const [value, setValue] = useState(start);
  const [text, setText] = useState({ interactiveArgs: start.interactiveArgs.join("\n"), taskArgs: start.taskArgs.join("\n"), envNames: start.envNames.join("\n") });
  const area = (name: keyof typeof text, rows: number) => (
    <textarea className="mono" rows={rows} spellCheck={false} value={text[name]} onChange={(event) => setText({ ...text, [name]: event.target.value })} />
  );
  const save = async () => {
    const { id, name, command, promptMode, enabled } = value;
    const body = { name, command, promptMode, enabled, interactiveArgs: lines(text.interactiveArgs), taskArgs: lines(text.taskArgs), envNames: lines(text.envNames) };
    if (await app.run(() => api("PUT", `/api/agents/${encodeURIComponent(id)}`, body))) onClose();
  };
  return (
    <Dialog title={t(agent ? "settings.editAgent" : "settings.addAgent")} onClose={onClose} wide>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="grid2">
          <Field label={t("agent.name")}><input autoFocus required maxLength={60} value={value.name} onChange={(event) => setValue({ ...value, name: event.target.value })} /></Field>
          <Field label={t("agent.id")} hint={t("agent.idHint")}><input className="mono" required disabled={agent !== null} pattern="[a-z0-9][a-z0-9\-]{0,31}" value={value.id} onChange={(event) => setValue({ ...value, id: event.target.value })} /></Field>
          <Field label={t("agent.command")} hint={t("agent.commandHint")}><input className="mono" required spellCheck={false} value={value.command} onChange={(event) => setValue({ ...value, command: event.target.value })} /></Field>
          <Field label={t("agent.promptMode")} hint={t(`agent.modeHint.${value.promptMode}`)}>
            <select value={value.promptMode} onChange={(event) => setValue({ ...value, promptMode: event.target.value as PromptMode })}>
              {MODES.map((mode) => <option key={mode} value={mode}>{t(`agent.mode.${mode}`)}</option>)}
            </select>
          </Field>
          <Field label={t("agent.taskArgs")} hint={t("agent.argsHint")}>{area("taskArgs", 4)}</Field>
          <Field label={t("agent.interactiveArgs")} hint={t("agent.argsHint")}>{area("interactiveArgs", 4)}</Field>
          <Field label={t("agent.env")} hint={t("agent.envHint")}>{area("envNames", 2)}</Field>
          <label className="check"><input type="checkbox" checked={value.enabled} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} /> {t("agent.enabled")}</label>
        </div>
        <div className="actions">
          <button type="button" onClick={onClose}>{t("common.cancel")}</button>
          <button className="primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
