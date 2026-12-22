import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { type ITheme, Terminal as XTerm } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import type { Session } from "../shared/types.ts";
import { api, live } from "./api.ts";
import { useApp } from "./context.tsx";

const THEMES: Record<"dark" | "light", ITheme> = {
  dark: {
    background: "#0E1713", foreground: "#DCEBE1", cursor: "#7CF29A", cursorAccent: "#0E1713", selectionBackground: "#35604a",
    black: "#1d2a23", red: "#FF7566", green: "#7CF29A", yellow: "#F2C14E", blue: "#7DB7FF", magenta: "#D9A0FF", cyan: "#6FE0DA", white: "#DCEBE1",
    brightBlack: "#7d9688", brightRed: "#FF9A8F", brightGreen: "#A8F7BC", brightYellow: "#F8D57F", brightBlue: "#A6CDFF", brightMagenta: "#E7C2FF", brightCyan: "#9CEFEA", brightWhite: "#FFFFFF",
  },
  light: {
    background: "#FBFDF9", foreground: "#14211A", cursor: "#14713A", cursorAccent: "#FBFDF9", selectionBackground: "#b9dcc5",
    black: "#14211A", red: "#B3261E", green: "#14713A", yellow: "#7A5000", blue: "#1B5AA6", magenta: "#7B3AA0", cyan: "#0C6B6B", white: "#5b6b61",
    brightBlack: "#5b6b61", brightRed: "#C2332A", brightGreen: "#1B7F44", brightYellow: "#865A00", brightBlue: "#2A69B5", brightMagenta: "#8A48B0", brightCyan: "#107878", brightWhite: "#14211A",
  },
};

/** Live output of a running session, or the stored log of an ended one. */
export function Terminal({ session, searchOpen, onLeave }: { session: Session; searchOpen: boolean; onLeave?(): void }) {
  const { t, snapshot, agentName } = useApp();
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<XTerm | null>(null);
  const search = useRef<SearchAddon | null>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const [query, setQuery] = useState("");
  // Fixed at mount: a session that ends keeps the output already on screen.
  const [wasRunning] = useState(session.status === "running");
  const { theme } = snapshot.settings;

  useEffect(() => {
    const term = new XTerm({
      theme: THEMES[theme], fontFamily: "'Cascadia Mono', Consolas, monospace", fontSize: 13, scrollback: 10_000, allowProposedApi: true,
      disableStdin: !wasRunning, cursorBlink: false, minimumContrastRatio: 4.5,
      // Links in agent output are never opened.
      linkHandler: { activate: () => {} },
    });
    const fit = new FitAddon();
    const finder = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(finder);
    term.open(host.current!);
    terminal.current = term;
    search.current = finder;
    let disposed = false;

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      if (event.key === "F6") {
        event.preventDefault();
        leave.current?.();
        return false;
      }
      const key = event.key.toLowerCase();
      if (event.ctrlKey && !event.altKey && key === "c" && (term.hasSelection() || event.shiftKey)) {
        event.preventDefault();
        if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      // The browser's paste event does the rest.
      if (event.ctrlKey && !event.altKey && key === "v") return false;
      return true;
    });

    const resize = () => {
      if (host.current!.clientWidth < 40 || host.current!.clientHeight < 40) return;
      fit.fit();
      if (wasRunning) live.send({ type: "resize", sessionId: session.id, cols: term.cols, rows: term.rows });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current!);

    let unsubscribe = () => {};
    if (wasRunning) {
      // Replayed output may contain questions to the terminal; answering them again would type into the program.
      let replaying = false;
      term.onData((data) => replaying || live.send({ type: "input", sessionId: session.id, data }));
      unsubscribe = live.subscribe(session.id, {
        reset: (data) => {
          term.reset();
          replaying = true;
          term.write(data, () => (replaying = false));
          resize();
        },
        data: (data) => term.write(data),
      });
    } else {
      api<string>("GET", `/api/sessions/${session.id}/log`).then((text) => !disposed && term.write(text), () => {});
    }
    return () => {
      disposed = true;
      unsubscribe();
      observer.disconnect();
      term.dispose();
    };
  }, [session.id]);

  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = THEMES[theme];
  }, [theme]);
  useEffect(() => {
    if (session.status !== "running" && terminal.current) terminal.current.options.disableStdin = true;
  }, [session.status]);

  const find = (forward: boolean) => query && (forward ? search.current?.findNext(query) : search.current?.findPrevious(query));
  return (
    <div className="terminal">
      {searchOpen && (
        <form className="find" onSubmit={(event) => { event.preventDefault(); find(true); }}>
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("terminal.search")} placeholder={t("terminal.search")} />
          <button type="button" onClick={() => find(false)}>{t("terminal.previous")}</button>
          <button type="submit">{t("terminal.next")}</button>
        </form>
      )}
      <div className="terminal-host" ref={host} role="group" aria-label={t("terminal.label", { agent: agentName(session.agentId) })} />
    </div>
  );
}
