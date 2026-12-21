import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  createInitialCliSessions,
  createInitialSwitches,
  REQUIRED_LINKS,
  SWITCH_IDS,
} from '../data/labSpec';
import { evaluateNetwork, simulatePcPing } from '../engine/simulator';
import { executeVrpCommand, getCliPrompt } from '../engine/vrpCli';
import type {
  CableType,
  ConnectedCable,
  LabView,
  LearningMode,
  PcId,
  PersistedLabState,
  PingResultRecord,
  PortEndpoint,
  SimulationResult,
  StartMode,
  SwitchCliSession,
  SwitchConfig,
  SwitchId,
  ToastMessage,
} from '../types/lab';

const STORAGE_KEY = 'huawei-mstp-lacp-lab-v1';

interface LabContextValue {
  view: LabView;
  setView: (v: LabView) => void;
  cables: ConnectedCable[];
  selectedCableTool: CableType | null;
  setSelectedCableTool: (tool: CableType | null) => void;
  pendingPort: PortEndpoint | null;
  setPendingPort: (ep: PortEndpoint | null) => void;
  highlightedLinkId: string | null;
  setHighlightedLinkId: (id: string | null) => void;
  handlePortClick: (endpoint: PortEndpoint) => void;
  disconnectCable: (cableId: string) => void;
  autoWireAllCables: () => void;
  ethernetConnectedCount: number;
  consoleConnectedSwitch: SwitchId | null;

  switches: Record<SwitchId, SwitchConfig>;
  cliSessions: Record<SwitchId, SwitchCliSession>;
  activeSwitch: SwitchId;
  setActiveSwitch: (id: SwitchId) => void;
  learningMode: LearningMode;
  setLearningMode: (m: LearningMode) => void;
  startMode: StartMode;
  setStartMode: (m: StartMode) => void;

  runCliCommand: (command: string, targetSwitch?: SwitchId) => void;
  returnToUserView: (targetSwitch?: SwitchId) => void;

  pingRecords: PingResultRecord[];
  runPcPing: (source: PcId, targetIp: string) => PingResultRecord;

  simulation: SimulationResult;

  toasts: ToastMessage[];
  pushToast: (kind: ToastMessage['kind'], text: string) => void;
  dismissToast: (id: string) => void;

  saveProgress: () => void;
  exportSnapshot: (format: 'json' | 'txt') => void;
  resetLab: () => void;
  lastSavedAt: string | null;
}

const LabContext = createContext<LabContextValue | null>(null);

function loadPersistedState(): Partial<PersistedLabState> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedLabState;
    if (parsed && parsed.version === 1 && parsed.switches && parsed.cliSessions) {
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function endpointKey(ep: PortEndpoint): string {
  return `${ep.device}::${ep.port}`;
}

export const LabProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => loadPersistedState(), []);

  const [view, setView] = useState<LabView>(initial?.view ?? 'cabling');
  const [cables, setCables] = useState<ConnectedCable[]>(initial?.cables ?? []);
  const [selectedCableTool, setSelectedCableTool] = useState<CableType | null>('twisted-pair');
  const [pendingPort, setPendingPort] = useState<PortEndpoint | null>(null);
  const [highlightedLinkId, setHighlightedLinkId] = useState<string | null>(null);

  const [switches, setSwitches] = useState<Record<SwitchId, SwitchConfig>>(
    initial?.switches ?? createInitialSwitches
  );
  const [cliSessions, setCliSessions] = useState<Record<SwitchId, SwitchCliSession>>(
    initial?.cliSessions ?? createInitialCliSessions
  );
  const [activeSwitch, setActiveSwitch] = useState<SwitchId>(initial?.activeSwitch ?? 'Ae01');
  const [learningMode, setLearningMode] = useState<LearningMode>(initial?.learningMode ?? 'guided');
  const [startMode, setStartMode] = useState<StartMode>(initial?.startMode ?? 'full');
  const [pingRecords, setPingRecords] = useState<PingResultRecord[]>(initial?.pingRecords ?? []);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(initial?.savedAt ?? null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (kind: ToastMessage['kind'], text: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const simulation = useMemo(
    () => evaluateNetwork(switches, pingRecords),
    [switches, pingRecords]
  );

  const ethernetConnectedCount = useMemo(
    () => cables.filter((c) => c.cableType === 'twisted-pair').length,
    [cables]
  );

  const consoleCable = useMemo(
    () => cables.find((c) => c.cableType === 'console') ?? null,
    [cables]
  );

  const consoleConnectedSwitch: SwitchId | null = useMemo(() => {
    if (!consoleCable) return null;
    if (SWITCH_IDS.includes(consoleCable.from.device as SwitchId)) {
      return consoleCable.from.device as SwitchId;
    }
    if (SWITCH_IDS.includes(consoleCable.to.device as SwitchId)) {
      return consoleCable.to.device as SwitchId;
    }
    return null;
  }, [consoleCable]);

  const isPortOccupied = useCallback(
    (ep: PortEndpoint) => {
      const key = endpointKey(ep);
      return cables.some((c) => endpointKey(c.from) === key || endpointKey(c.to) === key);
    },
    [cables]
  );

  const handlePortClick = useCallback(
    (endpoint: PortEndpoint) => {
      if (!selectedCableTool) {
        pushToast('warning', 'Select a cable tool (Twisted pair or Console) from the left panel first.');
        return;
      }

      // Clicking the same pending port cancels selection
      if (pendingPort && endpointKey(pendingPort) === endpointKey(endpoint)) {
        setPendingPort(null);
        return;
      }

      // Check port occupancy
      if (isPortOccupied(endpoint)) {
        pushToast('warning', `${endpoint.device} ${endpoint.port} already has a cable connected.`);
        return;
      }

      // Validate first click compatibility with cable type
      if (!pendingPort) {
        if (selectedCableTool === 'console') {
          const validConsoleEnd =
            endpoint.device === 'Notebook' || endpoint.port === 'CONSOLE';
          if (!validConsoleEnd) {
            pushToast(
              'error',
              `Wrong port for Console cable: select a switch CONSOLE port or the Notebook console port (not ${endpoint.device} ${endpoint.port}).`
            );
            return;
          }
        } else {
          // Twisted pair cannot plug into CONSOLE, ETH, SFP, or Notebook
          if (endpoint.device === 'Notebook' || endpoint.port === 'CONSOLE') {
            pushToast(
              'error',
              `Wrong cable type: ${endpoint.device} ${endpoint.port} requires a Console cable, not Twisted pair.`
            );
            return;
          }
          if (endpoint.port.startsWith('SFP') || endpoint.port === 'ETH') {
            pushToast(
              'error',
              `Port ${endpoint.device} ${endpoint.port} is not used in this twisted-pair topology. Pick a GigabitEthernet (G0/0/1–24) or PC NIC port.`
            );
            return;
          }
        }
        setPendingPort(endpoint);
        return;
      }

      // Second click: validate pair
      const a = pendingPort;
      const b = endpoint;

      if (selectedCableTool === 'console') {
        const isValidConsolePair =
          (a.device === 'Notebook' && b.port === 'CONSOLE') ||
          (b.device === 'Notebook' && a.port === 'CONSOLE');

        if (!isValidConsolePair) {
          pushToast(
            'error',
            `Invalid Console connection (${a.device} ${a.port} ↔ ${b.device} ${b.port}). Connect the Notebook to any switch CONSOLE port.`
          );
          setPendingPort(null);
          return;
        }

        const targetSw = (a.port === 'CONSOLE' ? a.device : b.device) as SwitchId;
        // Replace any existing console cable
        setCables((prev) => [
          ...prev.filter((c) => c.cableType !== 'console'),
          {
            id: `cable-console-${Date.now()}`,
            from: a,
            to: b,
            cableType: 'console',
          },
        ]);
        setActiveSwitch(targetSw);
        setPendingPort(null);
        pushToast('success', `Console connected to ${targetSw} CONSOLE! Debug host is online.`);
        return;
      }

      // Twisted pair validation against REQUIRED_LINKS
      if (b.device === 'Notebook' || b.port === 'CONSOLE') {
        pushToast('error', 'Wrong cable type: Console ports require the green Console cable.');
        setPendingPort(null);
        return;
      }

      const matchedSpec = REQUIRED_LINKS.find(
        (spec) =>
          (endpointKey(spec.from) === endpointKey(a) && endpointKey(spec.to) === endpointKey(b)) ||
          (endpointKey(spec.from) === endpointKey(b) && endpointKey(spec.to) === endpointKey(a))
      );

      if (!matchedSpec) {
        pushToast(
          'error',
          `Incorrect link: ${a.device} ${a.port} ↔ ${b.device} ${b.port} does not match the required topology. Check Device Links L1–L10.`
        );
        setPendingPort(null);
        return;
      }

      setCables((prev) => [
        ...prev,
        {
          id: `cable-${matchedSpec.id}`,
          linkSpecId: matchedSpec.id,
          from: matchedSpec.from,
          to: matchedSpec.to,
          cableType: 'twisted-pair',
        },
      ]);
      setPendingPort(null);
      setHighlightedLinkId(null);
      pushToast(
        'success',
        `${matchedSpec.id} connected: ${matchedSpec.from.device} ${matchedSpec.from.port} ↔ ${matchedSpec.to.device} ${matchedSpec.to.port}`
      );
    },
    [selectedCableTool, pendingPort, isPortOccupied, pushToast]
  );

  const disconnectCable = useCallback(
    (cableId: string) => {
      setCables((prev) => prev.filter((c) => c.id !== cableId));
      pushToast('info', 'Cable disconnected.');
    },
    [pushToast]
  );

  const autoWireAllCables = useCallback(() => {
    const allEthernet: ConnectedCable[] = REQUIRED_LINKS.map((spec) => ({
      id: `cable-${spec.id}`,
      linkSpecId: spec.id,
      from: spec.from,
      to: spec.to,
      cableType: 'twisted-pair',
    }));
    const hasConsole = cables.some((c) => c.cableType === 'console');
    const consoleLink: ConnectedCable = hasConsole
      ? cables.find((c) => c.cableType === 'console')!
      : {
          id: `cable-console-${Date.now()}`,
          from: { device: 'Notebook', port: 'CONSOLE' },
          to: { device: 'Ae01', port: 'CONSOLE' },
          cableType: 'console',
        };
    setCables([...allEthernet, consoleLink]);
    setPendingPort(null);
    pushToast('success', 'All 10 Ethernet links and Console cable connected!');
  }, [cables, pushToast]);

  const runCliCommand = useCallback(
    (command: string, targetSwitch?: SwitchId) => {
      const swId = targetSwitch ?? activeSwitch;
      const currentSw = switches[swId];
      const session = cliSessions[swId];
      const prompt = getCliPrompt(currentSw, session.context);

      const res = executeVrpCommand(command, swId, switches, session.context);

      setSwitches((prev) => ({
        ...prev,
        [swId]: res.nextSwitch,
      }));

      setCliSessions((prev) => {
        const s = prev[swId];
        const ts = Date.now();
        const cmdLine = {
          id: `${swId}-cmd-${ts}-${Math.random().toString(36).slice(2, 5)}`,
          type: 'command' as const,
          text: `${prompt}${command}`,
        };
        const outLines = res.outputLines.map((l, idx) => ({
          ...l,
          id: `${swId}-out-${ts}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        }));
        const nextHistory =
          command.trim() && s.history[s.history.length - 1] !== command.trim()
            ? [...s.history.slice(-80), command.trim()]
            : s.history;

        return {
          ...prev,
          [swId]: {
            context: res.nextContext,
            history: nextHistory,
            lines: res.clearScreen ? [] : [...s.lines, cmdLine, ...outLines],
          },
        };
      });
    },
    [activeSwitch, switches, cliSessions]
  );

  const returnToUserView = useCallback(
    (targetSwitch?: SwitchId) => {
      const swId = targetSwitch ?? activeSwitch;
      const currentSw = switches[swId];
      const session = cliSessions[swId];
      if (session.context.view === 'user') return;
      const prompt = getCliPrompt(currentSw, session.context);
      setCliSessions((prev) => ({
        ...prev,
        [swId]: {
          ...prev[swId],
          context: { view: 'user' },
          lines: [
            ...prev[swId].lines,
            {
              id: `${swId}-ctrlz-${Date.now()}`,
              type: 'command',
              text: `${prompt}^Z`,
            },
          ],
        },
      }));
    },
    [activeSwitch, switches, cliSessions]
  );

  const runPcPing = useCallback(
    (source: PcId, targetIp: string): PingResultRecord => {
      const record = simulatePcPing(source, targetIp, switches, simulation);
      setPingRecords((prev) => [record, ...prev.slice(0, 39)]);
      return record;
    },
    [switches, simulation]
  );

  const saveProgress = useCallback(() => {
    const savedAt = new Date().toISOString();
    const payload: PersistedLabState = {
      version: 1,
      view,
      cables,
      switches,
      cliSessions,
      activeSwitch,
      learningMode,
      startMode,
      pingRecords,
      savedAt,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      setLastSavedAt(savedAt);
      pushToast('success', 'Lab progress saved to browser localStorage.');
    } catch {
      pushToast('error', 'Failed to save progress to localStorage.');
    }
  }, [view, cables, switches, cliSessions, activeSwitch, learningMode, startMode, pingRecords, pushToast]);

  const exportSnapshot = useCallback(
    (format: 'json' | 'txt') => {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      let content = '';
      let mime = 'application/json';
      let ext = 'json';

      if (format === 'json') {
        const snapshot = {
          lab: 'Virtual Simulation · MSTP + LACP (Huawei VRP)',
          exportedAt: new Date().toISOString(),
          summary: {
            cablingLinks: `${ethernetConnectedCount}/10`,
            consoleConnected: consoleConnectedSwitch ?? 'None',
            tasksCompleted: `${simulation.completedCount}/${simulation.totalTasks} (${simulation.progressPercent}%)`,
            connectivity: simulation.connectivity,
          },
          cables,
          switches,
          pingRecords,
        };
        content = JSON.stringify(snapshot, null, 2);
      } else {
        mime = 'text/plain';
        ext = 'txt';
        const lines: string[] = [
          '========================================================================',
          '  VIRTUAL SIMULATION · MSTP + LACP — LAB SNAPSHOT & CONFIG REPORT',
          `  Exported: ${new Date().toLocaleString()}`,
          '========================================================================',
          '',
          `Physical Cabling : ${ethernetConnectedCount}/10 Ethernet links, Console: ${consoleConnectedSwitch ?? 'Not connected'}`,
          `Task Progress    : ${simulation.completedCount}/${simulation.totalTasks} (${simulation.progressPercent}%)`,
          '',
          '--- Connectivity Checks ---',
          `  MSTP dual instance               : ${simulation.connectivity.mstpDualInstance ? 'PASS' : 'PENDING'}`,
          `  Eth-Trunk (LACP)                 : ${simulation.connectivity.ethTrunk ? 'PASS' : 'PENDING'}`,
          `  Finance department communication : ${simulation.connectivity.financeComm ? 'PASS' : 'PENDING'}`,
          `  Marketing department comm.       : ${simulation.connectivity.marketingComm ? 'PASS' : 'PENDING'}`,
          `  Department level 2 isolation     : ${simulation.connectivity.l2Isolation ? 'PASS' : 'PENDING'}`,
          '',
          '--- Task Checklist ---',
          ...simulation.tasks.map(
            (t) => `  [${t.completed ? 'X' : ' '}] Task ${t.id}: ${t.title} (${t.details})`
          ),
          '',
          '--- Switch Running Configurations ---',
        ];
        for (const id of SWITCH_IDS) {
          const sw = switches[id];
          const res = executeVrpCommand('display current-configuration', id, switches, { view: 'user' });
          lines.push(`\n========== ${sw.sysname} (${id}) ==========`);
          lines.push(res.outputLines.map((o) => o.text).join('\n'));
        }
        content = lines.join('\n');
      }

      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mstp-lacp-snapshot-${timestamp}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast('success', `Exported lab snapshot (.${ext}).`);
    },
    [cables, switches, pingRecords, simulation, ethernetConnectedCount, consoleConnectedSwitch, pushToast]
  );

  const resetLab = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setCables([]);
    setPendingPort(null);
    setHighlightedLinkId(null);
    setSwitches(createInitialSwitches());
    setCliSessions(createInitialCliSessions());
    setActiveSwitch('Ae01');
    setPingRecords([]);
    setLastSavedAt(null);
    pushToast('info', 'Lab cabling and all switch CLI configurations have been reset.');
  }, [pushToast]);

  const value: LabContextValue = {
    view,
    setView,
    cables,
    selectedCableTool,
    setSelectedCableTool,
    pendingPort,
    setPendingPort,
    highlightedLinkId,
    setHighlightedLinkId,
    handlePortClick,
    disconnectCable,
    autoWireAllCables,
    ethernetConnectedCount,
    consoleConnectedSwitch,
    switches,
    cliSessions,
    activeSwitch,
    setActiveSwitch,
    learningMode,
    setLearningMode,
    startMode,
    setStartMode,
    runCliCommand,
    returnToUserView,
    pingRecords,
    runPcPing,
    simulation,
    toasts,
    pushToast,
    dismissToast,
    saveProgress,
    exportSnapshot,
    resetLab,
    lastSavedAt,
  };

  return <LabContext.Provider value={value}>{children}</LabContext.Provider>;
};

export function useLab(): LabContextValue {
  const ctx = useContext(LabContext);
  if (!ctx) throw new Error('useLab must be used inside LabProvider');
  return ctx;
}
