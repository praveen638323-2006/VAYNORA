import { createContext } from "react";
import { DEFAULT_THEME, THEMES } from "../utils/theme";

export const ThemeContext = createContext({
  theme: DEFAULT_THEME,
  setTheme: () => {},
  themes: THEMES,
});

export const ToastContext = createContext({
  showToast: () => {},
  success: () => {},
  error: () => {},
  info: () => {},
});

export const SocketContext = createContext({
  socket: null,
  connectionStatus: "disconnected",
  socketError: null,
  joinConversation: async () => ({ success: false, message: "Socket not initialized." }),
  leaveConversation: async () => ({ success: false, message: "Socket not initialized." }),
  sendMessageRealtime: async () => ({ success: false, disconnected: true }),
  editMessageRealtime: async () => ({ success: false, disconnected: true }),
  deleteMessageRealtime: async () => ({ success: false, disconnected: true }),
  emitTyping: () => {},
  markConversationReadRealtime: async () => ({ success: false, disconnected: true }),
});
