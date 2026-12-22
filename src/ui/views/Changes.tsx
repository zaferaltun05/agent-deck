import { useEffect, useState } from "react";
import type { GitStatus } from "../../shared/types.ts";
import { api } from "../api.ts";
import { dateTime, useApp } from "../context.tsx";

export function Changes() {
  const { t, project, snapshot, run } = useApp();
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState("");
  const base = `/api/projects/${project!.id}`;
  const load = () => run(async () => setStatus(await api<GitStatus>("GET", `${base}/git`)));
  const running = snapshot.sessions.filter((session) => session.projectId === project!.id && session.status === "running").length;
  useEffect(() => void load(), [project!.id, running]);
  useEffect(() => {
    if (selected === null) return;
    let current = true;
    void run(async () => {
      const text = await api<string>("GET", `${base}/diff?path=${encodeURIComponent(selected)}`);
      if (current) setDiff(text);
    });
    return () => void (current = false);
  }, [selected, status]);

  const problem = status && !status.available
    ? status.reason === "noGit" ? t("changes.noGit") : status.reason === "notRepository" ? t("changes.notRepository") : t("changes.error", { detail: status.detail ?? "" })
    : null;
  const files = status?.files ?? [];
  const shown = files.some((file) => file.path === selected);
  return (
    <div className="page">
      <div className="page-bar">
        <h1>{t("nav.changes")}</h1>
        {status?.available && <span className="mono">{t("changes.branch")}: {status.branch || t("changes.detached")}</span>}
        <span className="muted">{t("changes.readOnly")}</span>
        <button onClick={() => void load()}>{t("common.refresh")}</button>
      </div>
      {status === null && <p className="muted">{t("common.loading")}</p>}
      {problem && <p className="notice">{problem}</p>}
      {status?.available && (
        <div className="split">
          <div className="list-pane">
            <h2>{t("changes.files")} <span className="count">{files.length}</span></h2>
            {files.length === 0 && <p className="muted">{t("changes.clean")}</p>}
            <ul className="rows">
              {files.map((file) => (
                <li key={file.path}>
                  <button aria-pressed={selected === file.path} onClick={() => setSelected(file.path)} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
                    <span className={`file file-${file.state}`}>{t(`file.${file.state}`)}</span><span className="mono">{file.path}</span>
                  </button>
                </li>
              ))}
            </ul>
            <h2>{t("changes.commits")}</h2>
            <ul className="commits">
              {status.commits!.map((commit) => <li key={commit.hash}><code>{commit.hash}</code> {commit.subject}<small>{commit.author} · {dateTime(commit.date)}</small></li>)}
            </ul>
          </div>
          <div className="diff" tabIndex={0} aria-label={selected ?? t("changes.select")}>
            {!shown ? <p className="muted">{t("changes.select")}</p> : diff === "" ? <p className="muted">{t("changes.noDiff")}</p>
              : <pre>{diff.split("\n").slice(0, 5000).map((line, index) => (
                  <span key={index} className={/^(\+\+\+|---|diff |index |new file|deleted file|similarity|rename )/.test(line) ? "meta" : line.startsWith("+") ? "plus" : line.startsWith("-") ? "minus" : line.startsWith("@@") ? "hunk" : ""}>{line}{"\n"}</span>
                ))}</pre>}
          </div>
        </div>
      )}
    </div>
  );
}
