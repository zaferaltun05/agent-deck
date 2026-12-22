import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CommandPreview, Project, Snapshot } from "../shared/types.ts";
import { api, ApiError, live, signIn } from "./api.ts";
import { type App as AppValue, AppContext, type ApprovalRequest, Dialog, errorText, Field, useApp, type View } from "./context.tsx";
import { translator } from "./i18n.ts";
import { Changes } from "./views/Changes.tsx";
import { History } from "./views/History.tsx";
import { Messages } from "./views/Messages.tsx";
import { Settings } from "./views/Settings.tsx";
import { Tasks } from "./views/Tasks.tsx";
import { Tower } from "./views/Tower.tsx";

const VIEWS: View[] = ["tower", "tasks", "messages", "changes", "history", "settings"];
const PROJECT_KEY = "agentdeck.project";

type Connection = "starting" | "open" | "lost" | "refused" | "closed";

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connection, setConnection] = useState<Connection>("starting");
  const [view, setView] = useState<View>("tower");
  const [projectId, setProjectId] = useState(localStorage.getItem(PROJECT_KEY) ?? "");
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const [question, setQuestion] = useState<{ text: string; label: string; resolve(yes: boolean): void } | null>(null);
  const [projectForm, setProjectForm] = useState<Project | "new" | null>(null);
  const [guide, setGuide] = useState(false);
  const [shownSession, setShownSession] = useState<string | null>(null);

  const loading = useRef({ busy: false, again: false });
  const load = useCallback(async () => {
    // One request at a time; changes during a request cause exactly one more.
    if (loading.current.busy) return void (loading.current.again = true);
    loading.current.busy = true;
    try {
      do {
        loading.current.again = false;
        setSnapshot(await api<Snapshot>("GET", "/api/snapshot"));
      } while (loading.current.again);
    } catch (error) {
      if ((error as ApiError).code === "BAD_TOKEN") setConnection("refused");
    } finally {
      loading.current.busy = false;
    }
  }, []);

  useEffect(() => {
    live.onChanged = () => void load();
    live.onState = (state) => setConnection((current) => (current === "closed" ? current : state));
    void signIn().then((ok) => (ok ? live.connect() : setConnection("refused")));
  }, [load]);

  const language = snapshot?.settings.language ?? (navigator.language.startsWith("tr") ? "tr" : "en");
  const theme = snapshot?.settings.theme ?? "dark";
  const t = useMemo(() => translator(language), [language]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
  }, [language, theme]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 9000 : 2500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (snapshot && !snapshot.settings.guideSeen && snapshot.projects.length === 0) setGuide(true);
  }, [snapshot === null]);

  const project = snapshot?.projects.find((candidate) => candidate.id === projectId) ?? snapshot?.projects[0] ?? null;
  const choose = (id: string) => {
    localStorage.setItem(PROJECT_KEY, id);
    setProjectId(id);
  };

  if (connection === "refused" || connection === "closed" || !snapshot) {
    const text = connection === "refused" ? t("connection.login") : connection === "closed" ? t("connection.closed") : connection === "lost" ? t("connection.lost") : t("common.loading");
    return <main className="lonely"><img src="logo.svg" alt="" width="72" /><h1>AgentDeck</h1><p role="status">{text}</p></main>;
  }

  const askApproval = async (agentId: string, kind: "terminal" | "task") => {
    const preview = await api<CommandPreview>("GET", `/api/agents/${agentId}/preview?project=${project!.id}&kind=${kind}`);
    const approved = await new Promise<boolean>((resolve) => setApproval({ preview, kind, resolve }));
    setApproval(null);
    if (approved) await api("POST", `/api/agents/${agentId}/approve`, { projectId: project!.id, kind, hash: preview.hash });
    return approved;
  };
  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setToast(null);
    for (;;) {
      try {
        await action();
        return true;
      } catch (error) {
        const failure = error instanceof ApiError ? error : new ApiError("unknown", (error as Error).message);
        try {
          if (failure.code === "APPROVAL_NEEDED" && await askApproval(failure.detail, "terminal")) continue;
          if (failure.code === "TASK_WAITS" && failure.detail.kind === "approval" && await askApproval(failure.detail.agentId, "task")) continue;
        } catch (inner) {
          setToast({ text: errorText(t, inner as ApiError), error: true });
          return false;
        }
        if (failure.code !== "APPROVAL_NEEDED" && !(failure.code === "TASK_WAITS" && failure.detail.kind === "approval")) setToast({ text: errorText(t, failure), error: true });
        return false;
      }
    }
  };
  const app: AppValue = {
    t, snapshot, project, run, shownSession, go: setView,
    notify: (text) => setToast({ text, error: false }),
    confirm: (text, label) => new Promise<boolean>((resolve) => setQuestion({ text, label, resolve })).finally(() => setQuestion(null)),
    agentName: (id) => snapshot.agents.find((agent) => agent.id === id)?.name ?? id,
    showSession: (id) => {
      setShownSession(id);
      setView("tower");
    },
  };

  const tasks = snapshot.tasks.filter((task) => task.projectId === project?.id && task.status !== "cancelled");
  const done = tasks.filter((task) => task.status === "done").length;
  const queueOn = project !== null && snapshot.running.includes(project.id);
  const needed = [...new Set(tasks.flatMap((task) => (task.wait?.kind === "approval" ? [task.wait.agentId] : [])))];
  const current = project === null && view !== "settings" ? null : view;
  const closeGuide = () => {
    setGuide(false);
    if (!snapshot.settings.guideSeen) void run(() => api("PUT", "/api/settings", { guideSeen: true }));
  };

  return (
    <AppContext value={app}>
      <header className="top">
        <img src="logo.svg" alt="" width="30" height="30" />
        <b className="brand">AgentDeck</b>
        <select value={project?.id ?? ""} onChange={(event) => choose(event.target.value)} aria-label={t("project.label")} disabled={!project}>
          {!project && <option value="">{t("project.none")}</option>}
          {snapshot.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button onClick={() => setProjectForm("new")}>{t("project.add")}</button>
        {project && (
          <div className="flight">
            <span className="progress-text">{t("project.progress", { done, all: tasks.length })}</span>
            <progress max={Math.max(tasks.length, 1)} value={done} aria-label={t("project.progress", { done, all: tasks.length })} />
            {needed.map((agentId) => <button key={agentId} className="attention" onClick={() => run(async () => { await askApproval(agentId, "task"); })}>{t("wait.approval", { agent: app.agentName(agentId) })}</button>)}
            <button className={queueOn ? "" : "primary"} title={t("queue.hint")} onClick={() => run(() => api("PUT", `/api/projects/${project.id}/queue`, { on: !queueOn }))}>
              <span className={`lamp ${queueOn ? "on" : ""}`} aria-hidden="true" />{t(queueOn ? "queue.stop" : "queue.start")}
            </button>
          </div>
        )}
      </header>
      <nav aria-label={t("nav.label")}>
        {VIEWS.map((item) => (
          <button key={item} aria-current={view === item ? "page" : undefined} onClick={() => setView(item)}>{t(`nav.${item}`)}</button>
        ))}
      </nav>
      <main key={project?.id ?? "none"}>
        {connection === "lost" && <p className="notice" role="alert">{t("connection.lost")}</p>}
        {current === null && <Welcome onStart={() => setProjectForm("new")} />}
        {current === "tower" && <Tower />}
        {current === "tasks" && <Tasks />}
        {current === "messages" && <Messages />}
        {current === "changes" && <Changes />}
        {current === "history" && <History />}
        {current === "settings" && <Settings onGuide={() => setGuide(true)} onEditProject={() => setProjectForm(project)} onClosed={() => setConnection("closed")} />}
      </main>
      {guide && <Dialog title={t("guide.title")} onClose={closeGuide}><Welcome onStart={() => { closeGuide(); setProjectForm("new"); }} bare /></Dialog>}
      {projectForm && <ProjectForm project={projectForm === "new" ? null : projectForm} onSaved={choose} onClose={() => setProjectForm(null)} />}
      {approval && <ApprovalDialog request={approval} />}
      {question && (
        <Dialog title={question.label} onClose={() => question.resolve(false)}>
          <p>{question.text}</p>
          <div className="actions">
            <button autoFocus onClick={() => question.resolve(false)}>{t("common.cancel")}</button>
            <button className="danger" onClick={() => question.resolve(true)}>{question.label}</button>
          </div>
        </Dialog>
      )}
      <Toast value={toast} onClose={() => setToast(null)} />
    </AppContext>
  );
}

/** Shown with the popover API, because an open modal dialog covers everything else. */
function Toast({ value, onClose }: { value: { text: string; error: boolean } | null; onClose(): void }) {
  const { t } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current!;
    if (element.matches(":popover-open")) element.hidePopover();
    if (value) element.showPopover();
  }, [value]);
  return (
    <div ref={ref} popover="manual" className={value?.error ? "toast error" : "toast"} role={value?.error ? "alert" : "status"}>
      {value && <><span>{value.text}</span><button className="quiet" onClick={onClose} aria-label={t("common.close")}>✕</button></>}
    </div>
  );
}

function Welcome({ onStart, bare = false }: { onStart(): void; bare?: boolean }) {
  const { t } = useApp();
  return (
    <section className={bare ? "welcome" : "welcome card"}>
      {!bare && <h1>{t("guide.title")}</h1>}
      <p>{t("guide.intro")}</p>
      <ol><li>{t("guide.1")}</li><li>{t("guide.2")}</li><li>{t("guide.3")}</li></ol>
      <p className="muted">{t("guide.note")}</p>
      <button className="primary" onClick={onStart}>{t("guide.start")}</button>
    </section>
  );
}

function ApprovalDialog({ request }: { request: ApprovalRequest }) {
  const { t, snapshot } = useApp();
  const { preview, kind } = request;
  const agent = snapshot.agents.find((candidate) => candidate.id === preview.agentId);
  return (
    <Dialog title={t("approval.title")} onClose={() => request.resolve(false)} wide>
      <p>{t("approval.text")}</p>
      <dl className="facts stacked">
        <div><dt>{t("approval.command")}</dt><dd><code className="command">{preview.display}</code></dd></div>
        <div><dt>{t("project.folder")}</dt><dd className="mono">{preview.folder}</dd></div>
        {kind === "task" && agent && <div><dt>{t("approval.prompt")}</dt><dd>{t(`agent.mode.${agent.promptMode}`)}</dd></div>}
        <div><dt>{t("approval.env")}</dt><dd className="mono">{agent?.envNames.join(", ") || t("common.none")}</dd></div>
      </dl>
      <p className="muted">{t("approval.bound")}</p>
      <div className="actions">
        <button autoFocus onClick={() => request.resolve(false)}>{t("common.cancel")}</button>
        <button className="primary" onClick={() => request.resolve(true)}>{t("approval.allow")}</button>
      </div>
    </Dialog>
  );
}

interface Browse {
  path: string;
  parent: string | null;
  folders: string[];
}

function ProjectForm({ project, onSaved, onClose }: { project: Project | null; onSaved(id: string): void; onClose(): void }) {
  const app = useApp();
  const { t } = app;
  const [name, setName] = useState(project?.name ?? "");
  const [folder, setFolder] = useState(project?.folder ?? "");
  const [browser, setBrowser] = useState<Browse | null>(null);
  const last = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  const browse = (path: string) => app.run(async () => setBrowser(await api<Browse>("GET", `/api/browse?path=${encodeURIComponent(path)}`)));
  const save = async () => {
    const body = { name, folder };
    if (await app.run(async () => onSaved((await api<Project>(project ? "PUT" : "POST", project ? `/api/projects/${project.id}` : "/api/projects", body)).id))) onClose();
  };
  return (
    <Dialog title={t(project ? "project.edit" : "project.add")} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Field label={t("project.folder")}><input autoFocus required className="mono" spellCheck={false} value={folder} onChange={(event) => setFolder(event.target.value)} /></Field>
        <button type="button" aria-expanded={browser !== null} onClick={() => (browser ? setBrowser(null) : void browse(folder))}>{t("project.choose")}</button>
        {browser && (
          <div className="browser">
            <div className="browser-bar">
              {browser.parent !== null && <button type="button" onClick={() => void browse(browser.parent!)}>↑ {t("project.up")}</button>}
              <span className="mono">{browser.path || t("project.drives")}</span>
              {browser.path && <button type="button" className="primary" onClick={() => {
                setFolder(browser.path);
                if (!name) setName(last(browser.path));
                setBrowser(null);
              }}>{t("project.use")}</button>}
            </div>
            <ul>
              {browser.folders.length === 0 && <li className="muted">{t("project.noFolders")}</li>}
              {browser.folders.map((path) => <li key={path}><button type="button" className="quiet" onClick={() => void browse(path)}>{last(path)}</button></li>)}
            </ul>
          </div>
        )}
        <Field label={t("project.name")}><input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <div className="actions">
          <button type="button" onClick={onClose}>{t("common.cancel")}</button>
          <button className="primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
