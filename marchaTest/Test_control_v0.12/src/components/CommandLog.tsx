import { useEffect, useRef } from 'react';

export interface LogEntry {
  id: number;
  time: string;
  command: string;
  type: 'info' | 'move' | 'brake' | 'emergency' | 'connection';
}

interface CommandLogProps {
  entries: LogEntry[];
  onClear: () => void;
}

const TYPE_STYLES: Record<string, { dot: string; text: string }> = {
  info:       { dot: '#64748b', text: 'text-slate-400' },
  move:       { dot: '#3b82f6', text: 'text-blue-300' },
  brake:      { dot: '#ef4444', text: 'text-red-300' },
  emergency:  { dot: '#f59e0b', text: 'text-amber-300' },
  connection: { dot: '#22c55e', text: 'text-green-300' },
};

export default function CommandLog({ entries, onClear }: CommandLogProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries]);

  return (
    <div className="glass-panel flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700/50">
        <div className="flex items-center gap-2">
          <span className="text-sm">📋</span>
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Historial de Comandos
          </span>
          <span className="text-[10px] bg-slate-700/50 text-slate-400 px-1.5 py-0.5 rounded-full font-mono">
            {entries.length}
          </span>
        </div>
        <button
          onClick={onClear}
          className="text-[10px] text-slate-500 hover:text-slate-300 px-2 py-0.5 rounded hover:bg-slate-700/50 transition-colors"
        >
          Limpiar
        </button>
      </div>

      {/* Log entries */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-0.5 min-h-0"
      >
        {entries.length === 0 ? (
          <div className="flex items-center justify-center h-full text-slate-600 text-xs">
            Sin comandos registrados
          </div>
        ) : (
          entries.map((entry) => {
            const style = TYPE_STYLES[entry.type] ?? TYPE_STYLES.info;
            return (
              <div
                key={entry.id}
                className="flex items-start gap-2 py-1 px-1.5 rounded hover:bg-slate-700/30 transition-colors"
              >
                <div
                  className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                  style={{ background: style.dot }}
                />
                <span className="text-[10px] font-mono text-slate-500 shrink-0 mt-0.5">
                  {entry.time}
                </span>
                <span className={`text-[11px] ${style.text} leading-tight`}>
                  {entry.command}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
