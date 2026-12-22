import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileBarChart2,
  Globe,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  createFinalLabTopology,
  evaluateFinalLab,
  FINAL_LAB_MANAGED_IDS,
  type FinalLabManagedId,
} from '../../data/finalLabSpec';
import { evaluateSandboxTopology, requestDhcpLease, simulateSandboxPing } from '../../engine/sandboxEngine';
import { executeSandboxVrpCommand, formatSandboxCurrentConfig, getSandboxCliPrompt } from '../../engine/sandboxVrp';
import type { SandboxDevice, SandboxLink, SandboxTerminalLine } from '../../types/sandbox';
import { ModalDialog } from '../ModalDialog';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { FinalLabTopologyCanvas } from './FinalLabTopologyCanvas';

const FINAL_LAB_STORAGE_KEY = 'huawei-final-lab-v2';

interface FinalLabViewProps {
  onSwitchToSandbox: () => void;
}

function loadInitialFinalLab(): {
  devices: SandboxDevice[];
  links: SandboxLink[];
  logs: Record<FinalLabManagedId, SandboxTerminalLine[]>;
} {
  try {
    const raw = localStorage.getItem(FINAL_LAB_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.devices) && Array.isArray(parsed.links) && parsed.logs) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  const fresh = createFinalLabTopology();
  const logs = {} as Record<FinalLabManagedId, SandboxTerminalLine[]>;
  for (const id of FINAL_LAB_MANAGED_IDS) {
    logs[id] = [{ id: `${id}-init`, type: 'info', text: `Консоль подключена к ${id}.` }];
  }
  return { devices: fresh.devices, links: fresh.links, logs };
}

export const FinalLabView: React.FC<FinalLabViewProps> = ({ onSwitchToSandbox }) => {
  const initial = useMemo(() => loadInitialFinalLab(), []);
  const [devices, setDevices] = useState<SandboxDevice[]>(initial.devices);
  const [links, setLinks] = useState<SandboxLink[]>(initial.links);
  const [logs, setLogs] = useState<Record<FinalLabManagedId, SandboxTerminalLine[]>>(initial.logs);
  const [activeId, setActiveId] = useState<FinalLabManagedId>('D1');

  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showCliPanel, setShowCliPanel] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // Modals
  const [tasksOpen, setTasksOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [reportTab, setReportTab] = useState<FinalLabManagedId>('D1');
  const [hostModalId, setHostModalId] = useState<string | null>(null);
  const [hostCmd, setHostCmd] = useState('');
  const [hostCliLog, setHostCliLog] = useState<string[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => evaluateFinalLab(devices, links), [devices, links]);
  const activeDev = devices.find((d) => d.id === activeId)!;
  const activeLines = logs[activeId] || [];

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    setHistIdx(-1);
    inputRef.current?.focus();
  }, [activeId]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [activeLines.length]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      setShowCliPanel((v) => !v);
    }
  };

  const handleRunCli = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = input;
    setInput('');
    setHistIdx(-1);

    const prompt = getSandboxCliPrompt(activeDev);
    const res = executeSandboxVrpCommand(cmd, activeId, devices, links);
    const trimmed = cmd.trim();
    if (trimmed && res.nextDevice.cliHistory[res.nextDevice.cliHistory.length - 1] !== trimmed) {
      res.nextDevice.cliHistory = [...res.nextDevice.cliHistory.slice(-80), trimmed];
    }

    const nextDevices = devices.map((d) => (d.id === activeId ? res.nextDevice : d));
    setDevices(nextDevices);

    const ts = Date.now();
    setLogs((prev) => ({
      ...prev,
      [activeId]: res.clearScreen
        ? []
        : [
            ...(prev[activeId] || []),
            { id: `c-${ts}`, type: 'command', text: `${prompt}${cmd}` },
            ...res.outputLines.map((o, i) => ({ ...o, id: `o-${ts}-${i}` })),
          ],
    }));
  };

  const handleCliKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setInput('');
      if (activeDev.cliContext.view !== 'user') {
        const prompt = getSandboxCliPrompt(activeDev);
        setDevices((prev) => prev.map((d) => (d.id === activeId ? { ...d, cliContext: { view: 'user' } } : d)));
        setLogs((prev) => ({
          ...prev,
          [activeId]: [...(prev[activeId] || []), { id: `cz-${Date.now()}`, type: 'command', text: `${prompt}^Z` }],
        }));
      }
      return;
    }
    const hist = activeDev.cliHistory;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (hist.length === 0) return;
      const next = histIdx === -1 ? hist.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setInput(hist[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      if (histIdx >= hist.length - 1) {
        setHistIdx(-1);
        setInput('');
      } else {
        const next = histIdx + 1;
        setHistIdx(next);
        setInput(hist[next]);
      }
    }
  };

  const handleSave = () => {
    localStorage.setItem(FINAL_LAB_STORAGE_KEY, JSON.stringify({ devices, links, logs }));
    notify('Прогресс Final Laboratory #2 сохранён в браузере.');
  };

  const handleExport = () => {
    const lines = [
      '=== FINAL LABORATORY #2 (Huawei Datacom eNSP) — SNAPSHOT ===',
      `Прогресс: ${summary.percent}% (${summary.completedCount}/${summary.totalCount})`,
      '',
      ...summary.tasks.map((t) => `[${t.completed ? 'X' : ' '}] ${t.id}. ${t.title} (${t.detail})`),
      '',
      ...FINAL_LAB_MANAGED_IDS.map((id) => {
        const d = devices.find((x) => x.id === id)!;
        return `\n===== ${d.name} =====\n${formatSandboxCurrentConfig(d)}`;
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `final-laboratory-snapshot.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify('Снимок лабораторной скачан (.txt).');
  };

  const handleReset = () => {
    localStorage.removeItem(FINAL_LAB_STORAGE_KEY);
    const fresh = createFinalLabTopology();
    const freshLogs = {} as Record<FinalLabManagedId, SandboxTerminalLine[]>;
    for (const id of FINAL_LAB_MANAGED_IDS) {
      freshLogs[id] = [{ id: `${id}-init`, type: 'info', text: `Консоль подключена к ${id}.` }];
    }
    setDevices(fresh.devices);
    setLinks(fresh.links);
    setLogs(freshLogs);
    setResetOpen(false);
    notify('Все устройства Final Laboratory #2 сброшены.');
  };

  // Host Ping / DHCP modal handlers
  const hostDev = hostModalId ? devices.find((d) => d.id === hostModalId) ?? null : null;

  const openHostModal = (id: string) => {
    setHostModalId(id);
    const d = devices.find((x) => x.id === id);
    setHostCliLog([`${d?.name || id} Host Terminal`, 'Команды: ipconfig, ipconfig /renew, ping <ip>, clear']);
    setHostCmd('');
  };

  const runHostCommand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostDev) return;
    const raw = hostCmd.trim();
    setHostCmd('');
    if (!raw) return;
    const parts = raw.split(/\s+/);
    const c = parts[0].toLowerCase();

    if (c === 'clear' || c === 'cls') {
      setHostCliLog([]);
      return;
    }
    if (c === 'ipconfig') {
      if ((parts[1] || '').toLowerCase() === '/renew') {
        const evalRes = evaluateSandboxTopology(devices, links);
        const { result, updatedDevices } = requestDhcpLease(hostDev.id, devices, links, evalRes);
        if (result.success) setDevices(updatedDevices);
        setHostCliLog((p) => [
          ...p,
          `${hostDev.name}> ${raw}`,
          result.success
            ? `DHCP OK: IP ${result.assignedIp}/${result.prefixLen}, GW ${result.gateway}${result.dns ? `, DNS ${result.dns}` : ''} (${result.reason})`
            : `DHCP Failed: ${result.reason}`,
        ]);
        return;
      }
      setHostCliLog((p) => [
        ...p,
        `${hostDev.name}> ${raw}`,
        `  IPv4 Address    : ${hostDev.pcConfig?.ip || '(не назначен — выполните ipconfig /renew)'}`,
        `  Subnet Mask     : ${hostDev.pcConfig?.mask || '255.255.255.0'}`,
        `  Default Gateway : ${hostDev.pcConfig?.gateway || '—'}`,
        ...(hostDev.pcConfig?.dns ? [`  DNS Server      : ${hostDev.pcConfig.dns}`] : []),
      ]);
      return;
    }
    if (c === 'ping' && parts[1]) {
      const target =
        parts[1].toLowerCase() === 'google.com'
          ? '8.8.8.8'
          : parts[1].toLowerCase() === 'lab.local'
            ? '172.16.128.80'
            : parts[1];
      const evalRes = evaluateSandboxTopology(devices, links);
      const res = simulateSandboxPing(hostDev.id, target, devices, links, evalRes);
      setHostCliLog((p) => [
        ...p,
        `${hostDev.name}> ${raw}`,
        res.success
          ? `Reply from ${target}: bytes=32 time=${res.rttMs[0]}ms TTL=${res.ttl} (4/4 OK)\n[Path] ${res.hops.join(' → ')} — ${res.reason}`
          : `Request timed out. (0/4)\n[Reason] ${res.reason}`,
      ]);
      return;
    }
    setHostCliLog((p) => [...p, `${hostDev.name}> ${raw}`, 'Неизвестная команда. Доступно: ipconfig, ipconfig /renew, ping <ip>, clear']);
  };

  return (
    <div className="w-full min-h-screen xl:h-screen xl:overflow-hidden flex flex-col px-3.5 py-2.5">
      {/* Top Bar */}
      <header className="app-header-bar flex flex-wrap items-center justify-between gap-2 mb-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSwitchToSandbox}
            className="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            eNSP Free Sandbox
          </button>
          <ThemeSwitcher />
        </div>

        <div className="theme-pill bg-white px-6 py-1.5 rounded-full border border-sky-200 shadow-sm flex items-center gap-2 text-sm sm:text-base font-extrabold">
          <span className="text-slate-800">Virtual Simulation ·</span>
          <span className="text-[#1a84f0]">Final Laboratory #2 (Huawei Datacom)</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCliPanel((v) => !v)}
            title={showCliPanel ? 'Развернуть топологию шире (скрыть CLI)' : 'Показать CLI'}
            className="theme-btn-subtle px-2.5 py-1.5 rounded-full bg-white border border-sky-300 hover:bg-sky-50 text-[#1a84f0] text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
          >
            {showCliPanel ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{showCliPanel ? 'Скрыть CLI' : 'Показать CLI'}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="px-3 py-1.5 rounded-full bg-[#1a84f0] hover:bg-[#0f6cd0] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{isFullscreen ? 'Выйти из полного экрана' : 'Полный экран'}</span>
          </button>
        </div>
      </header>

      {toast && (
        <div className="mb-2 px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-semibold shrink-0">
          {toast}
        </div>
      )}

      {/* Main 2-Column Layout (exact Training Lab layout!) */}
      <main
        className={`flex-1 min-h-0 grid grid-cols-1 ${
          showCliPanel ? 'xl:grid-cols-[minmax(520px,54%)_1fr]' : 'xl:grid-cols-1'
        } gap-3.5 items-stretch`}
      >
        {/* LEFT CARD: Pan/Zoom Final Lab Topology + Bottom Task Progress & Connectivity Check */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3.5 flex flex-col gap-3 min-h-0 min-w-0">
          <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#7ec0f8]/70 shrink-0">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#1a84f0]" />
              <h2 className="text-sm font-bold text-[#1a84f0]">Топология сети и состояние портов</h2>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Final Lab #2 · VLAN · LACP · MSTP · VRRP · OSPF · DHCP · NAT · SSH · WLAN
            </span>
          </div>

          <FinalLabTopologyCanvas
            devices={devices}
            links={links}
            activeDeviceId={activeId}
            summary={summary}
            onSelectDevice={(id) => setActiveId(id)}
            onOpenHostModal={openHostModal}
          />

          {/* Bottom 2 Cards: Task Progress (%) + Checks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3 flex flex-col justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#1a84f0] mb-1.5">Ход выполнения задачи</h3>
                <button
                  type="button"
                  onClick={() => setTasksOpen(true)}
                  className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#1e8df5] to-[#1275dc] hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <span>Нажмите, чтобы просмотреть список задач</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div>
                <div className="w-full h-2 rounded-full bg-sky-100 overflow-hidden mb-1">
                  <div
                    className="h-full bg-gradient-to-r from-[#1a84f0] to-emerald-500 transition-all duration-300"
                    style={{ width: `${summary.percent}%` }}
                  />
                </div>
                <div className="text-xs text-slate-600 font-medium">
                  Завершено <strong className="text-slate-900">{summary.percent}%</strong> ·{' '}
                  <span className="font-mono font-bold text-slate-700">
                    {summary.completedCount}/{summary.totalCount}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3">
              <h3 className="text-xs font-bold text-[#1a84f0] mb-1.5">Проверка подключения</h3>
              <ul className="space-y-1 text-[11.5px] max-h-[104px] overflow-y-auto lab-scroll pr-1">
                {summary.checks.map((c) => (
                  <li key={c.key} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 truncate">{c.label}</span>
                    {c.passed ? (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px] shrink-0">
                        <CheckCircle2 className="w-3 h-3" /> Pass
                      </span>
                    ) : (
                      <span className="text-slate-400 font-mono text-xs shrink-0">—</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* RIGHT CARD: CLI Configuration (Strictly NO HINTS) */}
        {showCliPanel && (
          <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3.5 flex flex-col gap-3 min-h-0 min-w-0">
            <div className="flex items-center justify-between pb-2 border-b-2 border-[#7ec0f8]/70 shrink-0">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#1a84f0]" />
                <h2 className="text-sm font-bold text-[#1a84f0]">Конфигурация CLI</h2>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-extrabold">
                Режим экзамена · Без подсказок
              </span>
            </div>

            {/* 8 Managed Device Tabs */}
            <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-2 grid grid-cols-4 gap-1.5 shrink-0">
              {FINAL_LAB_MANAGED_IDS.map((id) => {
                const active = activeId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveId(id)}
                    className={`py-1.5 px-2 rounded-full text-xs font-extrabold border transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1a84f0] border-[#1a84f0] text-white shadow-sm'
                        : 'bg-white border-sky-300 text-[#1a84f0] hover:bg-sky-50'
                    }`}
                  >
                    {id}
                  </button>
                );
              })}
            </div>

            {/* Pure Black No-Hints VRP Terminal */}
            <div
              ref={scrollRef}
              onClick={() => inputRef.current?.focus()}
              className="flex-1 min-h-[260px] overflow-y-auto lab-scroll rounded-xl border border-slate-700 bg-[#0b0d0e] px-4 py-3 font-mono text-[12.5px] leading-relaxed text-slate-100 cursor-text"
            >
              {activeLines.map((line) => {
                const cls =
                  line.type === 'error'
                    ? 'text-rose-400'
                    : line.type === 'success'
                      ? 'text-emerald-400'
                      : line.type === 'command'
                        ? 'text-white font-semibold'
                        : 'text-slate-200';
                return (
                  <pre key={line.id} className={`whitespace-pre-wrap break-words font-mono m-0 ${cls}`}>
                    {line.text}
                  </pre>
                );
              })}

              <form onSubmit={handleRunCli} className="flex items-center gap-1 mt-1">
                <span className="text-emerald-400 font-bold shrink-0">{getSandboxCliPrompt(activeDev)}</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleCliKeyDown}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={`CLI input for ${activeId}`}
                  className="flex-1 bg-transparent border-none outline-none text-white font-mono text-[12.5px]"
                />
              </form>
            </div>

            {/* Scenario Description Box (No CLI hints) */}
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/40 px-3.5 py-2.5 text-xs leading-relaxed shrink-0">
              <p className="text-slate-700">
                <strong>Задачи сценария (Final Lab #2):</strong> Настройте VLAN 111/112/50, LACP Eth-Trunk 1 (D1↔D2), MSTP HQ1, VRRP (.254), Single-Area OSPF Area 0, DHCP Server (172.16.128.67) + DHCP Relay, NAT Easy IP на EdgeR1, удалённый доступ MGMT VLAN 50 (SSH/Telnet) и WLAN AC1 (VLAN 43/100/200).
              </p>
            </div>

            {/* Bottom 5 Action Buttons (No Tips) */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTasksOpen(true)}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
              >
                <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Задачи</span>
              </button>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
              >
                <FileBarChart2 className="w-3.5 h-3.5 shrink-0" />
                <span>Отчёт</span>
              </button>
              <button
                type="button"
                onClick={handleExport}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Экспорт</span>
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 shrink-0" />
                <span>Сохранить</span>
              </button>
              <button
                type="button"
                onClick={() => setResetOpen(true)}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Сбросить</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Tasks Modal (NO CLI hints) */}
      <ModalDialog
        open={tasksOpen}
        onClose={() => setTasksOpen(false)}
        title={`Задачи Final Laboratory #2 (${summary.percent}% · ${summary.completedCount}/${summary.totalCount})`}
        subtitle="Сценарий Kaiyrkhan/Huawei-Datacom_eNSP · Режим без подсказок"
        maxWidthClass="max-w-3xl"
      >
        <div className="flex flex-col gap-2 text-xs">
          {summary.tasks.map((t) => (
            <div
              key={t.id}
              className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${
                t.completed ? 'bg-emerald-50/70 border-emerald-200' : 'bg-white border-sky-200'
              }`}
            >
              <div className="flex items-start gap-2">
                {t.completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-bold text-slate-800">
                    {t.id}. {t.title}
                  </div>
                  <p className="text-slate-600 mt-0.5">{t.description}</p>
                  <div className="font-mono text-[11px] text-slate-500 mt-0.5">{t.detail}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1 shrink-0">
                {t.targetDevices.map((dev) => (
                  <button
                    key={dev}
                    type="button"
                    onClick={() => {
                      setActiveId(dev as FinalLabManagedId);
                      setTasksOpen(false);
                    }}
                    className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 hover:bg-[#1a84f0] hover:text-white font-bold text-[10.5px] cursor-pointer"
                  >
                    {dev}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </ModalDialog>

      {/* Review Report Modal */}
      <ModalDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={`Отчёт о проверке — Final Laboratory #2 (${summary.percent}%)`}
        subtitle="Сводка проверки всех 10 разделов и конфигурации устройств"
        maxWidthClass="max-w-4xl"
      >
        <div className="flex flex-col gap-3 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {summary.checks.map((c) => (
              <div
                key={c.key}
                className={`p-2 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-1 ${
                  c.passed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <span className="truncate">{c.label}</span>
                <span>{c.passed ? '✓' : '—'}</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-sky-200 overflow-hidden">
            <div className="px-3 py-2 bg-sky-50 border-b border-sky-200 flex flex-wrap gap-1">
              {FINAL_LAB_MANAGED_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setReportTab(id)}
                  className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                    reportTab === id ? 'bg-[#1a84f0] text-white' : 'bg-white border border-sky-200 text-slate-700'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>
            <pre className="p-3 bg-slate-900 text-emerald-200 font-mono text-[11px] max-h-64 overflow-y-auto lab-scroll m-0">
              {formatSandboxCurrentConfig(devices.find((d) => d.id === reportTab)!)}
            </pre>
          </div>
        </div>
      </ModalDialog>

      {/* Host Ping / DHCP Terminal Modal */}
      <ModalDialog
        open={Boolean(hostDev)}
        onClose={() => setHostModalId(null)}
        title={hostDev ? `${hostDev.name} — Консоль хоста (Ping / DHCP)` : 'Host'}
        subtitle={
          hostDev?.pcConfig?.ip
            ? `IP: ${hostDev.pcConfig.ip}/${hostDev.pcConfig.prefixLen} · GW: ${hostDev.pcConfig.gateway || '—'}${hostDev.pcConfig.dns ? ` · DNS: ${hostDev.pcConfig.dns}` : ''}`
            : 'DHCP Client (выполните ipconfig /renew или нажмите Получить IP по DHCP)'
        }
        maxWidthClass="max-w-xl"
      >
        {hostDev && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-slate-700">
                IP: <strong>{hostDev.pcConfig?.ip || '(не назначен)'}</strong> · GW:{' '}
                <strong>{hostDev.pcConfig?.gateway || '—'}</strong>
              </div>
              {hostDev.pcConfig?.mode === 'dhcp' && (
                <button
                  type="button"
                  onClick={() => {
                    const evalRes = evaluateSandboxTopology(devices, links);
                    const { result, updatedDevices } = requestDhcpLease(hostDev.id, devices, links, evalRes);
                    if (result.success) setDevices(updatedDevices);
                    setHostCliLog((p) => [
                      ...p,
                      `${hostDev.name}> ipconfig /renew`,
                      result.success
                        ? `DHCP OK: ${result.assignedIp}/${result.prefixLen}, GW ${result.gateway} (${result.reason})`
                        : `DHCP Failed: ${result.reason}`,
                    ]);
                  }}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Получить IP по DHCP
                </button>
              )}
            </div>

            <div className="h-56 overflow-y-auto lab-scroll rounded-xl bg-slate-900 text-emerald-300 p-3 font-mono text-xs leading-relaxed">
              {hostCliLog.map((l, i) => (
                <pre key={i} className="whitespace-pre-wrap break-words font-mono m-0">
                  {l}
                </pre>
              ))}
              <form onSubmit={runHostCommand} className="flex items-center gap-1.5 mt-1">
                <span className="text-sky-400 font-bold shrink-0">{hostDev.name}&gt;</span>
                <input
                  type="text"
                  value={hostCmd}
                  onChange={(e) => setHostCmd(e.target.value)}
                  autoFocus
                  spellCheck={false}
                  className="flex-1 bg-transparent border-none outline-none text-white font-mono text-xs"
                />
              </form>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Reset Confirmation */}
      <ModalDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Сбросить Final Laboratory #2?"
        subtitle="Все настройки 8 устройств (A1, A2, D1, D2, C1, EdgeR1, DHCP, AC1) будут сброшены."
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" autoFocus onClick={() => setResetOpen(false)} className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer">
              Отмена
            </button>
            <button type="button" onClick={handleReset} className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer">
              Сбросить всё
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-600">Вы уверены, что хотите очистить все конфигурации?</p>
      </ModalDialog>
    </div>
  );
};
