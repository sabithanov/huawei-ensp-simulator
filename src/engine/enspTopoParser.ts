import { createSandboxDevice } from '../context/SandboxContext';
import type {
  SandboxDevice,
  SandboxDeviceKind,
  SandboxLink,
  SandboxTerminalLine,
} from '../types/sandbox';
import { executeSandboxVrpCommand } from './sandboxVrp';

export interface EnspImportResult {
  ok: boolean;
  devices: SandboxDevice[];
  links: SandboxLink[];
  consoleLines: SandboxTerminalLine[];
  summary: string;
  warnings: string[];
}

function classifyEnspModel(modelRaw: string, nameRaw: string): SandboxDeviceKind {
  const m = `${modelRaw} ${nameRaw}`.toLowerCase();
  if (m.includes('notebook') || m.includes('console')) return 'notebook';
  if (
    m.includes('pc') ||
    m.includes('client') ||
    m.includes('server') ||
    m.includes('sta') ||
    m.includes('host') ||
    m.includes('mcs') ||
    m.includes('cloud')
  ) {
    return 'pc';
  }
  if (
    m.includes('ar') ||
    m.includes('router') ||
    m.includes('ne40') ||
    m.includes('ne20') ||
    m.includes('usg') ||
    m.includes('fw') ||
    /^r\d+/i.test(nameRaw.trim())
  ) {
    return 'router';
  }
  if (
    m.includes('s5700') ||
    m.includes('s5720') ||
    m.includes('s5735') ||
    m.includes('s6700') ||
    m.includes('ce') ||
    m.includes('core') ||
    /^ad\d+/i.test(nameRaw.trim())
  ) {
    return 'core-switch';
  }
  return 'access-switch';
}

function normalizeEnspPortName(
  dev: SandboxDevice,
  rawName: string | null | undefined,
  rawIndex: string | null | undefined
): string {
  if (dev.kind === 'pc') return 'NIC';
  if (dev.kind === 'notebook') return 'CONSOLE';

  const name = (rawName || '').trim();
  if (/console|com/i.test(name)) return 'CONSOLE';

  // Extract trailing X/Y/Z or port number from e.g. "GigabitEthernet0/0/1", "Ethernet0/0/2", "GE0/0/0", "MEth0/0/1"
  const tripleMatch = name.match(/(\d+)\/(\d+)\/(\d+)/);
  if (tripleMatch) {
    const portNum = Number(tripleMatch[3]);
    if (dev.kind === 'router') {
      const clamped = Math.max(0, Math.min(dev.portCount - 1, portNum));
      return `G0/0/${clamped}`;
    } else {
      // Switches in our sim use G0/0/1..24 (if eNSP gave 0/0/0, shift to 1)
      const clamped = Math.max(1, Math.min(dev.portCount, portNum === 0 ? 1 : portNum));
      return `G0/0/${clamped}`;
    }
  }

  // Fallback to numeric index if interface name wasn't present
  const idxNum = Number(rawIndex);
  if (!Number.isNaN(idxNum)) {
    if (dev.kind === 'router') {
      return `G0/0/${Math.max(0, Math.min(dev.portCount - 1, idxNum))}`;
    }
    return `G0/0/${Math.max(1, Math.min(dev.portCount, idxNum + 1))}`;
  }

  return dev.kind === 'router' ? 'G0/0/0' : 'G0/0/1';
}

function findNextFreePort(dev: SandboxDevice, preferred: string, links: SandboxLink[]): string {
  if (dev.kind === 'pc') return 'NIC';
  if (dev.kind === 'notebook') return 'CONSOLE';

  const isBusy = (p: string) =>
    links.some(
      (l) =>
        l.cableType === 'copper' &&
        ((l.from.deviceId === dev.id && l.from.port === p) ||
          (l.to.deviceId === dev.id && l.to.port === p))
    );

  if (!isBusy(preferred)) return preferred;

  const start = dev.kind === 'router' ? 0 : 1;
  const end = dev.kind === 'router' ? dev.portCount - 1 : dev.portCount;
  for (let i = start; i <= end; i++) {
    const candidate = `G0/0/${i}`;
    if (!isBusy(candidate)) return candidate;
  }
  return preferred;
}

function getAttr(el: Element, names: string[]): string | null {
  for (const n of names) {
    const v = el.getAttribute(n);
    if (v !== null && v.trim() !== '') return v.trim();
  }
  // Case-insensitive attribute fallback
  for (const attr of Array.from(el.attributes)) {
    if (names.some((n) => n.toLowerCase() === attr.name.toLowerCase()) && attr.value.trim() !== '') {
      return attr.value.trim();
    }
  }
  return null;
}

function maskToPrefix(mask: string): number {
  const parts = mask.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return 24;
  const bits = parts.map((n) => n.toString(2).padStart(8, '0')).join('');
  if (!/^1*0*$/.test(bits)) return 24;
  return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
}

/**
 * Parses a Huawei eNSP `.topo` XML file (supports eNSP v1.2, v1.3, and generic <topo>/<devices>/<lines> XML).
 */
export function parseEnspTopoXml(xmlText: string): EnspImportResult {
  const warnings: string[] = [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    return {
      ok: false,
      devices: [],
      links: [],
      consoleLines: [],
      summary: 'Invalid XML / .topo file format.',
      warnings: [parseErr.textContent || 'XML parse error'],
    };
  }

  // Locate device nodes (<dev>, <device>, <node>)
  const devNodes = Array.from(doc.querySelectorAll('devices > dev, devices > device, topo > dev, dev, device')).filter(
    (el, idx, arr) => arr.indexOf(el) === idx && (getAttr(el, ['id', 'dev_id', 'uuid', 'name']) !== null)
  );

  if (devNodes.length === 0) {
    return {
      ok: false,
      devices: [],
      links: [],
      consoleLines: [],
      summary: 'No <dev> devices found in .topo XML file.',
      warnings: [],
    };
  }

  const rawCoords: { el: Element; x: number; y: number }[] = devNodes.map((el, idx) => {
    const xVal = Number(getAttr(el, ['cx', 'x', 'posX', 'left']) ?? 150 + (idx % 5) * 140);
    const yVal = Number(getAttr(el, ['cy', 'y', 'posY', 'top']) ?? 120 + Math.floor(idx / 5) * 140);
    return {
      el,
      x: Number.isFinite(xVal) ? xVal : 150 + (idx % 5) * 140,
      y: Number.isFinite(yVal) ? yVal : 120 + Math.floor(idx / 5) * 140,
    };
  });

  // Normalize coordinates so eNSP topologies with negative/huge offsets fit nicely starting near (110, 90)
  const minX = Math.min(...rawCoords.map((c) => c.x));
  const minY = Math.min(...rawCoords.map((c) => c.y));
  const maxX = Math.max(...rawCoords.map((c) => c.x));
  const maxY = Math.max(...rawCoords.map((c) => c.y));
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = spanX > 1600 || spanY > 1100 ? Math.min(1200 / spanX, 750 / spanY) : 1;

  const devices: SandboxDevice[] = [];
  const externalIdMap = new Map<string, SandboxDevice>();
  const interfaceIndexNameMap = new Map<string, Map<string, string>>(); // externalDevId -> (index -> name)

  rawCoords.forEach(({ el, x, y }, idx) => {
    const extId = getAttr(el, ['id', 'dev_id', 'uuid']) || `ensp-dev-${idx}`;
    const name = getAttr(el, ['name', 'sysname', 'hostname', 'label']) || `Device${idx + 1}`;
    const model = getAttr(el, ['model', 'dev_type', 'type', 'category']) || '';

    const kind = classifyEnspModel(model, name);
    const normX = Math.round(110 + (x - minX) * scale);
    const normY = Math.round(90 + (y - minY) * scale);

    const dev = createSandboxDevice(kind, devices, normX, normY, name);

    // Extract PC IPv4 settings if present in eNSP XML
    if (dev.kind === 'pc') {
      const ip = getAttr(el, ['ip', 'ip_addr', 'ipAddress']) || el.querySelector('ip, ipv4')?.textContent?.trim();
      const mask = getAttr(el, ['mask', 'netmask', 'subnetMask']) || el.querySelector('mask, netmask')?.textContent?.trim();
      const gw = getAttr(el, ['gw', 'gateway', 'defaultGateway']) || el.querySelector('gateway, gw')?.textContent?.trim();
      const dhcp = getAttr(el, ['dhcp', 'useDhcp']);
      if (ip || dhcp === '1' || dhcp === 'true') {
        dev.pcConfig = {
          mode: dhcp === '1' || dhcp === 'true' ? 'dhcp' : 'static',
          ip: ip || '',
          mask: mask || '255.255.255.0',
          prefixLen: mask ? maskToPrefix(mask) : 24,
          gateway: gw || '',
        };
      }
    }

    // Collect nested <interface> definitions (maps eNSP interface index -> name)
    const ifMap = new Map<string, string>();
    el.querySelectorAll('interface').forEach((ifEl, ifIdx) => {
      const idxKey = getAttr(ifEl, ['index', 'id', 'portIndex']) ?? String(ifIdx);
      const szName = getAttr(ifEl, ['szName', 'name', 'if_name', 'portName']);
      if (szName) ifMap.set(idxKey, szName);
    });
    interfaceIndexNameMap.set(extId, ifMap);

    devices.push(dev);
    externalIdMap.set(extId, dev);
    externalIdMap.set(name, dev); // fallback lookup by name
  });

  // Parse <lines> / <line> elements
  const links: SandboxLink[] = [];
  const lineNodes = Array.from(doc.querySelectorAll('lines > line, topo > line, line'));

  lineNodes.forEach((lineEl, lineIdx) => {
    const srcId = getAttr(lineEl, ['srcDeviceID', 'src_dev_id', 'srcDevId', 'from', 'devA']);
    const dstId = getAttr(lineEl, ['destDeviceID', 'dst_dev_id', 'destDevId', 'to', 'devB']);
    if (!srcId || !dstId) return;

    const srcDev = externalIdMap.get(srcId);
    const dstDev = externalIdMap.get(dstId);
    if (!srcDev || !dstDev || srcDev.id === dstDev.id) {
      warnings.push(`Skipped line #${lineIdx + 1}: unknown endpoint (${srcId} -> ${dstId}).`);
      return;
    }

    // eNSP 1.3 nests one or more <interfacePair> inside <line>; eNSP 1.2 puts attributes directly on <line>
    const pairs = Array.from(lineEl.querySelectorAll('interfacePair'));
    const pairElements = pairs.length > 0 ? pairs : [lineEl];

    pairElements.forEach((pairEl, pIdx) => {
      const srcIdx = getAttr(pairEl, ['srcIndex', 'srcInterfaceIndex', 'src_if_index', 'fromPortIndex']);
      const dstIdx = getAttr(pairEl, ['destIndex', 'destInterfaceIndex', 'dst_if_index', 'toPortIndex']);
      const srcName =
        getAttr(pairEl, ['srcName', 'srcInterfaceName', 'src_if_name', 'fromPort', 'portA']) ||
        (srcIdx ? interfaceIndexNameMap.get(srcId)?.get(srcIdx) : null);
      const dstName =
        getAttr(pairEl, ['destName', 'destInterfaceName', 'dst_if_name', 'toPort', 'portB']) ||
        (dstIdx ? interfaceIndexNameMap.get(dstId)?.get(dstIdx) : null);

      const lineType = (getAttr(pairEl, ['lineName', 'type', 'cableType']) || '').toLowerCase();
      const isConsole = lineType.includes('console') || lineType.includes('serial') || srcDev.kind === 'notebook' || dstDev.kind === 'notebook';

      const srcPortPref = normalizeEnspPortName(srcDev, srcName, srcIdx);
      const dstPortPref = normalizeEnspPortName(dstDev, dstName, dstIdx);

      const srcPort = isConsole ? 'CONSOLE' : findNextFreePort(srcDev, srcPortPref, links);
      const dstPort = isConsole ? 'CONSOLE' : findNextFreePort(dstDev, dstPortPref, links);

      links.push({
        id: `ensp-lk-${Date.now()}-${lineIdx}-${pIdx}`,
        from: { deviceId: srcDev.id, port: srcPort },
        to: { deviceId: dstDev.id, port: dstPort },
        cableType: isConsole ? 'console' : 'copper',
      });
    });
  });

  // Ensure a Console Notebook exists and is plugged into the first Switch/Router for immediate CLI access
  let notebook = devices.find((d) => d.kind === 'notebook');
  const firstManageable = devices.find((d) => d.kind !== 'pc' && d.kind !== 'notebook');
  if (!notebook) {
    const nbX = Math.round(110 + (maxX - minX) * scale * 0.5);
    const nbY = Math.round(90 + (maxY - minY) * scale + 120);
    notebook = createSandboxDevice('notebook', devices, Math.max(120, nbX), Math.min(900, nbY), 'Notebook');
    devices.push(notebook);
  }
  const hasConsoleLink = links.some((l) => l.cableType === 'console');
  if (!hasConsoleLink && firstManageable) {
    links.push({
      id: `ensp-con-${Date.now()}`,
      from: { deviceId: notebook.id, port: 'CONSOLE' },
      to: { deviceId: firstManageable.id, port: 'CONSOLE' },
      cableType: 'console',
    });
  }

  const consoleLines: SandboxTerminalLine[] = [
    {
      id: `ensp-imp-1`,
      type: 'system',
      text: `--- Imported Huawei eNSP .topo (${devices.length} devices, ${links.filter((l) => l.cableType === 'copper').length} Ethernet links) ---`,
    },
    ...(firstManageable
      ? [
          {
            id: `ensp-imp-2`,
            type: 'system' as const,
            text: `--- Console cable connected to ${firstManageable.name} CONSOLE (9600 bps 8-N-1) ---`,
          },
        ]
      : []),
  ];

  return {
    ok: true,
    devices,
    links,
    consoleLines,
    summary: `Imported eNSP topology: ${devices.length} devices, ${links.filter((l) => l.cableType === 'copper').length} copper links.`,
    warnings,
  };
}

/**
 * Exports the current Sandbox topology as a Huawei eNSP-compatible `.topo` XML document.
 */
export function exportEnspTopoXml(devices: SandboxDevice[], links: SandboxLink[]): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const modelForKind = (kind: SandboxDeviceKind) => {
    switch (kind) {
      case 'core-switch':
        return 'S5700';
      case 'access-switch':
        return 'S3700';
      case 'router':
        return 'AR2220';
      case 'pc':
        return 'PC';
      case 'notebook':
        return 'Client';
    }
  };

  const devXml = devices
    .filter((d) => d.kind !== 'notebook')
    .map((d) => {
      const pcAttrs =
        d.kind === 'pc' && d.pcConfig
          ? ` ip="${esc(d.pcConfig.ip)}" mask="${esc(d.pcConfig.mask)}" gateway="${esc(d.pcConfig.gateway)}" dhcp="${d.pcConfig.mode === 'dhcp' ? '1' : '0'}"`
          : '';
      return `    <dev id="${esc(d.id)}" name="${esc(d.name)}" model="${modelForKind(d.kind)}" cx="${d.x}" cy="${d.y}"${pcAttrs} />`;
    })
    .join('\n');

  const lineXml = links
    .filter((l) => l.cableType === 'copper')
    .map((l) => {
      const fullFrom = l.from.port.startsWith('G') ? l.from.port.replace('G', 'GigabitEthernet') : 'Ethernet0/0/1';
      const fullTo = l.to.port.startsWith('G') ? l.to.port.replace('G', 'GigabitEthernet') : 'Ethernet0/0/1';
      return [
        `    <line srcDeviceID="${esc(l.from.deviceId)}" destDeviceID="${esc(l.to.deviceId)}">`,
        `      <interfacePair lineName="Copper" srcName="${esc(fullFrom)}" destName="${esc(fullTo)}" />`,
        `    </line>`,
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<topo version="1.3.00.100">',
    '  <devices>',
    devXml,
    '  </devices>',
    '  <lines>',
    lineXml,
    '  </lines>',
    '</topo>',
  ].join('\n');
}

/**
 * Applies a Huawei `vrpcfg.cfg` text file line-by-line to a target device in the sandbox.
 */
export function applyVrpCfgToDevice(
  cfgText: string,
  targetDeviceId: string,
  allDevices: SandboxDevice[],
  links: SandboxLink[]
): { updatedDevices: SandboxDevice[]; appliedCount: number; skippedCount: number } {
  let currentDevices = allDevices;
  let appliedCount = 0;
  let skippedCount = 0;

  // Enter system-view first
  const enterRes = executeSandboxVrpCommand('system-view', targetDeviceId, currentDevices, links);
  currentDevices = currentDevices.map((d) => (d.id === targetDeviceId ? enterRes.nextDevice : d));

  const lines = cfgText.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('!')) {
      continue;
    }
    if (trimmed.startsWith('#')) {
      // Huawei vrpcfg.cfg uses '#' between top-level configuration blocks
      currentDevices = currentDevices.map((d) =>
        d.id === targetDeviceId ? { ...d, cliContext: { view: 'system' as const } } : d
      );
      continue;
    }
    if (trimmed.toLowerCase() === 'return') {
      continue;
    }
    const res = executeSandboxVrpCommand(trimmed, targetDeviceId, currentDevices, links);
    const hasErr = res.outputLines.some((o) => o.type === 'error');
    if (hasErr) {
      // Retry from system-view in case the previous block didn't have `quit` (standard Huawei vrpcfg.cfg uses `#` separators!)
      const dev = currentDevices.find((d) => d.id === targetDeviceId)!;
      if (dev.cliContext.view !== 'system') {
        const resetCtxDevices = currentDevices.map((d) =>
          d.id === targetDeviceId ? { ...d, cliContext: { view: 'system' as const } } : d
        );
        const retry = executeSandboxVrpCommand(trimmed, targetDeviceId, resetCtxDevices, links);
        if (!retry.outputLines.some((o) => o.type === 'error')) {
          currentDevices = resetCtxDevices.map((d) => (d.id === targetDeviceId ? retry.nextDevice : d));
          appliedCount++;
          continue;
        }
      }
      skippedCount++;
    } else {
      currentDevices = currentDevices.map((d) => (d.id === targetDeviceId ? res.nextDevice : d));
      appliedCount++;
    }
  }

  // Return cleanly to user view
  currentDevices = currentDevices.map((d) =>
    d.id === targetDeviceId ? { ...d, cliContext: { view: 'user' as const } } : d
  );

  return { updatedDevices: currentDevices, appliedCount, skippedCount };
}
