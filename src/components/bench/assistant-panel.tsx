import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import {
  diagnosticsSnapshot,
  useDiagnostics,
  type DiagnosticsSnapshot,
} from "@/lib/msv/diagnostics";
import {
  addCorrection,
  carKeyFor,
  classifyOperatingState,
  clearAll,
  clearCar,
  emptyKnowledge,
  mergeDeveloperUpdates,
  relevantEntries,
  removeEntry,
  serialize,
  updateBaseline,
  type KnowledgeStore,
  type OperatingState,
} from "@/lib/msv/assistant/knowledge";
import { loadKnowledge, saveKnowledge } from "@/lib/msv/assistant/persist";
import { checkPlausibility, type PlausibilityFlag } from "@/lib/msv/assistant/plausibility";
import { checkUserRequest, sanitizeModelReply } from "@/lib/msv/assistant/limits";
import { buildMessages } from "@/lib/msv/assistant/prompt";
import { buildReport, issueUrl } from "@/lib/msv/assistant/report";
import {
  appPlatform,
  appVersion,
  chatCompletion,
  clearKey,
  fetchDeveloperUpdates,
  isDesktopAssistant,
  keyStatus,
  loadModelName,
  openReportUrl,
  saveModelName,
  setKey,
  DEFAULT_MODEL,
} from "@/lib/msv/assistant/xai";

type ChatTurn = { role: "user" | "assistant"; content: string };

const QUICK = ["Why did the connection fail?", "Check my live data"];

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function AssistantPanel() {
  const diag = useDiagnostics();
  const [knowledge, setKnowledge] = useState<KnowledgeStore>(() => emptyKnowledge());
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [learnBaseline, setLearnBaseline] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [section, setSection] = useState<"chat" | "knowledge" | "settings" | "report">("chat");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [encryptionAvailable, setEncryptionAvailable] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [reportNote, setReportNote] = useState("");
  const [importPreview, setImportPreview] = useState<{
    json: unknown;
    added: number;
    skipped: number;
    error?: string;
  } | null>(null);
  const [correctionText, setCorrectionText] = useState("");
  const [correctionChannel, setCorrectionChannel] = useState("");
  const [correctionExpected, setCorrectionExpected] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const learnedAt = useRef(0);

  const snapshot = useMemo(() => diag.snapshot(), [diag.lines, diag.channels, diag.connection, diag.dmeIdent, diag.job, diag.lastErrors]);
  const carKey = carKeyFor(snapshot.dmeIdent);
  const channelMap = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const ch of snapshot.channels) map[ch.id] = ch.value;
    return map;
  }, [snapshot.channels]);
  const operatingState: OperatingState = classifyOperatingState(channelMap);
  const flags: PlausibilityFlag[] = useMemo(
    () =>
      checkPlausibility({
        channels: snapshot.channels,
        knowledge,
        carKey,
        state: operatingState,
      }),
    [snapshot.channels, knowledge, carKey, operatingState],
  );
  const knowledgeEntries = useMemo(
    () =>
      relevantEntries(knowledge, carKey, {
        logText: snapshot.lines
          .slice(-40)
          .map((l) => l.text)
          .join("\n"),
        errorText: snapshot.lastErrors.join("\n"),
        channelIds: snapshot.channels.map((c) => c.id),
      }),
    [knowledge, carKey, snapshot.lines, snapshot.lastErrors, snapshot.channels],
  );

  const report = useMemo(
    () =>
      buildReport({
        appVersion: appVersion(),
        platform: appPlatform(),
        dmeIdent: snapshot.dmeIdent,
        connection: snapshot.connection,
        logExcerpt: snapshot.lines
          .slice(-80)
          .map((l) => `[${l.source}] ${l.text}`)
          .join("\n"),
        error: snapshot.lastErrors.slice(-1)[0] ?? null,
        flags,
        userNote: reportNote,
        knowledgeEntries,
      }),
    [snapshot, flags, reportNote, knowledgeEntries],
  );

  useEffect(() => {
    void loadKnowledge().then(setKnowledge);
    setModel(loadModelName());
    void keyStatus().then((status) => {
      setHasKey(status.hasKey);
      setEncryptionAvailable(status.encryptionAvailable);
      setDesktop(status.desktop);
    });
  }, []);

  useEffect(() => {
    if (!learnBaseline) return;
    const now = Date.now();
    if (now - learnedAt.current < 2000) return;
    const live = snapshot.channels.filter((c) => c.value != null);
    if (live.length === 0) return;
    learnedAt.current = now;
    let next = knowledge;
    for (const ch of live) {
      next = updateBaseline(next, carKey, ch.id, operatingState, ch.value as number, ch.unit, carKey);
    }
    if (next !== knowledge) {
      setKnowledge(next);
      void saveKnowledge(next);
    }
  }, [learnBaseline, snapshot.channels, carKey, operatingState, knowledge]);

  async function persist(next: KnowledgeStore) {
    setKnowledge(next);
    await saveKnowledge(next);
  }

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setError(null);
    setInput("");
    const history = messages;
    setMessages((m) => [...m, { role: "user", content: trimmed }]);

    const limit = checkUserRequest(trimmed);
    if (limit.refused && limit.message) {
      setMessages((m) => [...m, { role: "assistant", content: limit.message! }]);
      return;
    }

    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const snap = diagnosticsSnapshot();
      const entries = relevantEntries(knowledge, carKeyFor(snap.dmeIdent), {
        logText: snap.lines.map((l) => l.text).join("\n"),
        errorText: snap.lastErrors.join("\n"),
        channelIds: snap.channels.map((c) => c.id),
      });
      const liveFlags = checkPlausibility({
        channels: snap.channels,
        knowledge,
        carKey: carKeyFor(snap.dmeIdent),
      });
      const payload = buildMessages(snap, entries, liveFlags, history, trimmed);
      const result = await chatCompletion({ model, messages: payload, signal: controller.signal });
      if ("error" in result) {
        setError(result.error);
        setMessages((m) => [...m, { role: "assistant", content: `I could not reach xAI: ${result.error}` }]);
      } else {
        setMessages((m) => [...m, { role: "assistant", content: sanitizeModelReply(result.content) }]);
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  async function saveApiKey() {
    const result = await setKey(apiKeyDraft);
    if (!result.ok) {
      setError(result.error ?? "Could not save key.");
      return;
    }
    setApiKeyDraft("");
    setHasKey(true);
    setError(null);
  }

  async function onClearKey() {
    await clearKey();
    setHasKey(false);
  }

  async function previewRemoteUpdates() {
    const result = await fetchDeveloperUpdates();
    if (!result.ok) {
      setError(result.error ?? "Fetch failed.");
      return;
    }
    const merged = mergeDeveloperUpdates(knowledge, result.json);
    setImportPreview({ json: result.json, added: merged.added, skipped: merged.skipped, error: merged.error });
  }

  async function previewLocalFile(file: File) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const merged = mergeDeveloperUpdates(knowledge, json);
      setImportPreview({ json, added: merged.added, skipped: merged.skipped, error: merged.error });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid JSON file.");
    }
  }

  async function applyImport() {
    if (!importPreview || importPreview.error) return;
    const merged = mergeDeveloperUpdates(knowledge, importPreview.json);
    if (merged.error) {
      setError(merged.error);
      return;
    }
    await persist(merged.store);
    setImportPreview(null);
  }

  async function addUserCorrection() {
    if (!correctionText.trim()) return;
    const id = `user-${Date.now()}`;
    const expected = correctionExpected.trim() ? Number(correctionExpected) : undefined;
    const next = addCorrection(knowledge, carKey, {
      id,
      text: correctionText.trim(),
      channelId: correctionChannel.trim() || undefined,
      expected: expected != null && Number.isFinite(expected) ? expected : undefined,
      source: "user",
    });
    await persist(next);
    setCorrectionText("");
    setCorrectionExpected("");
  }

  function exportKnowledge() {
    const blob = new Blob([serialize(knowledge)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "msv-assistant-knowledge.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  const car = knowledge.cars[carKey];
  const shared = knowledge.cars._shared;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-lamp/40 bg-lamp-dim px-4 py-3 text-sm">
        Read-only advisor. It never writes to the DME; flashing/coding stay manual.
      </div>

      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-lamp" aria-hidden="true" />
          <h2 className="font-medium">Assistant</h2>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(["chat", "knowledge", "settings", "report"] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={cx(
                "h-10 rounded-md px-3 text-sm capitalize",
                section === id ? "bg-lamp text-bg" : "border border-line bg-bg",
              )}
              onClick={() => setSection(id)}
            >
              {id === "report" ? "Send to developer" : id}
            </button>
          ))}
        </div>
      </div>

      {section === "chat" ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="flex flex-col gap-3 lg:col-span-3">
            <div className="min-h-72 rounded-lg border border-line bg-surface p-4">
              <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
                {messages.length === 0 ? (
                  <p className="text-sm text-muted">Ask about connection failures or live data. Context from Cable / Logger is attached automatically.</p>
                ) : (
                  messages.map((msg, index) => (
                    <div
                      key={`${msg.role}-${index}`}
                      className={cx(
                        "rounded-md px-3 py-2 text-sm whitespace-pre-wrap",
                        msg.role === "user" ? "bg-bg border border-line" : "bg-lamp-dim border border-lamp/30",
                      )}
                    >
                      <p className="mb-1 text-xs uppercase tracking-wide text-muted">{msg.role === "user" ? "You" : "Assistant"}</p>
                      {msg.content}
                    </div>
                  ))
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {QUICK.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy}
                    className="h-9 rounded-md border border-line px-2 text-xs disabled:opacity-50"
                    onClick={() => void ask(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form
                className="mt-3 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void ask(input);
                }}
              >
                <label className="sr-only" htmlFor="assistant-input">
                  Message
                </label>
                <input
                  id="assistant-input"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Ask about the current state…"
                  className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                  disabled={busy}
                />
                <button type="submit" disabled={busy || !input.trim()} className="h-11 rounded-md bg-lamp px-4 text-sm font-medium text-bg disabled:opacity-50">
                  {busy ? "…" : "Ask"}
                </button>
              </form>
              {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={learnBaseline} onChange={(event) => setLearnBaseline(event.target.checked)} />
              Learn baseline now ({operatingState.replace(/_/g, " ")})
            </label>
          </div>

          <div className="flex flex-col gap-3 lg:col-span-2">
            <button
              type="button"
              className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left text-sm"
              onClick={() => setContextOpen((v) => !v)}
            >
              {contextOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              Live context preview
            </button>
            {contextOpen ? <ContextPreview snapshot={snapshot} flags={flags} /> : null}

            <div className="rounded-lg border border-line bg-surface p-4">
              <h3 className="text-sm font-medium">Plausibility flags</h3>
              {flags.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No flags from the current samples.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2 text-sm">
                  {flags.map((f, i) => (
                    <li key={`${f.channelId}-${f.kind}-${i}`} className="rounded-md border border-line bg-bg px-2 py-1.5">
                      <span className="text-xs uppercase text-muted">
                        {f.severity} · {f.kind}
                      </span>
                      <p>{f.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {section === "knowledge" ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="font-medium">Knowledge · {carKey}</h3>
          <p className="mt-1 text-sm text-muted">Baselines, known errors, and corrections for this car (plus shared developer fixes).</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <h4 className="text-sm font-medium">Baselines</h4>
              <ul className="mt-2 max-h-48 overflow-y-auto text-sm">
                {car && Object.keys(car.baselines).length ? (
                  Object.entries(car.baselines).flatMap(([channelId, byState]) =>
                    Object.entries(byState).map(([state, stat]) => (
                      <li key={`${channelId}-${state}`} className="flex items-start justify-between gap-2 border-b border-line py-1">
                        <span>
                          {channelId} / {state}: n={stat.n} mean={stat.mean.toFixed(2)} {stat.unit}
                        </span>
                        <button
                          type="button"
                          className="text-danger"
                          aria-label={`Remove baseline ${channelId}`}
                          onClick={() => void persist(removeEntry(knowledge, carKey, "baselines", "", channelId, state))}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </li>
                    )),
                  )
                ) : (
                  <li className="text-muted">No baselines yet. Enable “Learn baseline now” while logging.</li>
                )}
              </ul>
            </div>
            <div>
              <h4 className="text-sm font-medium">Known errors</h4>
              <ul className="mt-2 max-h-48 overflow-y-auto text-sm">
                {[...(shared?.knownErrors ?? []), ...(car?.knownErrors ?? [])].map((e) => (
                  <li key={e.id} className="border-b border-line py-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono text-xs">{e.pattern}</span>
                      <button
                        type="button"
                        className="text-danger"
                        onClick={() =>
                          void persist(removeEntry(knowledge, e.source === "developer" ? "_shared" : carKey, "knownErrors", e.id))
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                    <p className="text-muted">{e.explanation}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-4">
            <h4 className="text-sm font-medium">Corrections</h4>
            <ul className="mt-2 max-h-40 overflow-y-auto text-sm">
              {[...(shared?.corrections ?? []), ...(car?.corrections ?? [])].map((c) => (
                <li key={c.id} className="flex justify-between gap-2 border-b border-line py-1">
                  <span>
                    {c.channelId ? `${c.channelId}: ` : ""}
                    {c.text}
                    {c.expected != null ? ` (expected ${c.expected}${c.unit ? ` ${c.unit}` : ""})` : ""}
                  </span>
                  <button
                    type="button"
                    className="text-danger"
                    onClick={() => void persist(removeEntry(knowledge, c.source === "developer" ? "_shared" : carKey, "corrections", c.id))}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <input
                className="h-10 rounded-md border border-line bg-bg px-2 text-sm sm:col-span-1"
                placeholder="channel id"
                value={correctionChannel}
                onChange={(e) => setCorrectionChannel(e.target.value)}
              />
              <input
                className="h-10 rounded-md border border-line bg-bg px-2 text-sm sm:col-span-2"
                placeholder="this channel should read…"
                value={correctionText}
                onChange={(e) => setCorrectionText(e.target.value)}
              />
              <input
                className="h-10 rounded-md border border-line bg-bg px-2 text-sm"
                placeholder="expected"
                value={correctionExpected}
                onChange={(e) => setCorrectionExpected(e.target.value)}
              />
            </div>
            <button type="button" className="mt-2 h-10 rounded-md border border-line px-3 text-sm" onClick={() => void addUserCorrection()}>
              Add correction
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="h-10 rounded-md border border-line px-3 text-sm" onClick={() => void previewRemoteUpdates()}>
              Import developer fixes
            </button>
            <label className="inline-flex h-10 cursor-pointer items-center rounded-md border border-line px-3 text-sm">
              Import JSON file
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void previewLocalFile(file);
                  event.target.value = "";
                }}
              />
            </label>
            <button type="button" className="h-10 rounded-md border border-line px-3 text-sm" onClick={exportKnowledge}>
              Export JSON
            </button>
            <button
              type="button"
              className="h-10 rounded-md border border-line px-3 text-sm text-danger"
              onClick={() => {
                if (window.confirm(`Clear knowledge for ${carKey}?`)) void persist(clearCar(knowledge, carKey));
              }}
            >
              Clear car
            </button>
            <button
              type="button"
              className="h-10 rounded-md border border-line px-3 text-sm text-danger"
              onClick={() => {
                if (window.confirm("Clear all assistant knowledge?")) void persist(clearAll(knowledge));
              }}
            >
              Clear all
            </button>
          </div>

          {importPreview ? (
            <div className="mt-4 rounded-md border border-line bg-bg p-3 text-sm">
              {importPreview.error ? (
                <p className="text-danger">{importPreview.error}</p>
              ) : (
                <>
                  <p>
                    Preview: {importPreview.added} new, {importPreview.skipped} already present.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className="h-9 rounded-md bg-lamp px-3 text-bg" onClick={() => void applyImport()}>
                      Apply
                    </button>
                    <button type="button" className="h-9 rounded-md border border-line px-3" onClick={() => setImportPreview(null)}>
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {section === "settings" ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="font-medium">Settings</h3>
          <p className="mt-1 text-sm text-muted">
            {desktop
              ? "API key is encrypted with Windows (safeStorage) in the app userData folder."
              : "Warning: the API key is stored in this browser unencrypted (localStorage)."}
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="flex min-w-56 flex-1 flex-col text-xs text-muted">
              xAI API key
              <input
                type="password"
                autoComplete="off"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={hasKey ? "•••••••• (saved)" : "xai-…"}
                className="mt-1 h-11 rounded-md border border-line bg-bg px-3 text-sm text-fg"
              />
            </label>
            <button type="button" className="h-11 rounded-md bg-lamp px-3 text-sm text-bg" onClick={() => void saveApiKey()}>
              Save
            </button>
            <button type="button" className="h-11 rounded-md border border-line px-3 text-sm" onClick={() => void onClearKey()}>
              Clear
            </button>
          </div>
          <p className="mt-2 text-sm text-muted">
            Status: {hasKey ? "key saved" : "no key"}
            {desktop ? ` · encryption ${encryptionAvailable ? "available" : "unavailable"}` : ""}
            {isDesktopAssistant() ? " · desktop IPC" : " · web"}
          </p>
          <label className="mt-4 flex max-w-sm flex-col text-xs text-muted">
            Model
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => saveModelName(model)}
              className="mt-1 h-11 rounded-md border border-line bg-bg px-3 text-sm text-fg"
            />
          </label>
        </div>
      ) : null}

      {section === "report" ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="font-medium">Send to developer</h3>
          <p className="mt-1 text-sm text-muted">Opens a prefilled GitHub issue. Nothing is sent automatically — you review and submit.</p>
          <label className="mt-3 flex flex-col text-xs text-muted">
            Note
            <textarea
              value={reportNote}
              onChange={(e) => setReportNote(e.target.value)}
              rows={3}
              className="mt-1 rounded-md border border-line bg-bg px-3 py-2 text-sm text-fg"
              placeholder="What went wrong?"
            />
          </label>
          <pre className="mt-3 max-h-72 overflow-auto rounded-md border border-line bg-bg p-3 text-xs whitespace-pre-wrap">{report.body}</pre>
          <button
            type="button"
            className="mt-3 h-11 rounded-md bg-lamp px-4 text-sm font-medium text-bg"
            onClick={() => void openReportUrl(issueUrl(report))}
          >
            Open GitHub issue
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ContextPreview({ snapshot, flags }: { snapshot: DiagnosticsSnapshot; flags: PlausibilityFlag[] }) {
  const lines = snapshot.lines.slice(-12);
  return (
    <div className="rounded-lg border border-line bg-surface p-3 text-xs">
      <p>
        link={String(snapshot.connection.linkPresent)} · {snapshot.connection.transport} · {snapshot.connection.lead ?? "no lead"}
      </p>
      <p className="mt-1">
        DME: {snapshot.dmeIdent?.program ?? "—"} / {snapshot.dmeIdent?.family ?? "—"}
      </p>
      <p className="mt-1">Channels: {snapshot.channels.filter((c) => c.value != null).length} · Flags: {flags.length}</p>
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-muted">
        {lines.map((l) => `[${l.source}] ${l.text}`).join("\n") || "(no log lines yet)"}
      </pre>
    </div>
  );
}
