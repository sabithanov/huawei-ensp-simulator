import React, { useEffect, useRef, useState } from 'react';
import { useLab } from '../../context/LabContext';
import { getAutocompleteCandidates, getCliPrompt, getContextualHelp } from '../../engine/vrpCli';

export const VrpTerminal: React.FC = () => {
  const {
    activeSwitch,
    switches,
    cliSessions,
    runCliCommand,
    returnToUserView,
    learningMode,
    simulation,
  } = useLab();

  const sw = switches[activeSwitch];
  const session = cliSessions[activeSwitch];
  const prompt = getCliPrompt(sw, session.context);

  const [input, setInput] = useState('');
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset input/history pointer when switching device tab
  useEffect(() => {
    setHistoryIndex(-1);
    setInlineNotice(null);
    inputRef.current?.focus();
  }, [activeSwitch]);

  // Auto-scroll to bottom on new output
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session.lines.length, inlineNotice]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineNotice(null);
    runCliCommand(input);
    setInput('');
    setHistoryIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Ctrl+Z -> return directly to User View
    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setInput('');
      setInlineNotice(null);
      returnToUserView();
      return;
    }

    // Tab -> Autocomplete
    if (e.key === 'Tab') {
      e.preventDefault();
      const candidates = getAutocompleteCandidates(input, session.context);
      if (candidates.length === 1) {
        setInput(candidates[0]);
        setInlineNotice(null);
      } else if (candidates.length > 1) {
        // Fill longest common prefix
        let prefix = candidates[0];
        for (const c of candidates.slice(1)) {
          while (!c.toLowerCase().startsWith(prefix.toLowerCase())) {
            prefix = prefix.slice(0, -1);
          }
        }
        if (prefix.length > input.length) {
          setInput(prefix);
        }
        setInlineNotice(`Matches: ${candidates.slice(0, 6).join('  |  ')}`);
      }
      return;
    }

    // ? -> Inline contextual help without losing current input
    if (e.key === '?') {
      e.preventDefault();
      const helpLines = getContextualHelp(session.context);
      setInlineNotice(helpLines.join('\n'));
      return;
    }

    // Up / Down -> Command history
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (session.history.length === 0) return;
      const nextIdx =
        historyIndex === -1 ? session.history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(nextIdx);
      setInput(session.history[nextIdx]);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex === -1) return;
      if (historyIndex >= session.history.length - 1) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const nextIdx = historyIndex + 1;
        setHistoryIndex(nextIdx);
        setInput(session.history[nextIdx]);
      }
    }
  };

  const activeTask = simulation.tasks[simulation.activeTaskIndex];

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Terminal Output & Input Area */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="vrp-terminal-surface flex-1 min-h-[340px] max-h-[430px] overflow-y-auto lab-scroll bg-[#f8fbff] border border-sky-200 rounded-xl px-4 py-3 font-mono text-[12.5px] leading-relaxed cursor-text"
      >
        {session.lines.map((line) => {
          const colorClass =
            line.type === 'error'
              ? 'text-rose-600 font-medium'
              : line.type === 'success'
                ? 'text-emerald-700'
                : line.type === 'hint'
                  ? 'text-[#1a84f0]'
                  : line.type === 'command'
                    ? 'text-slate-900 font-semibold'
                    : line.type === 'info'
                      ? 'text-slate-600'
                      : 'text-slate-700';

          return (
            <pre
              key={line.id}
              className={`whitespace-pre-wrap break-words font-mono m-0 ${colorClass}`}
            >
              {line.text}
            </pre>
          );
        })}

        {/* Inline Tab / ? Help Box */}
        {inlineNotice && (
          <pre className="whitespace-pre-wrap break-words font-mono text-[11.5px] text-sky-800 bg-sky-100/70 border border-sky-200 rounded-lg px-2.5 py-1.5 my-1.5">
            {inlineNotice}
          </pre>
        )}

        {/* Active Prompt Input Row */}
        <form onSubmit={handleSubmit} className="flex items-center gap-1 mt-1">
          <span className="text-[#1a84f0] font-bold shrink-0">{prompt}</span>
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (inlineNotice) setInlineNotice(null);
            }}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            aria-label={`CLI input for ${activeSwitch}`}
            placeholder="Type VRP command (Tab to complete, ? for help)..."
            className="flex-1 bg-transparent border-none outline-none text-slate-900 font-mono text-[12.5px] placeholder:text-slate-400/75"
          />
        </form>
      </div>

      {/* Guided Mode Quick-Insert Command Suggestions */}
      {learningMode === 'guided' && activeTask && !activeTask.completed && (
        <div className="mt-2 px-3 py-2 rounded-xl bg-sky-50/90 border border-sky-200/80 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-sky-700 mr-1">Guided next commands:</span>
          {activeTask.hints.slice(0, 4).map((hint, idx) => {
            // Only offer direct insert for pure CLI commands (without annotations)
            const cleanCmd = hint.includes('->') || hint.includes(':') || hint.includes('(') ? null : hint;
            return cleanCmd ? (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setInput(cleanCmd);
                  inputRef.current?.focus();
                }}
                title="Click to insert into terminal"
                className="px-2 py-0.5 rounded-md bg-white border border-sky-300 hover:border-sky-500 hover:bg-sky-100 text-[11px] font-mono text-sky-800 transition-colors cursor-pointer"
              >
                {cleanCmd}
              </button>
            ) : (
              <span
                key={idx}
                className="px-2 py-0.5 rounded-md bg-white/80 border border-sky-200 text-[10.5px] font-mono text-slate-600"
              >
                {hint}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};
