import type { Agent, Project, Session, Task, TaskEvent } from "../shared/types.ts";

export interface ReportInput {
  project: Project;
  tasks: Task[];
  sessions: Session[];
  events: TaskEvent[];
  agents: Agent[];
  createdAt: string;
  language: "en" | "tr";
}

const LABELS = {
  en: {
    title: "Work report", created: "Created", folder: "Folder", progress: "Progress", of: "of", done: "tasks done",
    tasks: "Tasks", none: "None.", task: "Task", status: "Status", agent: "Agent", reviewer: "Reviewer", user: "user",
    attempts: "Runs", sessions: "Sessions", kind: "Kind", start: "Start", duration: "Duration", exit: "Exit code",
    files: "Changed files", unknown: "not known", auto: "automatic", notes: "Task history", running: "running",
    states: { todo: "to do", running: "running", review: "in review", changes: "changes requested", done: "done", failed: "failed", cancelled: "cancelled" },
    kinds: { terminal: "terminal", work: "work", review: "review" },
  },
  tr: {
    title: "Çalışma raporu", created: "Oluşturulma", folder: "Klasör", progress: "İlerleme", of: "/", done: "görev tamamlandı",
    tasks: "Görevler", none: "Yok.", task: "Görev", status: "Durum", agent: "Ajan", reviewer: "Denetleyici", user: "kullanıcı",
    attempts: "Çalıştırma", sessions: "Oturumlar", kind: "Tür", start: "Başlangıç", duration: "Süre", exit: "Çıkış kodu",
    files: "Değişen dosyalar", unknown: "bilinmiyor", auto: "otomatik", notes: "Görev geçmişi", running: "çalışıyor",
    states: { todo: "bekliyor", running: "çalışıyor", review: "denetimde", changes: "düzeltme istendi", done: "tamamlandı", failed: "başarısız", cancelled: "iptal" },
    kinds: { terminal: "terminal", work: "çalışma", review: "denetim" },
  },
} as const;

/** Escapes text so that it stays inside one Markdown table cell or list item. */
function cell(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/([\\`*_[\]<>|])/g, "\\$1").trim();
}

function duration(session: Session): string | null {
  if (session.endedAt === null) return null;
  const seconds = Math.max(0, Math.round((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Markdown report. Every value comes from the stored records; unknown values are named as such. */
export function buildReport(input: ReportInput): string {
  const t = LABELS[input.language];
  const agentName = (id: string) => cell(input.agents.find((agent) => agent.id === id)?.name ?? id);
  const taskNumber = (id: string | null) => {
    const task = input.tasks.find((candidate) => candidate.id === id);
    return task ? `#${task.number}` : "-";
  };
  const done = input.tasks.filter((task) => task.status === "done").length;
  const counted = input.tasks.filter((task) => task.status !== "cancelled").length;
  const lines: string[] = [
    `# ${t.title}: ${cell(input.project.name)}`, "",
    `- ${t.created}: ${input.createdAt}`,
    `- ${t.folder}: ${cell(input.project.folder)}`,
    `- ${t.progress}: ${done} ${t.of} ${counted} ${t.done}`, "",
    `## ${t.tasks}`, "",
  ];
  if (input.tasks.length === 0) lines.push(t.none);
  else {
    lines.push(`| # | ${t.task} | ${t.status} | ${t.agent} | ${t.reviewer} | ${t.attempts} |`, "|---|---|---|---|---|---|");
    for (const task of input.tasks) {
      lines.push(`| ${task.number} | ${cell(task.title)} | ${t.states[task.status]} | ${task.agentId ? agentName(task.agentId) : t.auto} | ${task.reviewerId ? agentName(task.reviewerId) : t.user} | ${task.attempts} |`);
    }
  }
  lines.push("", `## ${t.sessions}`, "");
  if (input.sessions.length === 0) lines.push(t.none);
  else {
    lines.push(`| ${t.start} | ${t.agent} | ${t.kind} | ${t.task} | ${t.duration} | ${t.exit} | ${t.files} |`, "|---|---|---|---|---|---|---|");
    for (const session of input.sessions) {
      const files = session.changedFiles === null ? t.unknown : session.changedFiles.length === 0 ? "0" : session.changedFiles.map(cell).join("<br>");
      lines.push(`| ${session.startedAt} | ${agentName(session.agentId)} | ${t.kinds[session.kind]} | ${taskNumber(session.taskId)} | ${duration(session) ?? (session.status === "running" ? t.running : t.unknown)} | ${session.exitCode ?? t.unknown} | ${files} |`);
    }
  }
  const notes = input.events.filter((event) => event.note !== "");
  if (notes.length > 0) {
    lines.push("", `## ${t.notes}`, "");
    for (const event of notes) lines.push(`- ${event.createdAt} ${taskNumber(event.taskId)} ${event.kind} (${cell(event.actor)}): ${cell(event.note)}`);
  }
  return lines.join("\n") + "\n";
}
