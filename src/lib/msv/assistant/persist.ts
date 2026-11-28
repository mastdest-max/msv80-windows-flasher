import { emptyKnowledge, parse, serialize, type KnowledgeStore } from "./knowledge.ts";
import { isDesktopAssistant } from "./xai.ts";

const WEB_STORAGE_KEY = "msv-assistant-knowledge";

type DesktopBridge = {
  assistant?: {
    knowledgeLoad: () => Promise<{ ok: boolean; json?: string; error?: string }>;
    knowledgeSave: (json: string) => Promise<{ ok: boolean; error?: string }>;
  };
};

function desk() {
  if (typeof window === "undefined") return null;
  return (window as Window & { msvDesktop?: DesktopBridge }).msvDesktop?.assistant ?? null;
}

export async function loadKnowledge(): Promise<KnowledgeStore> {
  try {
    if (isDesktopAssistant()) {
      const api = desk();
      if (!api) return emptyKnowledge();
      const result = await api.knowledgeLoad();
      if (!result.ok || !result.json) return emptyKnowledge();
      return parse(result.json);
    }
    const raw = localStorage.getItem(WEB_STORAGE_KEY);
    if (!raw) return emptyKnowledge();
    return parse(raw);
  } catch {
    return emptyKnowledge();
  }
}

export async function saveKnowledge(store: KnowledgeStore): Promise<{ ok: boolean; error?: string }> {
  try {
    const json = serialize(store);
    if (isDesktopAssistant()) {
      const api = desk();
      if (!api) return { ok: false, error: "Desktop knowledge IPC unavailable." };
      return api.knowledgeSave(json);
    }
    localStorage.setItem(WEB_STORAGE_KEY, json);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not save knowledge." };
  }
}
