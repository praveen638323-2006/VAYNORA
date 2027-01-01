import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SocketContext } from "./contexts";
import { createSocketClient, getStoredAccessToken } from "../services/socket";

export function SocketProvider({ enabled = false, onAuthFailure, children }) {
  const [socketInstance, setSocketInstance] = useState(null);
  const [connectionStatus, setConnectionStatus] = useState("disconnected");
  const [socketError, setSocketError] = useState(null);
  const socketRef = useRef(null);

  useEffect(() => {
    if (!enabled) {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      return undefined;
    }

    const token = getStoredAccessToken();
    if (!token) {
      return undefined;
    }

    const client = createSocketClient(token);
    socketRef.current = client;

    const handleConnect = () => {
      setSocketInstance(client);
      setConnectionStatus("connected");
      setSocketError(null);
    };

    const handleDisconnect = (reason) => {
      setConnectionStatus(
        reason === "io client disconnect" ? "disconnected" : "reconnecting"
      );
    };

    const handleReconnectAttempt = () => {
      const latestToken = getStoredAccessToken();
      if (latestToken) {
        client.auth = { token: latestToken };
      }
      setConnectionStatus("reconnecting");
    };

    const handleConnectError = (err) => {
      const message = err?.message || "Socket connection failed.";
      setSocketError(message);
      setConnectionStatus("error");

      if (message.toLowerCase().includes("unauthorized")) {
        client.disconnect();
        onAuthFailure?.();
      }
    };

    const handleSocketError = (payload) => {
      if (payload?.message) {
        setSocketError(payload.message);
      }
    };

    const handleBrowserOnline = () => {
      if (!client.connected) {
        const latestToken = getStoredAccessToken();
        if (latestToken) {
          client.auth = { token: latestToken };
        }
        setConnectionStatus("reconnecting");
        client.connect();
      }
    };

    client.on("connect", handleConnect);
    client.on("disconnect", handleDisconnect);
    client.io.on("reconnect_attempt", handleReconnectAttempt);
    client.on("connect_error", handleConnectError);
    client.on("socket_error", handleSocketError);
    window.addEventListener("online", handleBrowserOnline);

    client.connect();

    return () => {
      window.removeEventListener("online", handleBrowserOnline);
      client.off("connect", handleConnect);
      client.off("disconnect", handleDisconnect);
      client.io.off("reconnect_attempt", handleReconnectAttempt);
      client.off("connect_error", handleConnectError);
      client.off("socket_error", handleSocketError);
      client.disconnect();
      if (socketRef.current === client) {
        socketRef.current = null;
      }
      setSocketInstance(null);
      setConnectionStatus("disconnected");
    };
  }, [enabled, onAuthFailure]);

  const emitWithAck = useCallback((event, payload, timeoutMs = 15000) => {
    const client = socketRef.current;
    if (!client || !client.connected) {
      return Promise.resolve({
        success: false,
        disconnected: true,
        message: "Socket is not connected.",
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({
            success: false,
            timeout: true,
            message: "Socket acknowledgement timed out.",
          });
        }
      }, timeoutMs);

      client.emit(event, payload, (ack) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(
            ack || { success: false, message: "No acknowledgement received." }
          );
        }
      });
    });
  }, []);

  const joinConversation = useCallback(
    (conversationId) => {
      if (!conversationId) {
        return Promise.resolve({
          success: false,
          message: "Invalid conversation_id.",
        });
      }
      return emitWithAck("join_conversation", {
        conversation_id: Number(conversationId),
      });
    },
    [emitWithAck]
  );

  const leaveConversation = useCallback(
    (conversationId) => {
      if (!conversationId) {
        return Promise.resolve({
          success: false,
          message: "Invalid conversation_id.",
        });
      }
      return emitWithAck("leave_conversation", {
        conversation_id: Number(conversationId),
      });
    },
    [emitWithAck]
  );

  const sendMessageRealtime = useCallback(
    ({ conversation_id, content, client_message_id }) =>
      emitWithAck("send_message", {
        conversation_id: Number(conversation_id),
        content,
        client_message_id,
      }),
    [emitWithAck]
  );

  const editMessageRealtime = useCallback(
    ({ conversation_id, message_id, content }) =>
      emitWithAck("edit_message", {
        conversation_id: Number(conversation_id),
        message_id: Number(message_id),
        content,
      }),
    [emitWithAck]
  );

  const deleteMessageRealtime = useCallback(
    ({ conversation_id, message_id }) =>
      emitWithAck("delete_message", {
        conversation_id: Number(conversation_id),
        message_id: Number(message_id),
      }),
    [emitWithAck]
  );

  const emitTyping = useCallback(({ conversation_id, is_typing }) => {
    const client = socketRef.current;
    if (!client || !client.connected || !conversation_id) return;
    client.emit("typing", {
      conversation_id: Number(conversation_id),
      is_typing: Boolean(is_typing),
    });
  }, []);

  const markConversationReadRealtime = useCallback(
    ({ conversation_id, up_to_message_id = null }) =>
      emitWithAck("mark_read", {
        conversation_id: Number(conversation_id),
        ...(up_to_message_id ? { up_to_message_id: Number(up_to_message_id) } : {}),
      }),
    [emitWithAck]
  );

  const value = useMemo(
    () => ({
      socket: socketInstance,
      connectionStatus: enabled ? connectionStatus : "disconnected",
      socketError: enabled ? socketError : null,
      joinConversation,
      leaveConversation,
      sendMessageRealtime,
      editMessageRealtime,
      deleteMessageRealtime,
      emitTyping,
      markConversationReadRealtime,
    }),
    [
      socketInstance,
      enabled,
      connectionStatus,
      socketError,
      joinConversation,
      leaveConversation,
      sendMessageRealtime,
      editMessageRealtime,
      deleteMessageRealtime,
      emitTyping,
      markConversationReadRealtime,
    ]
  );

  return (
    <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
  );
}
