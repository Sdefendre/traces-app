import { create } from 'zustand';

export interface ChatToolCall {
  name: string;
  args: Record<string, string>;
  result: string;
}

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ChatToolCall[];
  source?: 'voice';
}

/** Turns to send to a provider. Voice tool-only messages have no text, and some APIs reject empty turns. */
export function toRequestMessages(messages: ChatMessage[]): { role: string; content: string }[] {
  return messages
    .filter((message) => message.content.trim().length > 0)
    .map(({ role, content }) => ({ role, content }));
}

export interface ChatState {
  messages: ChatMessage[];
  error: string | null;
  loading: boolean;
  /** Monotonic generation incremented on clearChat() so stale in-flight completions are ignored. */
  conversationId: number;
  setMessages: (updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => void;
  setError: (error: string | null) => void;
  /** Start a request for the active conversation; returns null if a request is already in flight. */
  beginRequest: () => number | null;
  /** Complete a request only if it still belongs to the active conversation. */
  finishRequest: (conversationId: number) => void;
  /** Run an update only if the given conversationId is still active. */
  applyForConversation: (
    conversationId: number,
    updater: (state: ChatState) => Partial<ChatState> | void,
  ) => boolean;
  clearChat: () => void;
}

export function createChatStore() {
  return create<ChatState>((set, get) => ({
    messages: [],
    error: null,
    loading: false,
    conversationId: 0,
    setMessages: (updater) =>
      set((state) => ({
        messages: typeof updater === 'function' ? updater(state.messages) : updater,
      })),
    setError: (error) => set({ error }),
    beginRequest: () => {
      const state = get();
      if (state.loading) return null;
      set({ loading: true, error: null });
      return state.conversationId;
    },
    finishRequest: (conversationId) =>
      set((state) => (state.conversationId === conversationId ? { loading: false } : state)),
    applyForConversation: (conversationId, updater) => {
      const state = get();
      if (state.conversationId !== conversationId) return false;
      const patch = updater(state);
      if (patch) set(patch);
      return true;
    },
    clearChat: () =>
      set((state) => ({
        messages: [],
        error: null,
        loading: false,
        conversationId: state.conversationId + 1,
      })),
  }));
}

export const useChatStore = createChatStore();
