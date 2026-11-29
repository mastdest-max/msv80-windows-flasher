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
  mergeDeveloperUpdates,
  relevantEntries,
  removeEntry,
  serialize,
  type KnowledgeStore,
  type OperatingState,
} from "@/lib/msv/assistant/knowledge";
import {
  getKnowledgeStore,
  updateKnowledgeStore,
  useLearnControl,
  useLearningStatus,
  useSharedKnowledge,
  setLearnWhileConnected,
} from "@/lib/msv/assistant/local/learn-live";
import { checkPlausibility, type PlausibilityFlag } from "@/lib/msv/assistant/plausibility";
import { checkUserRequest, sanitizeModelReply } from "@/lib/msv/assistant/limits";
import { buildMessages } from "@/lib/msv/assistant/prompt";
import { buildReport, issueUrl, redactForIssue } from "@/lib/msv/assistant/report";
import {
  emptyAutofileState,
  evaluateAutofile,
  isJobRunning,
  type AutofileDraft,
  type AutofileState,
} from "@/lib/msv/assistant/autofile";
import {
  computeFingerprint,
  fingerprintForToolDraft,
  trimFrameExcerpt,
} from "@/lib/msv/assistant/fingerprint";
import {
  countDeclined,
  decideDraftAction,
  filePayloadFlags,
  getFingerprintState,
  nextFingerprintState,
  type FingerprintDecision,
} from "@/lib/msv/assistant/draft-policy";
import { validateToolCall } from "@/lib/msv/assistant/tools";
import {
  appPlatform,
  appVersion,
  chatCompletion,
  clearKey,
  fetchDeveloperUpdates,
  fileIssue,
  githubClearToken,
  githubFlushQueue,
  githubGetMode,
  githubHistory,
  githubSetLimit,
  githubSetMode,
  githubSetToken,
  githubStatus,
  isDesktopAssistant,
  keyStatus,
  loadModelName,
  openReportUrl,
  saveModelName,
  setKey,
  loadChatMode,
  saveChatMode,
  getOllamaStatus,
  setOllamaSettings,
  ollamaRephrase,
  saveSuggestionNote,
  openSuggestionsFolder,
  DEFAULT_MODEL,
  type FileIssueResult,
  type GithubFileMode,
  type IssueHistoryEntry,
  type NewIssueLimit,
} from "@/lib/msv/assistant/xai";
import { parseAssistantCommand } from "@/lib/msv/assistant/local/parse";
import { executeLocalCommand } from "@/lib/msv/assistant/local/actions";
import { defaultAssistantMode, routeAssistantInput } from "@/lib/msv/assistant/local/router";
import { useSession } from "@/lib/msv/session";

type ChatTurn = { role: "user" | "assistant"; content: string; tag?: string };

type BenchTab =
  | "inspect"
  | "cable"
  | "log"
  | "read"
  | "bus"
  | "coding"
  | "tests"
  | "repo"
  | "flash"
  | "assistant";

const LOCAL_CHIPS = [
  "read live data",
  "show codes",
  "explain this RPM",
  "PID 5C is oil temp on this car",
  "forget PID 5C",
  "what has this car learned",
  "start learning",
  "pause learning",
  "undo",
  "demo N52 MSV80",
  "demo N54 MSD80",
  "suggest leading with manifold pressure on the N54",
];

type IssueDraft = {
  title: string;
  summary: string;
  severity: "low" | "medium" | "high";
  category: string;
  fingerprint: string;
  body: string;
  initiatedBy: "user" | "assistant";
  source: "model" | "autofile" | "manual";
  occurrenceCount: number;
  firstSeen: number;
  lastSeen: number;
  frames: string[];
  attachFullCapture?: boolean;
  fullCapture?: string;
};

const NEW_ISSUE_LIMIT_OPTIONS: Array<{ value: NewIssueLimit; label: string }> = [
  { value: 10, label: "10 / 24h" },
  { value: 25, label: "25 / 24h" },
  { value: 50, label: "50 / 24h (default)" },
  { value: 100, label: "100 / 24h" },
  { value: 250, label: "250 / 24h" },
  { value: null, label: "Unlimited" },
];

const QUICK = ["Why did the connection fail?", "Check my live data"];

/** Session-scoped declined fingerprints — survives Assistant tab remount. */
const DECLINED_FP_KEY = "msv-assistant-declined-fps";
let declinedFingerprintSession: Record<string, FingerprintDecision> = {};
try {
  if (typeof sessionStorage !== "undefined") {
    const raw = sessionStorage.getItem(DECLINED_FP_KEY);
    if (raw) declinedFingerprintSession = JSON.parse(raw) as Record<string, FingerprintDecision>;
  }
} catch {
  declinedFingerprintSession = {};
}

function persistDeclinedFingerprints(map: Record<string, FingerprintDecision>) {
  declinedFingerprintSession = { ...map };
  try {
    if (typeof sessionStorage !== "undefined") {
      const declined: Record<string, FingerprintDecision> = {};
      for (const [k, v] of Object.entries(map)) {
        if (v === "declined" || v === "approved") declined[k] = v;
      }
      sessionStorage.setItem(DECLINED_FP_KEY, JSON.stringify(declined));
    }
  } catch {
    /* ignore */
  }
}

/** Errors from fileIssue/persist must not spawn a new autofile draft. */
function isPersistOrFileIssueError(message: string): boolean {
  return /\borigin[=:]?\s*(persist|fileIssue)\b/i.test(message) || /^persist:/i.test(message) || /\bpersistStores\b/i.test(message);
}

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function AssistantPanel({ onOpenTab }: { onOpenTab?: (tab: BenchTab) => void } = {}) {
  const diag = useDiagnostics();
  const knowledge = useSharedKnowledge();
  const learnControl = useLearnControl();
  const learningStatus = useLearningStatus();
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatMode, setChatMode] = useState<"local" | "grok">("local");
  const [ollamaEnabled, setOllamaEnabled] = useState(false);
  const [ollamaModel, setOllamaModel] = useState("llama3.2");
  const [ollamaAvailable, setOllamaAvailable] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [section, setSection] = useState<"chat" | "knowledge" | "settings" | "report" | "history">("chat");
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

  const [ghTokenDraft, setGhTokenDraft] = useState("");
  const [hasGhToken, setHasGhToken] = useState(false);
  const [ghMode, setGhMode] = useState<GithubFileMode>("ask");
  const [ghQueued, setGhQueued] = useState(0);
  const [ghToday, setGhToday] = useState<{ filed: number; limit: number | null }>({ filed: 0, limit: 50 });
  const [ghPause, setGhPause] = useState<{ status: string; resumeAt: number } | null>(null);
  const [ghEncryption, setGhEncryption] = useState(false);
  const [issueDraft, setIssueDraft] = useState<IssueDraft | null>(null);
  const [pendingDrafts, setPendingDrafts] = useState<IssueDraft[]>([]);
  const [history, setHistory] = useState<IssueHistoryEntry[]>([]);
  const [fileStatus, setFileStatus] = useState<string | null>(null);
  const [fileFallbackUrl, setFileFallbackUrl] = useState<string | null>(null);
  const [attachFullCapture, setAttachFullCapture] = useState(false);
  const [declinedCount, setDeclinedCount] = useState(0);
  const autofileRef = useRef<AutofileState>(emptyAutofileState());
  const fingerprintDecisions = useRef<Record<string, FingerprintDecision>>({
    ...declinedFingerprintSession,
  });
  const prevLink = useRef(false);
  const connectFailSeen = useRef(0);

  const sessionLink = useSession((s) => s.link);
  const sessionCan500 = useSession((s) => s.can500);
  const snapshot = useMemo(
    () => diag.snapshot(),
    [diag.lines, diag.channels, diag.connection, diag.dmeIdent, diag.job, diag.lastErrors, diag.faultCodes, diag.demo],
  );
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

  async function refreshGithub() {
    const status = await githubStatus();
    setDesktop(status.desktop);
    setHasGhToken(status.hasToken);
    setGhEncryption(status.encryptionAvailable);
    setGhMode(status.mode ?? "ask");
    setGhQueued(status.queued ?? 0);
    setGhToday(status.today ?? { filed: 0, limit: 50 });
    setGhPause(status.pause ?? null);
    if (status.desktop) {
      const entries = await githubHistory();
      setHistory(entries);
    }
  }

  function currentFrames(max = 200): string[] {
    return trimFrameExcerpt(
      snapshot.lines.slice(-max).map((l) => `[${l.source}] ${l.text}`),
      max,
    );
  }

  useEffect(() => {
    setModel(loadModelName());
    void keyStatus().then(async (status) => {
      setHasKey(status.hasKey);
      setEncryptionAvailable(status.encryptionAvailable);
      setDesktop(status.desktop);
      const saved = await loadChatMode();
      setChatMode(defaultAssistantMode(status.hasKey, saved));
    });
    // Mount: read enabled flag only — no loopback probe while Ollama is off.
    void getOllamaStatus().then((s) => {
      setOllamaEnabled(s.enabled);
      setOllamaModel(s.model);
      setOllamaAvailable(s.enabled ? s.available : false);
    });
    void refreshGithub();
    void githubGetMode().then(setGhMode);
    syncDeclinedCount();
  }, []);

  // Autofile local triggers
  useEffect(() => {
    if (snapshot.demo.active) return; // demo must not trigger autofile as real data
    const jobRunning = isJobRunning(snapshot.job);
    const mode = ghMode;
    if (mode === "off") return;

    const errors = snapshot.lastErrors;
    if (errors.length > connectFailSeen.current) {
      const newest = errors.slice(connectFailSeen.current);
      connectFailSeen.current = errors.length;
      for (const msg of newest) {
        if (/connect|link|open.*(com|port)|dme.*(fail|error)/i.test(msg)) {
          handleAutofileEvent({ type: "connect-failure", message: msg }, jobRunning);
        }
        if (/rx\s*timeout|timeout.*rx/i.test(msg) && snapshot.connection.linkPresent) {
          handleAutofileEvent({ type: "rx-timeout", linked: true, message: msg }, jobRunning);
        }
      }
    }

    if (prevLink.current && !snapshot.connection.linkPresent) {
      handleAutofileEvent({ type: "rx-timeout", linked: false }, jobRunning);
    }
    prevLink.current = snapshot.connection.linkPresent;

    if (flags.length) {
      handleAutofileEvent({ type: "plausibility", flags }, jobRunning);
    }
  }, [snapshot.lastErrors, snapshot.connection.linkPresent, snapshot.job, flags, ghMode]);

  // Flush deferred drafts when job ends (active flag, not stale kind)
  useEffect(() => {
    if (isJobRunning(snapshot.job) || pendingDrafts.length === 0) return;
    const next = pendingDrafts.slice();
    setPendingDrafts([]);
    for (const draft of next) void applyDraft(draft);
  }, [snapshot.job.active, snapshot.job.kind, pendingDrafts.length]);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const message = event.message || "window error";
      if (isPersistOrFileIssueError(message)) return;
      handleAutofileEvent(
        { type: "exception", message, kind: "error" },
        isJobRunning(diagnosticsSnapshot().job),
      );
    };
    const onReject = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? "rejection");
      const tagged =
        event.reason && typeof event.reason === "object" && "origin" in event.reason
          ? `origin:${String((event.reason as { origin?: string }).origin)} ${reason}`
          : reason;
      if (isPersistOrFileIssueError(tagged)) return;
      handleAutofileEvent(
        { type: "exception", message: tagged, kind: "unhandledrejection" },
        isJobRunning(diagnosticsSnapshot().job),
      );
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onReject);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onReject);
    };
  }, [ghMode]);

  function handleAutofileEvent(
    event: Parameters<typeof evaluateAutofile>[1],
    jobRunning: boolean,
  ) {
    if (ghMode === "off") return;
    const frames = currentFrames();
    const result = evaluateAutofile(autofileRef.current, { ...event, frames }, { jobRunning, frames });
    autofileRef.current = result.state;
    for (const d of result.drafts) {
      const draft = draftFromAutofile(d);
      if (result.deferred) setPendingDrafts((p) => [...p, draft]);
      else void applyDraft(draft);
    }
  }

  function draftFromAutofile(d: AutofileDraft): IssueDraft {
    const frames = d.frames.length ? d.frames : currentFrames();
    const built = buildReport({
      appVersion: appVersion(),
      platform: appPlatform(),
      dmeIdent: snapshot.dmeIdent,
      connection: snapshot.connection,
      logExcerpt: frames.join("\n"),
      error: d.summary,
      flags,
      userNote: d.summary,
      knowledgeEntries,
      fingerprint: d.fingerprint,
      initiatedBy: "assistant",
      category: d.category,
      severity: d.severity,
    });
    return {
      title: redactForIssue(d.title).slice(0, 200),
      summary: redactForIssue(d.summary).slice(0, 4000),
      severity: d.severity,
      category: d.category,
      fingerprint: d.fingerprint,
      body: built.body,
      initiatedBy: "assistant",
      source: "autofile",
      occurrenceCount: d.occurrenceCount,
      firstSeen: d.firstSeen,
      lastSeen: d.lastSeen,
      frames,
    };
  }

  function syncDeclinedCount() {
    setDeclinedCount(countDeclined(fingerprintDecisions.current));
  }

  function setFingerprintDecision(fingerprint: string, event: "show" | "file" | "discard" | "undo-decline") {
    const cur = getFingerprintState(fingerprintDecisions.current, fingerprint);
    fingerprintDecisions.current[fingerprint] = nextFingerprintState(cur, event);
    persistDeclinedFingerprints(fingerprintDecisions.current);
    syncDeclinedCount();
  }

  async function applyDraft(draft: IssueDraft) {
    if (ghMode === "off") return;
    const state = getFingerprintState(fingerprintDecisions.current, draft.fingerprint);
    const action = decideDraftAction({
      mode: ghMode,
      desktop,
      hasToken: hasGhToken,
      state,
      initiatedBy: draft.initiatedBy,
    });

    if (action === "drop") return;

    if (action === "aggregate-into-pending-draft") {
      setIssueDraft((prev) => {
        if (!prev || prev.fingerprint !== draft.fingerprint) return prev;
        return {
          ...prev,
          occurrenceCount: draft.occurrenceCount,
          lastSeen: draft.lastSeen,
          summary: draft.summary || prev.summary,
          frames: draft.frames.length ? draft.frames : prev.frames,
          body: draft.body || prev.body,
        };
      });
      return;
    }

    if (action === "show-draft") {
      setFingerprintDecision(draft.fingerprint, "show");
      setIssueDraft(draft);
      setSection("report");
      setFileFallbackUrl(null);
      if (!desktop || !hasGhToken) {
        setFileStatus(
          desktop
            ? "No GitHub token — use “Open prefilled issue” to file manually."
            : "Direct filing unavailable in the web build — use “Open prefilled issue”.",
        );
      }
      return;
    }

    // submit | submit-comment-only
    const flags = filePayloadFlags(action);
    await submitDraft(draft, {
      userConfirmed: flags.userConfirmed,
      commentOnly: flags.commentOnly,
    });
  }

  async function submitDraft(
    draft: IssueDraft,
    opts: { userConfirmed?: boolean; commentOnly?: boolean; explicitOpenUrl?: boolean } = {},
  ) {
    setFileStatus(null);
    setFileFallbackUrl(null);
    const url = issueUrl({ title: draft.title, body: draft.body });

    if (!desktop || !hasGhToken) {
      // Assistant-initiated: never auto-open. Show draft + explicit URL button.
      if (draft.initiatedBy === "assistant" && !opts.explicitOpenUrl) {
        setIssueDraft(draft);
        setSection("report");
        setFileFallbackUrl(url);
        setFileStatus(
          desktop
            ? "No GitHub token — use “Open prefilled issue” to file manually."
            : "Direct filing unavailable in the web build — use “Open prefilled issue”.",
        );
        return;
      }
      setFileStatus(
        desktop
          ? "No GitHub token — opening prefilled issue URL."
          : "Direct filing is available in the desktop app — opening prefilled issue URL.",
      );
      await openReportUrl(url);
      return;
    }

    const fullLog = snapshot.lines.map((l) => `[${l.source}] ${l.text}`).join("\n");
    const payload: Record<string, unknown> = {
      title: draft.title,
      summary: draft.summary,
      severity: draft.severity,
      category: draft.category,
      body: draft.body,
      initiatedBy: draft.initiatedBy,
      fingerprint: draft.fingerprint,
      occurrenceCount: draft.occurrenceCount,
      firstSeen: draft.firstSeen,
      lastSeen: draft.lastSeen,
      frames: draft.frames,
      attachFullCapture: draft.attachFullCapture ?? attachFullCapture,
      fullCapture: draft.attachFullCapture || attachFullCapture ? fullLog : draft.fullCapture || "",
    };
    // userConfirmed on explicit File click / approved comment repeats — never for automatic.
    // commentOnly only for submit-comment-only (approved repeat); explicit File never sets it.
    if (opts.userConfirmed === true) payload.userConfirmed = true;
    if (opts.commentOnly === true) payload.commentOnly = true;

    const result = await fileIssue(payload);
    if (result.origin === "persist" || (result.error && isPersistOrFileIssueError(result.error))) {
      setFileStatus(result.error || "Could not save filing state (queue kept in memory).");
      return;
    }
    await handleFileResult(result, draft);
  }

  async function handleFileResult(result: FileIssueResult, draft: IssueDraft) {
    await refreshGithub();
    const url = issueUrl({ title: draft.title, body: draft.body });

    if (result.status === "created" || result.status === "commented") {
      setFileStatus(
        result.status === "created"
          ? `Filed issue #${result.number}`
          : `Commented on #${result.number} (${result.occurrenceCount ?? draft.occurrenceCount} occurrences)`,
      );
      setIssueDraft(null);
      setFileFallbackUrl(null);
      return;
    }
    if (result.status === "batched") {
      setFileStatus(
        `Batched for comment on #${result.number ?? "?"} (${result.occurrenceCount ?? draft.occurrenceCount} occurrences; at most every 10 minutes).`,
      );
      setIssueDraft(null);
      setFileFallbackUrl(null);
      return;
    }
    if (result.status === "queued") {
      setFileStatus("Queued; will retry automatically.");
      setFileFallbackUrl(url);
      return;
    }
    if (result.status === "mode-off") {
      setFileStatus("Assistant filing is Off");
      return;
    }
    if (result.status === "needs-confirmation") {
      setFingerprintDecision(draft.fingerprint, "show");
      setIssueDraft(draft);
      setSection("report");
      setFileStatus("Needs confirmation — review the draft and click File.");
      return;
    }
    if (result.status === "paused-safety" || result.status === "rate-limited") {
      setFileStatus(result.error ?? result.status);
      setFileFallbackUrl(url);
      return;
    }
    if (result.status === "duplicate-cooldown") {
      setFileStatus(result.error ?? result.status);
      return;
    }
    const err = result.error ?? "Filing failed";
    const authFail = /auth|401|403|permission|token|forbidden|unauthorized/i.test(err);
    setFileStatus(authFail ? `Auth/permission error: ${err}` : err);
    setFileFallbackUrl(url);
  }

  function onFileDraftClick() {
    if (!issueDraft) return;
    setFingerprintDecision(issueDraft.fingerprint, "file");
    const next = {
      ...issueDraft,
      summary: reportNote.trim() ? reportNote.slice(0, 4000) : issueDraft.summary,
      body: buildReport({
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
        userNote: reportNote.trim() || issueDraft.summary,
        knowledgeEntries,
        fingerprint: issueDraft.fingerprint,
        initiatedBy: issueDraft.initiatedBy,
        category: issueDraft.category,
        severity: issueDraft.severity,
      }).body,
    };
    setIssueDraft(next);
    void submitDraft(next, { userConfirmed: true });
  }

  function onDiscardDraftClick() {
    if (!issueDraft) return;
    setFingerprintDecision(issueDraft.fingerprint, "discard");
    setIssueDraft(null);
    setFileFallbackUrl(null);
    setFileStatus(null);
  }

  function onUndoDeclined() {
    for (const [fp, state] of Object.entries(fingerprintDecisions.current)) {
      if (state === "declined") {
        fingerprintDecisions.current[fp] = nextFingerprintState(state, "undo-decline");
      }
    }
    persistDeclinedFingerprints(fingerprintDecisions.current);
    syncDeclinedCount();
    setFileStatus("Declined reports cleared — new matches may prompt again.");
  }

  async function persist(next: KnowledgeStore) {
    updateKnowledgeStore(next, { save: "now" });
  }

  async function askLocal(trimmed: string) {
    const cmd = parseAssistantCommand(trimmed);
    const result = await executeLocalCommand(cmd, {
      // Always start from the shared singleton so the learner cannot be overwritten by a stale panel snapshot.
      knowledge: getKnowledgeStore(),
      setKnowledge: async (next) => {
        updateKnowledgeStore(next, { save: "now" });
      },
      link: sessionLink,
      can500: sessionCan500,
      onOpenTab,
      isDesktop: desktop,
      saveSuggestion: async (text) => {
        if (desktop) return saveSuggestionNote(text);
        return { ok: false, error: "web" };
      },
      rephrase:
        desktop && ollamaEnabled
          ? async (facts) => {
              const raw = await ollamaRephrase(facts);
              return raw ? sanitizeModelReply(raw) : null;
            }
          : undefined,
    });
    updateKnowledgeStore(result.knowledge, { save: "now" });
    setMessages((m) => [...m, { role: "assistant", content: result.reply, tag: result.tag }]);
  }

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setError(null);
    setInput("");
    const historyChat = messages;
    setMessages((m) => [...m, { role: "user", content: trimmed }]);

    const route = routeAssistantInput({ mode: chatMode, hasKey, text: trimmed });
    if (route === "local" || route === "local-fallback") {
      if (route === "local-fallback") {
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            content:
              "Grok mode needs an xAI API key. Switched this reply to Local (on-device). Save a key in Settings, or stay on Local.",
            tag: "Local (on-device)",
          },
        ]);
      }
      setBusy(true);
      try {
        await askLocal(trimmed);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Local assistant failed.");
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            content: `Local assistant error: ${err instanceof Error ? err.message : String(err)}`,
            tag: "Local (on-device)",
          },
        ]);
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
      return;
    }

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
      const liveKnowledge = getKnowledgeStore();
      const entries = relevantEntries(liveKnowledge, carKeyFor(snap.dmeIdent), {
        logText: snap.lines.map((l) => l.text).join("\n"),
        errorText: snap.lastErrors.join("\n"),
        channelIds: snap.channels.map((c) => c.id),
      });
      const liveFlags = checkPlausibility({
        channels: snap.channels,
        knowledge: liveKnowledge,
        carKey: carKeyFor(snap.dmeIdent),
      });
      const payload = buildMessages(snap, entries, liveFlags, historyChat, trimmed);
      const result = await chatCompletion({ model, messages: payload, signal: controller.signal });
      if ("error" in result) {
        setError(result.error);
        setMessages((m) => [...m, { role: "assistant", content: `I could not reach xAI: ${result.error}` }]);
      } else {
        const reply = sanitizeModelReply(result.content || "");
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            content: reply || (result.toolCalls?.length ? "(Drafted a developer report.)" : ""),
          },
        ]);
        if (ghMode !== "off" && !snap.demo.active && result.toolCalls?.length) {
          for (const call of result.toolCalls) {
            const validated = validateToolCall(call);
            if (!validated.ok) continue;
            const args = validated.args;
            const now = Date.now();
            const frames = trimFrameExcerpt(
              snap.lines.slice(-200).map((l) => `[${l.source}] ${l.text}`),
            );
            const fingerprint = fingerprintForToolDraft({
              category: args.category,
              title: args.title,
              lastErrors: snap.lastErrors,
              flagKeys: liveFlags.slice(0, 3).map((f) => ({ channelId: f.channelId, kind: f.kind })),
            });
            const built = buildReport({
              appVersion: appVersion(),
              platform: appPlatform(),
              dmeIdent: snap.dmeIdent,
              connection: snap.connection,
              logExcerpt: frames.join("\n"),
              error: snap.lastErrors.slice(-1)[0] ?? null,
              flags: liveFlags,
              userNote: args.summary,
              knowledgeEntries: entries,
              fingerprint,
              initiatedBy: "assistant",
              category: args.category,
              severity: args.severity,
            });
            const draft: IssueDraft = {
              title: redactForIssue(args.title).slice(0, 200),
              summary: redactForIssue(args.summary).slice(0, 4000),
              severity: args.severity,
              category: args.category,
              fingerprint,
              body: built.body,
              initiatedBy: "assistant",
              source: "model",
              occurrenceCount: 1,
              firstSeen: now,
              lastSeen: now,
              frames,
            };
            if (isJobRunning(snap.job)) setPendingDrafts((p) => [...p, draft]);
            else void applyDraft(draft);
          }
        }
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

  async function saveGithubToken() {
    const result = await githubSetToken(ghTokenDraft);
    if (!result.ok) {
      setError(result.error ?? "Could not save GitHub token.");
      return;
    }
    setGhTokenDraft("");
    setHasGhToken(true);
    setError(result.repoAccess === false ? result.error ?? null : null);
    await refreshGithub();
  }

  async function onClearGithubToken() {
    await githubClearToken();
    setHasGhToken(false);
    await refreshGithub();
  }

  async function onSetMode(mode: GithubFileMode) {
    const result = await githubSetMode(mode);
    if (result.ok) setGhMode(result.mode ?? mode);
  }

  async function onSetLimit(limit: NewIssueLimit) {
    const result = await githubSetLimit(limit);
    if (result.ok) {
      setGhToday((t) => ({ ...t, limit: result.limit ?? null }));
      await refreshGithub();
    } else {
      setError(result.error ?? "Could not save limit.");
    }
  }

  async function onFlushQueue() {
    const result = await githubFlushQueue();
    setFileStatus(result.ok ? `Retried queue (${result.flushed ?? 0} filed).` : result.error ?? "Retry failed.");
    await refreshGithub();
  }

  async function fileManualReport() {
    const now = Date.now();
    const frames = currentFrames();
    const fingerprint = computeFingerprint("other", reportNote || report.title);
    const built = buildReport({
      appVersion: appVersion(),
      platform: appPlatform(),
      dmeIdent: snapshot.dmeIdent,
      connection: snapshot.connection,
      logExcerpt: frames.join("\n"),
      error: snapshot.lastErrors.slice(-1)[0] ?? null,
      flags,
      userNote: reportNote,
      knowledgeEntries,
      fingerprint,
      initiatedBy: "user",
      category: "other",
      severity: "medium",
    });
    const draft: IssueDraft = {
      title: built.title,
      summary: reportNote.slice(0, 4000) || built.title,
      severity: "medium",
      category: "other",
      fingerprint,
      body: built.body,
      initiatedBy: "user",
      source: "manual",
      occurrenceCount: 1,
      firstSeen: now,
      lastSeen: now,
      frames,
      attachFullCapture,
      fullCapture: attachFullCapture
        ? snapshot.lines.map((l) => `[${l.source}] ${l.text}`).join("\n")
        : undefined,
    };
    // Manual "File to GitHub" is an explicit user action.
    await submitDraft(draft, { userConfirmed: true });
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

      {snapshot.demo.active && snapshot.demo.banner ? (
        <div className="rounded-lg border border-lamp/50 bg-lamp-dim px-4 py-3 text-sm font-medium" role="status">
          {snapshot.demo.banner}
        </div>
      ) : null}

      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-lamp" aria-hidden="true" />
          <h2 className="font-medium">Assistant</h2>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(["chat", "knowledge", "settings", "report", "history"] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={cx(
                "h-10 rounded-md px-3 text-sm capitalize",
                section === id ? "bg-lamp text-bg" : "border border-line bg-bg",
              )}
              onClick={() => setSection(id)}
            >
              {id === "report" ? "Send to developer" : id === "history" ? "Issue history" : id}
            </button>
          ))}
        </div>
      </div>

      {section === "chat" ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="flex flex-col gap-3 lg:col-span-3">
            <div className="min-h-72 rounded-lg border border-line bg-surface p-4">
              <div className="mb-3 inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Assistant mode">
                {(["local", "grok"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={cx(
                      "h-9 min-w-20 rounded px-3 text-sm capitalize",
                      chatMode === mode ? "bg-lamp text-bg" : "bg-transparent text-muted",
                    )}
                    onClick={() => {
                      setChatMode(mode);
                      void saveChatMode(mode);
                    }}
                  >
                    {mode === "local" ? "Local" : "Grok"}
                  </button>
                ))}
              </div>
              <p className="mb-3 text-xs text-muted">
                {chatMode === "local"
                  ? "Local (on-device): no internet, no xAI key. Command bar for live data, codes, learning, and demo."
                  : hasKey
                    ? "Grok is the default when an xAI key is saved and no mode was chosen — Local is one click away."
                    : "Grok: optional xAI upgrade. Needs an API key in Settings."}
              </p>
              <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
                {messages.length === 0 ? (
                  <p className="text-sm text-muted">
                    {chatMode === "local"
                      ? "Try a chip below, or type a command such as “read live data” or “demo N52 MSV80”."
                      : "Ask about connection failures or live data. Context from Cable / Logger is attached automatically."}
                  </p>
                ) : (
                  messages.map((msg, index) => (
                    <div
                      key={`${msg.role}-${index}`}
                      className={cx(
                        "rounded-md px-3 py-2 text-sm whitespace-pre-wrap",
                        msg.role === "user" ? "bg-bg border border-line" : "bg-lamp-dim border border-lamp/30",
                      )}
                    >
                      <p className="mb-1 text-xs uppercase tracking-wide text-muted">
                        {msg.role === "user" ? "You" : msg.tag || "Assistant"}
                      </p>
                      {msg.content}
                    </div>
                  ))
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(chatMode === "local" ? LOCAL_CHIPS : QUICK).map((q) => (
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
                  {chatMode === "local" ? "Command" : "Message"}
                </label>
                <input
                  id="assistant-input"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder={chatMode === "local" ? "Command: read live data, show codes, undo…" : "Ask about the current state…"}
                  className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                  disabled={busy}
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim()}
                  className="h-11 rounded-md bg-lamp px-4 text-sm font-medium text-bg disabled:opacity-50"
                >
                  {busy ? "…" : chatMode === "local" ? "Run" : "Ask"}
                </button>
              </form>
              {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted" aria-live="polite">
                {learningStatus.text}
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={learnControl.learnWhileConnected}
                  disabled={snapshot.demo.active}
                  onChange={(event) => setLearnWhileConnected(event.target.checked)}
                />
                Learn from this car while connected
                {snapshot.demo.active ? " — disabled in demo" : ""}
                {!snapshot.demo.active && learnControl.paused ? " (paused)" : ""}
              </label>
            </div>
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
          <h3 className="font-medium">Knowledge · {carKey}{car?.name ? ` (“${car.name}”)` : ""}</h3>
          <p className="mt-1 text-sm text-muted">
            Baselines, labels, expected codes, sessions, and corrections for this car (plus shared developer fixes). Schema v2.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <h4 className="text-sm font-medium">PID labels</h4>
              <ul className="mt-2 max-h-32 overflow-y-auto text-sm">
                {car && Object.keys(car.pidLabels || {}).length ? (
                  Object.entries(car.pidLabels).map(([pid, label]) => (
                    <li key={pid} className="flex justify-between gap-2 border-b border-line py-1">
                      <span>
                        {pid}: {label}
                      </span>
                      <button
                        type="button"
                        className="text-danger"
                        aria-label={`Remove label ${pid}`}
                        onClick={() => void persist(removeEntry(knowledge, carKey, "pidLabels", pid))}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="text-muted">
                    No labels. Say “PID 5C is oil temp on this car”, “coolant is engine coolant temp”, or “forget PID 5C” in
                    Local mode.
                  </li>
                )}
              </ul>
            </div>
            <div>
              <h4 className="text-sm font-medium">Expected codes</h4>
              <ul className="mt-2 max-h-32 overflow-y-auto text-sm">
                {car?.expectedCodes?.length ? (
                  car.expectedCodes.map((e) => (
                    <li key={e.code} className="flex justify-between gap-2 border-b border-line py-1">
                      <span>
                        {e.code} — {e.reason}
                      </span>
                      <button
                        type="button"
                        className="text-danger"
                        onClick={() => void persist(removeEntry(knowledge, carKey, "expectedCodes", e.code))}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="text-muted">None marked expected.</li>
                )}
              </ul>
            </div>
          </div>

          <div className="mt-4">
            <h4 className="text-sm font-medium">Saved sessions</h4>
            <ul className="mt-2 max-h-32 overflow-y-auto text-sm">
              {car?.sessions?.length ? (
                car.sessions.map((s) => (
                  <li key={s.at} className="flex justify-between gap-2 border-b border-line py-1">
                    <span>
                      {s.at} · {s.samples} samples · codes {s.codes.join(", ") || "none"}
                    </span>
                    <button
                      type="button"
                      className="text-danger"
                      onClick={() => void persist(removeEntry(knowledge, carKey, "sessions", s.at))}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))
              ) : (
                <li className="text-muted">No sessions. Say “save this as the profile for this car”.</li>
              )}
            </ul>
            {knowledge.undo?.length ? (
              <p className="mt-2 text-xs text-muted">Undo stack: {knowledge.undo.length} (max 50). Say “undo” in Local mode.</p>
            ) : null}
          </div>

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
                  <li className="text-muted">
                    No baselines yet. Keep “Learn from this car while connected” on and start the Logger while the Cable is linked.
                  </li>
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

          <div className="mt-4 rounded-md border border-line bg-bg p-3 text-sm">
            <h4 className="font-medium">Optional Ollama rephrase (desktop)</h4>
            {desktop ? (
              <>
                <p className="mt-1 text-muted">
                  Off by default. Host is fixed at 127.0.0.1:11434. Rephrase only — output is never parsed into commands.
                  {ollamaEnabled
                    ? ollamaAvailable
                      ? " Ollama looks available."
                      : " Ollama not detected."
                    : " Probe skipped while off — press Check or enable to test loopback."}
                </p>
                <label className="mt-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ollamaEnabled}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setOllamaEnabled(enabled);
                      void setOllamaSettings({ enabled, model: ollamaModel }).then(() => {
                        if (enabled) {
                          void getOllamaStatus({ check: true }).then((s) => setOllamaAvailable(s.available));
                        } else {
                          setOllamaAvailable(false);
                        }
                      });
                    }}
                  />
                  Ask local Ollama to rephrase Local answers
                </label>
                <input
                  className="mt-2 h-10 w-full max-w-xs rounded-md border border-line bg-surface px-2 text-sm"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  onBlur={() => void setOllamaSettings({ enabled: ollamaEnabled, model: ollamaModel })}
                  placeholder="llama3.2"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="h-9 rounded-md border border-line px-3 text-sm"
                    onClick={() =>
                      void getOllamaStatus({ check: true }).then((s) => {
                        setOllamaAvailable(s.available);
                        setOllamaEnabled(s.enabled);
                      })
                    }
                  >
                    Check
                  </button>
                  <button
                    type="button"
                    className="h-9 rounded-md border border-line px-3 text-sm"
                    onClick={() => void openSuggestionsFolder()}
                  >
                    Open suggestions folder
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-1 text-muted">
                Ollama is unavailable in the web build (no loopback IPC). Use the desktop app if you want optional local rephrase.
              </p>
            )}
          </div>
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

          <h4 className="mt-8 font-medium">GitHub issue filing</h4>
          {!desktop ? (
            <p className="mt-2 text-sm text-muted">Direct filing is available in the desktop app. The web build keeps the prefilled-issue URL fallback.</p>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="flex min-w-56 flex-1 flex-col text-xs text-muted">
                  GitHub personal access token
                  <input
                    type="password"
                    autoComplete="off"
                    value={ghTokenDraft}
                    onChange={(e) => setGhTokenDraft(e.target.value)}
                    placeholder={hasGhToken ? "•••••••• (saved)" : "ghp_… or github_pat_…"}
                    className="mt-1 h-11 rounded-md border border-line bg-bg px-3 text-sm text-fg"
                  />
                </label>
                <button type="button" className="h-11 rounded-md bg-lamp px-3 text-sm text-bg" onClick={() => void saveGithubToken()}>
                  Save
                </button>
                <button type="button" className="h-11 rounded-md border border-line px-3 text-sm" onClick={() => void onClearGithubToken()}>
                  Clear
                </button>
              </div>
              <p className="mt-2 text-sm text-muted">
                {hasGhToken
                  ? `Token saved (encrypted with Windows safeStorage)${ghEncryption ? "" : " — encryption unavailable"}`
                  : "No token"}
                {` · today ${ghToday.filed}/${ghToday.limit == null ? "∞" : ghToday.limit} · queued: ${ghQueued}`}
              </p>
              {ghPause ? (
                <p className="mt-2 text-sm text-danger">
                  Filing paused ({ghPause.status}) until {new Date(ghPause.resumeAt).toLocaleTimeString()}.
                </p>
              ) : null}
              <p className="mt-2 text-xs text-muted">
                GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token →
                Resource owner: the repo owner → Repository access: Only select repositories → msv80-windows-flasher →
                Permissions: Issues = Read and write (nothing else; Metadata read is automatic) → set an expiry.
              </p>
              {ghQueued > 0 ? (
                <button type="button" className="mt-2 h-10 rounded-md border border-line px-3 text-sm" onClick={() => void onFlushQueue()}>
                  Retry now
                </button>
              ) : null}

              <label className="mt-4 flex max-w-xs flex-col text-xs text-muted">
                New issues per rolling 24h
                <select
                  className="mt-1 h-11 rounded-md border border-line bg-bg px-3 text-sm text-fg"
                  value={ghToday.limit == null ? "unlimited" : String(ghToday.limit)}
                  onChange={(e) => {
                    const v = e.target.value;
                    void onSetLimit(v === "unlimited" ? null : (Number(v) as NewIssueLimit));
                  }}
                >
                  {NEW_ISSUE_LIMIT_OPTIONS.map((opt) => (
                    <option key={String(opt.value)} value={opt.value == null ? "unlimited" : String(opt.value)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="mt-2 text-xs text-muted">
                Repeats are grouped into one issue and added as a comment at most every 10 minutes. A separate safety ceiling
                pauses all GitHub calls if more than 30 API requests occur in 60 seconds (even when Unlimited).
              </p>
            </>
          )}

          <fieldset className="mt-4">
            <legend className="text-sm font-medium">Filing mode</legend>
            <div className="mt-2 flex flex-col gap-2 text-sm">
              {(
                [
                  ["off", "Off"],
                  ["ask", "Ask me each time"],
                  ["auto", "Automatic"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="github-mode"
                    checked={ghMode === value}
                    onChange={() => void onSetMode(value)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">
              Automatic files PUBLIC issues on mastdest-max/msv80-windows-flasher (the repo is public: reports contain logs and
              ECU identification, redacted of keys/paths/VIN). Repeats become comments (batched every 10 minutes).
            </p>
          </fieldset>
        </div>
      ) : null}

      {section === "report" ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="font-medium">Send to developer</h3>
          <p className="mt-1 text-sm text-muted">
            Opens a prefilled GitHub issue, or files directly when a desktop token is saved. Review the body before submitting.
          </p>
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
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={attachFullCapture}
              onChange={(e) => setAttachFullCapture(e.target.checked)}
            />
            Attach full capture (gzip+base64 comments; auto mode only when ≤3 parts)
          </label>
          <pre className="mt-3 max-h-72 overflow-auto rounded-md border border-line bg-bg p-3 text-xs whitespace-pre-wrap">
            {issueDraft ? issueDraft.body : report.body}
          </pre>

          {issueDraft ? (
            <div className="mt-3 rounded-md border border-lamp/40 bg-lamp-dim p-3 text-sm">
              <p className="font-medium">Drafted issue</p>
              <p className="mt-1">
                <span className="text-muted">Title:</span> {issueDraft.title}
              </p>
              <p>
                <span className="text-muted">Severity / category:</span> {issueDraft.severity} · {issueDraft.category}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{issueDraft.summary}</p>
              <p className="mt-2 text-xs text-muted">
                Occurrences: {issueDraft.occurrenceCount}. Edit the note above and File, or Discard (won’t re-prompt this
                fingerprint this session).
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {desktop && hasGhToken ? (
                  <button
                    type="button"
                    className="h-10 rounded-md bg-lamp px-3 text-sm text-bg"
                    onClick={() => onFileDraftClick()}
                  >
                    File to GitHub
                  </button>
                ) : null}
                <button
                  type="button"
                  className="h-10 rounded-md border border-line px-3 text-sm"
                  onClick={() =>
                    void openReportUrl(issueUrl({ title: issueDraft.title, body: issueDraft.body }))
                  }
                >
                  Open prefilled issue
                </button>
                <button
                  type="button"
                  className="h-10 rounded-md border border-line px-3 text-sm"
                  onClick={() => onDiscardDraftClick()}
                >
                  Discard
                </button>
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="h-11 rounded-md bg-lamp px-4 text-sm font-medium text-bg"
              onClick={() => void fileManualReport()}
            >
              File to GitHub
            </button>
            <button
              type="button"
              className="h-11 rounded-md border border-line px-4 text-sm font-medium"
              onClick={() => void openReportUrl(issueUrl(report))}
            >
              Open prefilled issue
            </button>
          </div>
          {fileStatus ? <p className="mt-2 text-sm text-muted">{fileStatus}</p> : null}
          {fileFallbackUrl ? (
            <button
              type="button"
              className="mt-2 text-sm text-lamp underline"
              onClick={() => void openReportUrl(fileFallbackUrl)}
            >
              Open prefilled issue
            </button>
          ) : null}
          {declinedCount > 0 ? (
            <p className="mt-2 text-xs text-muted">
              Declined reports ({declinedCount}) —{" "}
              <button type="button" className="underline text-lamp" onClick={() => onUndoDeclined()}>
                Undo
              </button>
            </p>
          ) : null}
        </div>
      ) : null}

      {section === "history" ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="font-medium">Issue history</h3>
          {!desktop ? (
            <p className="mt-2 text-sm text-muted">Issue history is stored in the desktop app.</p>
          ) : history.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No filed issues yet.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2 text-sm">
              {history
                .slice()
                .reverse()
                .map((entry, i) => (
                  <li key={`${entry.at}-${i}`} className="rounded-md border border-line bg-bg px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">{new Date(entry.at).toLocaleString()}</span>
                      <StatusBadge status={entry.status} />
                      {entry.category ? <span className="text-xs text-muted">{entry.category}</span> : null}
                    </div>
                    <p className="mt-1 font-medium">{entry.title}</p>
                    {entry.occurrenceCount != null && entry.occurrenceCount > 1 ? (
                      <p className="mt-1 text-xs text-muted">{entry.occurrenceCount} occurrences aggregated</p>
                    ) : null}
                    {entry.url ? (
                      <button
                        type="button"
                        className="mt-1 text-xs text-lamp underline"
                        onClick={() => void openReportUrl(entry.url!)}
                      >
                        {entry.number ? `#${entry.number}` : "Open issue"}
                      </button>
                    ) : null}
                  </li>
                ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "created" || status === "commented" || status === "batched"
      ? "border-lamp/40 bg-lamp-dim"
      : status === "queued" ||
          status === "rate-limited" ||
          status === "paused-safety" ||
          status === "needs-confirmation" ||
          status === "mode-off"
        ? "border-line bg-bg"
        : "border-danger/40 text-danger";
  return <span className={cx("rounded px-1.5 py-0.5 text-xs uppercase", tone)}>{status}</span>;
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
        {snapshot.demo.active ? " · DEMO" : ""}
      </p>
      <p className="mt-1">
        Channels: {snapshot.channels.filter((c) => c.value != null).length} · Flags: {flags.length} · Codes:{" "}
        {snapshot.faultCodes.length}
      </p>
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-muted">
        {lines.map((l) => `[${l.source}] ${l.text}`).join("\n") || "(no log lines yet)"}
      </pre>
    </div>
  );
}
