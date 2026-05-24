import { useEffect, useRef, useCallback, useState } from 'react';
import type { RobotCommand, ServerResponse, ConnectionStatus } from '../types';

interface UseWebSocketOptions {
  url: string;
  onMessage?: (data: ServerResponse) => void;
  onStatusChange?: (status: ConnectionStatus) => void;
}

export function useWebSocket({ url, onMessage, onStatusChange }: UseWebSocketOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [latency, setLatency] = useState<number>(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isManualClose = useRef(false);
  const lastPingTime = useRef<number>(0);

  const updateStatus = useCallback((s: ConnectionStatus) => {
    setStatus(s);
    onStatusChange?.(s);
  }, [onStatusChange]);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    isManualClose.current = false;
    updateStatus('connecting');

    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        updateStatus('connected');
      };

      ws.onmessage = (event) => {
        try {
          const data: ServerResponse = JSON.parse(event.data);
          // Calculate latency
          if (data.timestamp_client && lastPingTime.current) {
            const rtt = Date.now() - lastPingTime.current;
            setLatency(Math.round(rtt));
          }
          onMessage?.(data);
        } catch {
          // ignore parse errors
        }
      };

      ws.onerror = () => {
        updateStatus('error');
      };

      ws.onclose = () => {
        if (!isManualClose.current) {
          updateStatus('disconnected');
          // Auto-reconnect after 3s
          reconnectTimer.current = setTimeout(() => {
            connect();
          }, 3000);
        }
      };
    } catch {
      updateStatus('error');
    }
  }, [url, onMessage, updateStatus]);

  const disconnect = useCallback(() => {
    isManualClose.current = true;
    if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
    wsRef.current?.close();
    wsRef.current = null;
    updateStatus('disconnected');
  }, [updateStatus]);

  const sendCommand = useCallback((cmd: RobotCommand) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      lastPingTime.current = Date.now();
      wsRef.current.send(JSON.stringify(cmd));
    }
  }, []);

  useEffect(() => {
    return () => {
      isManualClose.current = true;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, []);

  return { status, latency, connect, disconnect, sendCommand };
}
