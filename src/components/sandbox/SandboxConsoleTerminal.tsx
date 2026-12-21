import React, { useEffect, useRef, useState } from 'react';
import { Cable, PowerOff, Terminal, Trash2, Unplug } from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { isSwitchKind } from '../../engine/sandboxEngine';
import {
  getSandboxAutocomplete,
  getSandboxCliPrompt,
  getSandboxContextualHelp,
} from '../../engine/sandboxVrp';

/**
 * Physical Serial Console Terminal (9600 bps 8-N-1):
 * Strictly mirrors whatever Switch or Router the green Console cable is physically plugged into.
 */
export const SandboxConsoleTerminal: React.FC = () => {
  const {
    devices,
    consoleTargetDevice,
    consoleLines,
    plugConsoleToDevice,
    unplugConsole,
    runConsoleCommand,
    returnConsoleToUserView,
    clearConsoleScreen,
  } = useSandbox();

  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [inlineHelp, setInlineHelp] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const manageableDevices = devices.filter((d) => isSwitchKind(d.kind) || d.kind === 'router');

  useEffect(() => {
    setHistIdx(-1);
    setInlineHelp(null);
    if (consoleTargetDevice?.poweredOn) {
      inputRef.current?.focus();
    }
  }, [consoleTargetDevice?.id, consoleTargetDevice?.poweredOn]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [consoleLines.length, inlineHelp]);

  const prompt = consoleTargetDevice ? getSandboxCliPrompt(consoleTargetDevice) : '';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineHelp(null);
    runConsoleCommand(input);
    setInput('');
    setHistIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!consoleTargetDevice) return;

    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setInput('');
      setInlineHelp(null);
      returnConsoleToUserView();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const matches = getSandboxAutocomplete(input, consoleTargetDevice);
      if (matches.length === 1) {
        setInput(matches[0]);
        setInlineHelp(null);
      } else if (matches.length > 1) {
        let prefix = matches[0];
        for (const m of matches.slice(1)) {
          while (!m.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1);
        }
        if (prefix.length > input.length) setInput(prefix);
        setInlineHelp(`Matches: ${matches.slice(0, 6).join('  |  ')}`);
      }
      return;
    }

    if (e.key === '?') {
      e.preventDefault();
      setInlineHelp(getSandboxContextualHelp(consoleTargetDevice).join('\n'));
      return;
    }

    const history = consoleTargetDevice.cliHistory;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setInput(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      if (histIdx >= history.length - 1) {
        setHistIdx(-1);
        setInput('');
      } else {
        const next = histIdx + 1;
        setHistIdx(next);
        setInput(history[next]);
      }
    }
  };

  return (
    <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3.5 flex flex-col gap-2.5 h-full">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#7ec0f8]/70">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-[#1a84f0]" />
          <h2 className="text-sm font-bold text-[#1a84f0]">Physical Serial Console</h2>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold flex items-center gap-1 ${
              consoleTargetDevice && consoleTargetDevice.poweredOn
                ? 'bg-emerald-100 text-emerald-700'
                : consoleTargetDevice && !consoleTargetDevice.poweredOn
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                consoleTargetDevice?.poweredOn
                  ? 'bg-emerald-500'
                  : consoleTargetDevice
                    ? 'bg-amber-500'
                    : 'bg-slate-400'
              }`}
            />
            {consoleTargetDevice
              ? `${consoleTargetDevice.name} CONSOLE`
              : 'No Console Cable'}
          </span>

          <button
            type="button"
            onClick={clearConsoleScreen}
            title="Clear terminal screen"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Physical Console Cable Switcher Bar ("Move Console cable like physical hardware") */}
      <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2 flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-bold text-emerald-900 inline-flex items-center gap-1">
            <Cable className="w-3.5 h-3.5 text-emerald-600" />
            Move RS-232 Console Cable:
          </span>
          {consoleTargetDevice && (
            <button
              type="button"
              onClick={unplugConsole}
              className="text-rose-600 hover:text-rose-800 font-bold inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Unplug className="w-3 h-3" />
              Unplug
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {manageableDevices.length === 0 ? (
            <span className="text-[11px] text-slate-500">Add a Switch or Router to connect console.</span>
          ) : (
            manageableDevices.map((dev) => {
              const connected = consoleTargetDevice?.id === dev.id;
              return (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => plugConsoleToDevice(dev.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                    connected
                      ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                      : 'bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  {dev.name}
                  {!dev.poweredOn && ' (OFF)'}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Terminal Screen */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="vrp-terminal-surface flex-1 min-h-[340px] overflow-y-auto lab-scroll rounded-xl border border-sky-200 bg-[#f8fbff] px-3.5 py-3 font-mono text-[12px] leading-relaxed cursor-text"
      >
        {consoleLines.map((line) => {
          const cls =
            line.type === 'error'
              ? 'text-rose-600 font-medium'
              : line.type === 'success'
                ? 'text-emerald-700'
                : line.type === 'system'
                  ? 'text-emerald-700 font-bold'
                  : line.type === 'hint'
                    ? 'text-[#1a84f0]'
                    : line.type === 'command'
                      ? 'text-slate-900 font-semibold'
                      : 'text-slate-700';

          return (
            <pre key={line.id} className={`whitespace-pre-wrap break-words font-mono m-0 ${cls}`}>
              {line.text}
            </pre>
          );
        })}

        {inlineHelp && (
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-sky-800 bg-sky-100/75 border border-sky-200 rounded-lg px-2.5 py-1.5 my-1.5">
            {inlineHelp}
          </pre>
        )}

        {/* Active Prompt or Unplugged Warning */}
        {!consoleTargetDevice ? (
          <div className="mt-3 p-3 rounded-lg border border-dashed border-slate-300 bg-white text-slate-500 font-sans text-xs flex items-center gap-2">
            <Unplug className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              <strong>Console unplugged.</strong> Plug the green Console cable into any Switch or Router (above, on the Canvas, or in Physical Rack view) to access its VRP CLI.
            </span>
          </div>
        ) : !consoleTargetDevice.poweredOn ? (
          <div className="mt-3 p-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-sans text-xs flex items-center gap-2">
            <PowerOff className="w-4 h-4 shrink-0" />
            <span>
              <strong>{consoleTargetDevice.name}</strong> is powered OFF. Turn on its power switch to boot VRP.
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex items-center gap-1 mt-1">
            <span className="text-[#1a84f0] font-bold shrink-0">{prompt}</span>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (inlineHelp) setInlineHelp(null);
              }}
              onKeyDown={handleKeyDown}
              spellCheck={false}
              autoComplete="off"
              placeholder="Enter Huawei VRP command (Tab / ? / Ctrl+Z)..."
              className="flex-1 bg-transparent border-none outline-none text-slate-900 font-mono text-[12px] placeholder:text-slate-400"
            />
          </form>
        )}
      </div>

      {/* Footer Quick CLI Reference */}
      <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-3 py-2 text-[11px] text-slate-600 leading-snug">
        <strong className="text-slate-800">VRP Quick Commands:</strong>{' '}
        <code className="text-sky-700">sys</code> ·{' '}
        <code className="text-sky-700">int g0/0/x</code> ·{' '}
        <code className="text-sky-700">ip add</code> ·{' '}
        <code className="text-sky-700">ip route-static</code> ·{' '}
        <code className="text-sky-700">vlan batch</code> ·{' '}
        <code className="text-sky-700">dis lldp neighbor</code> ·{' '}
        <code className="text-sky-700">dis stp brief</code> ·{' '}
        <code className="text-sky-700">ping</code>
      </div>
    </section>
  );
};
