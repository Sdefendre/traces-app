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

export interface ChatState {
  messages: ChatMessage[];
  error: string | null;
  setMessages: (updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => void;
  setError: (error: string | null) => void;
  clearChat: () => void;
}

export function createChatStore() {
  return create<ChatState>((set) => ({
    messages: [],
    error: null,
    setMessages: (updater) =>
      set((state) => ({
        messages: typeof updater === 'function' ? updater(state.messages) : updater,
      })),
    setError: (error) => set({ error }),
    clearChat: () => set({ messages: [], error: null }),
  }));
}

export const useChatStore = createChatStore();
