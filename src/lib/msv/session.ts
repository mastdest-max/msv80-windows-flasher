import { create } from "zustand";
import type { CableLink } from "./serial-session";

type SessionStore = {
  link: CableLink | null;
  can500: boolean;
  lead: string | null;
  attach: (link: CableLink, can500: boolean, lead: string) => void;
  updateCan: (can500: boolean) => void;
  detach: () => void;
};

export const useSession = create<SessionStore>((set) => ({
  link: null,
  can500: true,
  lead: null,
  attach: (link, can500, lead) => set({ link, can500, lead }),
  updateCan: (can500) => set({ can500 }),
  detach: () => set({ link: null, lead: null }),
}));

/**
 * Close the lead and clear the session. The single disconnect path, so the
 * global connection bar and the Cable tab stay in step: whoever calls it, the
 * store's `link` goes null and every panel that watches it reacts.
 */
export async function disconnectLink(): Promise<void> {
  const { link, detach } = useSession.getState();
  try {
    await link?.close();
  } finally {
    detach();
  }
}
