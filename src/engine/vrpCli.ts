import { createDefaultEthTrunk, SWITCH_IDS, SWITCH_MODELS } from '../data/labSpec';
import type {
  CliContext,
  SimulationResult,
  SwitchConfig,
  SwitchId,
  TerminalLine,
} from '../types/lab';
import { computeStpBriefForSwitch, evaluateNetwork } from './simulator';

export interface CliExecResult {
  nextSwitch: SwitchConfig;
  nextContext: CliContext;
  outputLines: Omit<TerminalLine, 'id'>[];
  clearScreen?: boolean;
}

export function getCliPrompt(sw: SwitchConfig, ctx: CliContext): string {
  const name = sw.sysname || sw.id;
  switch (ctx.view) {
    case 'user':
      return `<${name}>`;
    case 'system':
      return `[${name}]`;
    case 'vlan':
      return `[${name}-vlan${ctx.vlanId}]`;
    case 'interface':
      return `[${name}-${ctx.ifName}]`;
    case 'eth-trunk':
      return `[${name}-Eth-Trunk${ctx.trunkId}]`;
    case 'vlanif':
      return `[${name}-Vlanif${ctx.vlanId}]`;
    case 'mst-region':
      return `[${name}-mst-region]`;
  }
}

function matchPrefix(input: string, full: string, minLen = 1): boolean {
  const low = input.toLowerCase();
  const target = full.toLowerCase();
  return low.length >= minLen && target.startsWith(low);
}

function cloneSwitch(sw: SwitchConfig): SwitchConfig {
  return JSON.parse(JSON.stringify(sw)) as SwitchConfig;
}

function normalizeGigabitPort(raw: string): { shortName: string; fullName: string } | null {
  // Accept G0/0/1, g0/0/22, Gi0/0/1, GigabitEthernet0/0/1, 0/0/1
  const cleaned = raw.trim().replace(/^gigabitethernet/i, '').replace(/^gi/i, '').replace(/^g/i, '');
  const m = cleaned.match(/^0\/0\/(\d+)$/);
  if (!m) return null;
  const num = Number(m[1]);
  if (num < 1 || num > 24) return null;
  return { shortName: `G0/0/${num}`, fullName: `GigabitEthernet0/0/${num}` };
}

function parseVlanList(tokens: string[]): number[] | null {
  const result = new Set<number>();
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i].toLowerCase();
    if (tok === 'all') {
      for (const v of [1, 10, 20, 100]) result.add(v);
      i++;
      continue;
    }
    const start = Number(tok);
    if (!Number.isInteger(start) || start < 1 || start > 4094) return null;
    if (i + 2 < tokens.length && tokens[i + 1].toLowerCase() === 'to') {
      const end = Number(tokens[i + 2]);
      if (!Number.isInteger(end) || end < start || end > 4094) return null;
      for (let v = start; v <= end; v++) result.add(v);
      i += 3;
    } else {
      result.add(start);
      i++;
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

function parseIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function parseMaskOrPrefix(raw: string): { mask: string; prefixLen: number } | null {
  if (/^\d+$/.test(raw)) {
    const prefix = Number(raw);
    if (prefix < 1 || prefix > 32) return null;
    const maskInt = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    const mask = [
      (maskInt >>> 24) & 255,
      (maskInt >>> 16) & 255,
      (maskInt >>> 8) & 255,
      maskInt & 255,
    ].join('.');
    return { mask, prefixLen: prefix };
  }
  if (!parseIpv4(raw)) return null;
  const parts = raw.split('.').map(Number);
  const bits = parts.map((n) => n.toString(2).padStart(8, '0')).join('');
  if (!/^1*0*$/.test(bits)) return null;
  const prefixLen = bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
  if (prefixLen === 0) return null;
  return { mask: raw, prefixLen };
}

function formatCurrentConfig(sw: SwitchConfig): string {
  const lines: string[] = [
    '#',
    `sysname ${sw.sysname}`,
    '#',
  ];

  const extraVlans = sw.vlans.filter((v) => v !== 1).sort((a, b) => a - b);
  if (extraVlans.length > 0) {
    lines.push(`vlan batch ${extraVlans.join(' ')}`);
    lines.push('#');
  }

  // STP / MSTP
  lines.push(`stp mode ${sw.mstp.mode}`);
  if (!sw.mstp.enabled) lines.push('stp disable');
  for (const [instStr, role] of Object.entries(sw.mstp.instanceRootRoles)) {
    const inst = Number(instStr);
    if (role === 'primary') lines.push(`stp instance ${inst} root primary`);
    else if (role === 'secondary') lines.push(`stp instance ${inst} root secondary`);
    else if (sw.mstp.instancePriorities[inst] !== undefined && sw.mstp.instancePriorities[inst] !== 32768) {
      lines.push(`stp instance ${inst} priority ${sw.mstp.instancePriorities[inst]}`);
    }
  }
  if (sw.mstp.activeRegionName || sw.mstp.stagedRegionName || Object.keys(sw.mstp.stagedInstanceVlanMap).length > 0) {
    lines.push('#');
    lines.push('stp region-configuration');
    const rName = sw.mstp.activeRegionName || sw.mstp.stagedRegionName;
    if (rName) lines.push(` region-name ${rName}`);
    if (sw.mstp.activeRevisionLevel > 0) lines.push(` revision-level ${sw.mstp.activeRevisionLevel}`);
    const map = sw.mstp.regionActivated ? sw.mstp.activeInstanceVlanMap : sw.mstp.stagedInstanceVlanMap;
    for (const inst of Object.keys(map).map(Number).sort((a, b) => a - b)) {
      if (map[inst].length > 0) {
        lines.push(` instance ${inst} vlan ${map[inst].join(' ')}`);
      }
    }
    if (sw.mstp.regionActivated) {
      lines.push(' active region-configuration');
    }
  }

  // Vlanifs
  const vfIds = Object.keys(sw.vlanifs).map(Number).sort((a, b) => a - b);
  for (const vid of vfIds) {
    const vf = sw.vlanifs[vid];
    lines.push('#');
    lines.push(`interface Vlanif${vid}`);
    lines.push(` ip address ${vf.ip} ${vf.mask}`);
  }

  // Eth-Trunks
  const trunkIds = Object.keys(sw.ethTrunks).map(Number).sort((a, b) => a - b);
  for (const tid of trunkIds) {
    const t = sw.ethTrunks[tid];
    lines.push('#');
    lines.push(`interface Eth-Trunk${tid}`);
    if (t.linkType !== 'hybrid') lines.push(` port link-type ${t.linkType}`);
    if (t.linkType === 'access' && t.defaultVlan !== 1) lines.push(` port default vlan ${t.defaultVlan}`);
    if (t.linkType === 'trunk' && t.trunkAllowedVlans.length > 0) {
      lines.push(` port trunk allow-pass vlan ${t.trunkAllowedVlans.join(' ')}`);
    }
    if (t.mode === 'lacp-static') lines.push(' mode lacp-static');
    if (t.shutdown) lines.push(' shutdown');
  }

  // Configured Physical Interfaces
  for (let i = 1; i <= 24; i++) {
    const iface = sw.interfaces[`G0/0/${i}`];
    const hasCustom =
      iface.linkType !== 'hybrid' ||
      iface.defaultVlan !== 1 ||
      iface.ethTrunkId !== null ||
      iface.stpEdgedPort ||
      iface.shutdown ||
      Boolean(iface.description);
    if (!hasCustom) continue;
    lines.push('#');
    lines.push(`interface ${iface.name}`);
    if (iface.description) lines.push(` description ${iface.description}`);
    if (iface.ethTrunkId !== null) {
      lines.push(` eth-trunk ${iface.ethTrunkId}`);
    } else {
      if (iface.linkType !== 'hybrid') lines.push(` port link-type ${iface.linkType}`);
      if (iface.linkType === 'access' && iface.defaultVlan !== 1) {
        lines.push(` port default vlan ${iface.defaultVlan}`);
      }
      if (iface.linkType === 'trunk' && iface.trunkAllowedVlans.length > 0) {
        lines.push(` port trunk allow-pass vlan ${iface.trunkAllowedVlans.join(' ')}`);
      }
    }
    if (iface.stpEdgedPort) lines.push(' stp edged-port enable');
    if (iface.shutdown) lines.push(' shutdown');
  }

  lines.push('#');
  lines.push('return');
  return lines.join('\n');
}

function formatDisplayVlan(sw: SwitchConfig): string {
  const vlans = [...sw.vlans].sort((a, b) => a - b);
  const header = [
    `The total number of vlans is : ${vlans.length}`,
    '--------------------------------------------------------------------------------',
    'U: Up;         D: Down;         TG: Tagged;         UT: Untagged;',
    'VID  Type    Ports',
    '--------------------------------------------------------------------------------',
  ];
  for (const vid of vlans) {
    const ports: string[] = [];
    for (const trunk of Object.values(sw.ethTrunks)) {
      if (trunk.linkType === 'trunk' && trunk.trunkAllowedVlans.includes(vid)) {
        ports.push(`TG:Eth-Trunk${trunk.id}(U)`);
      } else if (trunk.linkType === 'access' && trunk.defaultVlan === vid) {
        ports.push(`UT:Eth-Trunk${trunk.id}(U)`);
      }
    }
    for (let i = 1; i <= 24; i++) {
      const iface = sw.interfaces[`G0/0/${i}`];
      if (iface.ethTrunkId !== null) continue;
      if (iface.linkType === 'access' && iface.defaultVlan === vid) {
        ports.push(`UT:GE0/0/${i}(${iface.shutdown ? 'D' : 'U'})`);
      } else if (iface.linkType === 'trunk' && iface.trunkAllowedVlans.includes(vid)) {
        ports.push(`TG:GE0/0/${i}(${iface.shutdown ? 'D' : 'U'})`);
      } else if (iface.linkType === 'hybrid' && vid === 1) {
        // show summary for default vlan 1 without cluttering
      }
    }
    const portStr =
      ports.length > 0
        ? ports.join('  ')
        : vid === 1
          ? 'UT:GE0/0/1..GE0/0/24(U)'
          : '(none)';
    header.push(`${String(vid).padEnd(5)}common  ${portStr}`);
  }
  return header.join('\n');
}

function formatDisplayEthTrunk(sw: SwitchConfig, sim: SimulationResult, filterId?: number): string {
  const trunks = Object.values(sw.ethTrunks)
    .filter((t) => filterId === undefined || t.id === filterId)
    .sort((a, b) => a.id - b.id);

  if (trunks.length === 0) {
    return filterId !== undefined
      ? `Error: Eth-Trunk${filterId} does not exist.`
      : 'Info: No Eth-Trunk interface is configured on this switch.';
  }

  const out: string[] = [];
  for (const t of trunks) {
    const isCoreTrunk = t.members.includes('G0/0/22') || t.members.includes('G0/0/23');
    const up = isCoreTrunk && sim.ethTrunkUp && !t.shutdown;
    const modeLabel = t.mode === 'lacp-static' ? 'LACP' : 'Manual load-balance';
    out.push(`Eth-Trunk${t.id}'s state information is:`);
    out.push(`Local:`);
    out.push(`LAG ID: ${t.id}                   WorkingMode: ${modeLabel}`);
    out.push(`Operate status: ${up ? 'up' : 'down'}          Number Of Up Port In Trunk: ${up ? t.members.length : 0}`);
    out.push('--------------------------------------------------------------------------------');
    out.push('PortName                      Status          Weight');
    if (t.members.length === 0) {
      out.push('(no member ports)');
    } else {
      for (const m of t.members) {
        const iface = sw.interfaces[m];
        const status = up && !iface?.shutdown ? 'Up (Selected)' : 'Down';
        out.push(`${(`GigabitEthernet0/0/${m.split('/').pop()}`).padEnd(30)}${status.padEnd(16)}1`);
      }
    }
    out.push('');
  }
  return out.join('\n').trimEnd();
}

function formatDisplayStpBrief(
  swId: SwitchId,
  switches: Record<SwitchId, SwitchConfig>,
  sim: SimulationResult
): string {
  const sw = switches[swId];
  if (!sw.mstp.enabled) {
    return 'Info: STP is globally disabled on this switch.';
  }
  const rows = computeStpBriefForSwitch(swId, switches, sim);
  const lines = [
    ' MSTID  Port                        Role  STP State     Protection',
  ];
  for (const r of rows) {
    lines.push(
      ` ${String(r.mstId).padEnd(7)}${r.port.padEnd(28)}${r.role.padEnd(6)}${r.state.padEnd(14)}${r.protection}`
    );
  }
  return lines.join('\n');
}

function formatDisplayStpRegion(sw: SwitchConfig): string {
  const m = sw.mstp;
  const activeMap = m.activeInstanceVlanMap;
  const stagedMap = m.stagedInstanceVlanMap;
  const lines = [
    ' Oper configuration',
    `   Format selector    :0`,
    `   Region name        :${m.activeRegionName || SWITCH_MODELS[sw.id].macBase.replace(/-/g, '')}`,
    `   Revision level     :${m.activeRevisionLevel}`,
    `   Activated          :${m.regionActivated ? 'Yes' : 'No (run active region-configuration)'}`,
    '',
    '   Instance   VLANs Mapped',
    '      0       1 to 4094 (unmapped)',
  ];
  const mapToShow = m.regionActivated ? activeMap : stagedMap;
  for (const inst of Object.keys(mapToShow).map(Number).sort((a, b) => a - b)) {
    if (mapToShow[inst].length > 0) {
      lines.push(`      ${String(inst).padEnd(8)}${mapToShow[inst].join(', ')}`);
    }
  }
  if (!m.regionActivated && (m.stagedRegionName || Object.keys(stagedMap).length > 0)) {
    lines.push('');
    lines.push(` Staged (unactivated) region-name: ${m.stagedRegionName || '(unset)'}`);
  }
  return lines.join('\n');
}

function formatDisplayIpInterfaceBrief(sw: SwitchConfig): string {
  const lines = [
    '*down: administratively down',
    'Interface                         IP Address/Mask      Physical   Protocol',
  ];
  const vfs = Object.values(sw.vlanifs).sort((a, b) => a.vlanId - b.vlanId);
  if (vfs.length === 0) {
    lines.push('(no Layer-3 Vlanif interfaces configured)');
  } else {
    for (const vf of vfs) {
      const up = sw.vlans.includes(vf.vlanId);
      lines.push(
        `${`Vlanif${vf.vlanId}`.padEnd(34)}${`${vf.ip}/${vf.prefixLen}`.padEnd(21)}${(up ? 'up' : 'down').padEnd(11)}${up ? 'up' : 'down'}`
      );
    }
  }
  return lines.join('\n');
}

export function getContextualHelp(ctx: CliContext): string[] {
  const common = [
    '  display vlan                     Show VLAN membership table',
    '  display eth-trunk                Show Eth-Trunk LACP status',
    '  display stp brief                Show MSTP port roles and states',
    '  display stp region-configuration Show MST region & instance mappings',
    '  display ip interface brief       Show Vlanif IP addresses',
    '  display current-configuration    Show full running configuration',
    '  ping <ip>                        Send ICMP echo requests',
    '  clear                            Clear terminal output',
  ];

  switch (ctx.view) {
    case 'user':
      return [
        'User view commands:',
        '  system-view                      Enter system configuration view',
        ...common,
      ];
    case 'system':
      return [
        'System view commands:',
        '  sysname <name>                   Set switch hostname',
        '  vlan <id> | vlan batch <ids...>  Create VLAN(s)',
        '  interface GigabitEthernet 0/0/x  Enter GigabitEthernet interface view',
        '  interface Eth-Trunk <id>         Enter Eth-Trunk interface view',
        '  interface Vlanif <id>            Enter Layer-3 Vlanif view',
        '  stp mode mstp                    Set spanning tree mode to MSTP',
        '  stp enable | stp disable         Enable or disable STP globally',
        '  stp region-configuration         Enter MST region configuration view',
        '  stp instance <id> root primary|secondary   Set MST instance root role',
        '  quit | return                    Exit current view (or Ctrl+Z)',
        ...common,
      ];
    case 'interface':
      return [
        'GigabitEthernet interface view commands:',
        '  port link-type access|trunk      Set link type',
        '  port default vlan <id>           Assign access VLAN',
        '  port trunk allow-pass vlan <ids> Allow VLANs on trunk (or "all")',
        '  eth-trunk <id>                   Join port into an Eth-Trunk',
        '  stp edged-port enable            Enable STP edge port (PortFast)',
        '  shutdown | undo shutdown         Disable or enable interface',
        '  display this                     Show current interface config',
        '  quit | return                    Exit view',
      ];
    case 'eth-trunk':
      return [
        'Eth-Trunk view commands:',
        '  mode lacp-static                 Enable static LACP mode',
        '  trunkport GigabitEthernet 0/0/22 to 0/0/23   Add member ports',
        '  port link-type trunk|access      Set trunk link type',
        '  port trunk allow-pass vlan <ids> Allow VLANs on trunk (or "all")',
        '  display this                     Show current Eth-Trunk config',
        '  quit | return                    Exit view',
      ];
    case 'vlanif':
      return [
        'Vlanif view commands:',
        '  ip address <ip> <mask|prefix>    Assign IPv4 address (e.g. 172.17.10.253 24)',
        '  undo ip address                  Remove IPv4 address',
        '  display this                     Show current Vlanif config',
        '  quit | return                    Exit view',
      ];
    case 'mst-region':
      return [
        'MST region view commands:',
        '  region-name <name>               Set MST domain region name',
        '  revision-level <0-65535>         Set MST revision level',
        '  instance <id> vlan <ids...>      Map VLAN(s) to an MST instance',
        '  active region-configuration      Activate MST region settings',
        '  check region-configuration       View staged MST region settings',
        '  quit | return                    Exit view',
      ];
    case 'vlan':
      return [
        'VLAN view commands:',
        '  quit | return                    Exit VLAN view',
        ...common,
      ];
  }
}

export function getAutocompleteCandidates(input: string, ctx: CliContext): string[] {
  const candidatesByView: Record<CliContext['view'], string[]> = {
    user: [
      'system-view',
      'display vlan',
      'display eth-trunk',
      'display stp brief',
      'display stp region-configuration',
      'display ip interface brief',
      'display current-configuration',
      'ping ',
      'clear',
    ],
    system: [
      'vlan batch 10 20 100',
      'vlan ',
      'sysname ',
      'interface GigabitEthernet 0/0/',
      'interface Eth-Trunk 1',
      'interface Vlanif ',
      'stp mode mstp',
      'stp enable',
      'stp region-configuration',
      'stp instance 1 root primary',
      'stp instance 1 root secondary',
      'stp instance 2 root primary',
      'stp instance 2 root secondary',
      'display vlan',
      'display eth-trunk',
      'display stp brief',
      'display stp region-configuration',
      'display ip interface brief',
      'display current-configuration',
      'quit',
      'return',
    ],
    interface: [
      'port link-type access',
      'port link-type trunk',
      'port default vlan ',
      'port trunk allow-pass vlan 10 20 100',
      'eth-trunk 1',
      'stp edged-port enable',
      'undo shutdown',
      'shutdown',
      'display this',
      'quit',
      'return',
    ],
    'eth-trunk': [
      'mode lacp-static',
      'trunkport GigabitEthernet 0/0/22 to 0/0/23',
      'port link-type trunk',
      'port trunk allow-pass vlan 10 20 100',
      'display this',
      'quit',
      'return',
    ],
    vlanif: [
      'ip address ',
      'undo ip address',
      'display this',
      'quit',
      'return',
    ],
    'mst-region': [
      'region-name ',
      'instance 1 vlan 10',
      'instance 2 vlan 20',
      'active region-configuration',
      'check region-configuration',
      'revision-level ',
      'quit',
      'return',
    ],
    vlan: ['quit', 'return', 'display vlan'],
  };

  const trimmed = input.trimStart().toLowerCase();
  if (!trimmed) return [];
  return candidatesByView[ctx.view].filter((cmd) => cmd.toLowerCase().startsWith(trimmed));
}

/**
 * Executes a single Huawei VRP CLI command on the active switch.
 */
export function executeVrpCommand(
  rawCommand: string,
  swId: SwitchId,
  allSwitches: Record<SwitchId, SwitchConfig>,
  ctx: CliContext
): CliExecResult {
  const sw = cloneSwitch(allSwitches[swId]);
  const trimmed = rawCommand.trim();

  if (!trimmed) {
    return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
  }

  const tokens = trimmed.split(/\s+/);
  const cmd = tokens[0].toLowerCase();

  // Clear screen
  if (cmd === 'clear' || cmd === 'cls') {
    return { nextSwitch: sw, nextContext: ctx, outputLines: [], clearScreen: true };
  }

  // Help / ?
  if (cmd === '?' || cmd === 'help') {
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: getContextualHelp(ctx).map((text) => ({ type: 'info', text })),
    };
  }

  // Global: return
  if (matchPrefix(cmd, 'return', 3)) {
    return { nextSwitch: sw, nextContext: { view: 'user' }, outputLines: [] };
  }

  // Global: quit
  if (matchPrefix(cmd, 'quit', 1)) {
    if (ctx.view === 'user') {
      return {
        nextSwitch: sw,
        nextContext: { view: 'user' },
        outputLines: [{ type: 'info', text: 'Info: Already in user view.' }],
      };
    }
    if (ctx.view === 'system') {
      return { nextSwitch: sw, nextContext: { view: 'user' }, outputLines: [] };
    }
    return { nextSwitch: sw, nextContext: { view: 'system' }, outputLines: [] };
  }

  // Global: display commands
  if (matchPrefix(cmd, 'display', 2)) {
    const sub = (tokens[1] || '').toLowerCase();
    const sim = evaluateNetwork({ ...allSwitches, [swId]: sw }, []);

    if (matchPrefix(sub, 'vlan', 2)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'output', text: formatDisplayVlan(sw) }],
      };
    }
    if (matchPrefix(sub, 'eth-trunk', 3)) {
      const id = tokens[2] ? Number(tokens[2]) : undefined;
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'output', text: formatDisplayEthTrunk(sw, sim, Number.isNaN(id) ? undefined : id) }],
      };
    }
    if (matchPrefix(sub, 'stp', 2)) {
      const arg = (tokens[2] || '').toLowerCase();
      if (matchPrefix(arg, 'brief', 1)) {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'output', text: formatDisplayStpBrief(swId, { ...allSwitches, [swId]: sw }, sim) }],
        };
      }
      if (matchPrefix(arg, 'region-configuration', 3)) {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'output', text: formatDisplayStpRegion(sw) }],
        };
      }
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [
          {
            type: 'output',
            text: `-------[CIST Global Info][Mode ${sw.mstp.mode.toUpperCase()}]-------\nSTP Status: ${sw.mstp.enabled ? 'Enabled' : 'Disabled'}\nRegion Name: ${sw.mstp.activeRegionName || '(default)'}\nInstance 1 Priority: ${sw.mstp.instancePriorities[1] ?? 32768}\nInstance 2 Priority: ${sw.mstp.instancePriorities[2] ?? 32768}`,
          },
        ],
      };
    }
    if (matchPrefix(sub, 'ip', 2) && tokens[2] && matchPrefix(tokens[2], 'interface', 3)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'output', text: formatDisplayIpInterfaceBrief(sw) }],
      };
    }
    if (matchPrefix(sub, 'current-configuration', 2)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'output', text: formatCurrentConfig(sw) }],
      };
    }
    if (matchPrefix(sub, 'this', 2)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'output', text: formatDisplayThis(sw, ctx) }],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'error', text: `Error: Unrecognized display command "${trimmed}". Type ? for help.` }],
    };
  }

  // Global: ping <ip>
  if (matchPrefix(cmd, 'ping', 4)) {
    const ip = tokens[1];
    if (!ip || !parseIpv4(ip)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'error', text: 'Error: Invalid IPv4 address. Usage: ping <ip-address>' }],
      };
    }
    const resultText = executeSwitchPing(swId, ip, { ...allSwitches, [swId]: sw });
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'output', text: resultText }],
    };
  }

  // User View
  if (ctx.view === 'user') {
    if (matchPrefix(cmd, 'system-view', 2)) {
      return {
        nextSwitch: sw,
        nextContext: { view: 'system' },
        outputLines: [{ type: 'info', text: 'Enter system view, return user view with Ctrl+Z.' }],
      };
    }
    if (matchPrefix(cmd, 'save', 2)) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'success', text: 'Info: The current configuration has been saved successfully.' }],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [
        {
          type: 'error',
          text: `Error: Unrecognized command "${trimmed}" in user view. Enter "system-view" first.`,
        },
      ],
    };
  }

  // System View & sub-view navigation (Huawei allows jumping directly to interface/vlan/stp from sub-views too!)
  if (
    ctx.view === 'system' ||
    ctx.view === 'interface' ||
    ctx.view === 'eth-trunk' ||
    ctx.view === 'vlanif' ||
    ctx.view === 'vlan' ||
    ctx.view === 'mst-region'
  ) {
    // Allow direct `interface ...` jump from any config view
    if (matchPrefix(cmd, 'interface', 2) && tokens.length >= 2) {
      return handleInterfaceJump(sw, tokens.slice(1), ctx);
    }
  }

  // MST Region View
  if (ctx.view === 'mst-region') {
    return handleMstRegionCommand(sw, tokens, ctx);
  }

  // Physical Interface View
  if (ctx.view === 'interface') {
    return handlePhysicalInterfaceCommand(sw, tokens, ctx);
  }

  // Eth-Trunk View
  if (ctx.view === 'eth-trunk') {
    return handleEthTrunkCommand(sw, tokens, ctx);
  }

  // Vlanif View
  if (ctx.view === 'vlanif') {
    return handleVlanifCommand(sw, tokens, ctx);
  }

  // System View commands
  if (ctx.view === 'system' || ctx.view === 'vlan') {
    if (matchPrefix(cmd, 'sysname', 4) && tokens[1]) {
      sw.sysname = tokens[1];
      return { nextSwitch: sw, nextContext: { view: 'system' }, outputLines: [] };
    }

    if (matchPrefix(cmd, 'vlan', 4)) {
      if (tokens[1] && matchPrefix(tokens[1], 'batch', 2)) {
        const list = parseVlanList(tokens.slice(2));
        if (!list || list.length === 0) {
          return {
            nextSwitch: sw,
            nextContext: ctx,
            outputLines: [{ type: 'error', text: 'Error: Invalid VLAN ID list. Example: vlan batch 10 20 100' }],
          };
        }
        const merged = new Set([...sw.vlans, ...list]);
        sw.vlans = Array.from(merged).sort((a, b) => a - b);
        return {
          nextSwitch: sw,
          nextContext: { view: 'system' },
          outputLines: [
            { type: 'success', text: `Info: This operation may take a few seconds. Please wait...done. (VLANs: ${list.join(', ')})` },
          ],
        };
      }
      const vid = Number(tokens[1]);
      if (Number.isInteger(vid) && vid >= 1 && vid <= 4094) {
        if (!sw.vlans.includes(vid)) {
          sw.vlans = [...sw.vlans, vid].sort((a, b) => a - b);
        }
        return {
          nextSwitch: sw,
          nextContext: { view: 'vlan', vlanId: vid },
          outputLines: [],
        };
      }
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'error', text: 'Error: Invalid VLAN ID (1–4094). Usage: vlan <id> or vlan batch <ids...>' }],
      };
    }

    if (cmd === 'undo' && tokens[1]) {
      const target = tokens[1].toLowerCase();
      if (matchPrefix(target, 'vlan', 4)) {
        const list =
          tokens[2] && matchPrefix(tokens[2], 'batch', 2)
            ? parseVlanList(tokens.slice(3))
            : parseVlanList(tokens.slice(2));
        if (list) {
          sw.vlans = sw.vlans.filter((v) => v === 1 || !list.includes(v));
          return {
            nextSwitch: sw,
            nextContext: { view: 'system' },
            outputLines: [{ type: 'info', text: `Info: Removed VLAN(s) ${list.filter((v) => v !== 1).join(', ')}.` }],
          };
        }
      }
      if (matchPrefix(target, 'stp', 3)) {
        if (tokens[2] && matchPrefix(tokens[2], 'enable', 2)) {
          sw.mstp.enabled = false;
          return { nextSwitch: sw, nextContext: { view: 'system' }, outputLines: [{ type: 'info', text: 'Info: STP disabled.' }] };
        }
        if (tokens[2] && matchPrefix(tokens[2], 'instance', 4) && tokens[3]) {
          const inst = Number(tokens[3]);
          if (Number.isInteger(inst)) {
            sw.mstp.instancePriorities[inst] = 32768;
            sw.mstp.instanceRootRoles[inst] = 'normal';
            return {
              nextSwitch: sw,
              nextContext: { view: 'system' },
              outputLines: [{ type: 'info', text: `Info: Reset MST instance ${inst} priority to 32768.` }],
            };
          }
        }
      }
      if (matchPrefix(target, 'interface', 3) && tokens[2]) {
        const merged = tokens.slice(2).join('').toLowerCase();
        const ethMatch = merged.match(/^eth-?trunk(\d+)$/);
        if (ethMatch) {
          const tid = Number(ethMatch[1]);
          delete sw.ethTrunks[tid];
          for (const iface of Object.values(sw.interfaces)) {
            if (iface.ethTrunkId === tid) iface.ethTrunkId = null;
          }
          return {
            nextSwitch: sw,
            nextContext: { view: 'system' },
            outputLines: [{ type: 'info', text: `Info: Deleted Eth-Trunk${tid}.` }],
          };
        }
        const vfMatch = merged.match(/^vlanif(\d+)$/);
        if (vfMatch) {
          delete sw.vlanifs[Number(vfMatch[1])];
          return {
            nextSwitch: sw,
            nextContext: { view: 'system' },
            outputLines: [{ type: 'info', text: `Info: Deleted Vlanif${vfMatch[1]}.` }],
          };
        }
      }
    }

    if (matchPrefix(cmd, 'stp', 3)) {
      return handleSystemStpCommand(sw, tokens.slice(1));
    }
  }

  return {
    nextSwitch: sw,
    nextContext: ctx,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${trimmed}". Type ? for available commands.` }],
  };
}

function handleInterfaceJump(sw: SwitchConfig, args: string[], currentCtx: CliContext): CliExecResult {
  const joined = args.join(' ').trim();

  // Eth-Trunk <id> (supports "Eth-Trunk 1", "Eth-Trunk1", "eth 1", "et1")
  const ethMatch = joined.match(/^(?:eth-?trunk|eth|et)\s*(\d+)$/i);
  if (ethMatch) {
    const tid = Number(ethMatch[1]);
    if (tid < 0 || tid > 63) {
      return {
        nextSwitch: sw,
        nextContext: currentCtx,
        outputLines: [{ type: 'error', text: 'Error: Eth-Trunk ID must be between 0 and 63.' }],
      };
    }
    if (!sw.ethTrunks[tid]) {
      sw.ethTrunks[tid] = createDefaultEthTrunk(tid);
    }
    return {
      nextSwitch: sw,
      nextContext: { view: 'eth-trunk', trunkId: tid },
      outputLines: [],
    };
  }

  // Vlanif <id> (supports "Vlanif 10", "Vlanif10", "vl 10")
  const vfMatch = joined.match(/^(?:vlanif|vl)\s*(\d+)$/i);
  if (vfMatch) {
    const vid = Number(vfMatch[1]);
    if (vid < 1 || vid > 4094) {
      return {
        nextSwitch: sw,
        nextContext: currentCtx,
        outputLines: [{ type: 'error', text: 'Error: Invalid Vlanif ID (1–4094).' }],
      };
    }
    if (!sw.vlans.includes(vid)) {
      return {
        nextSwitch: sw,
        nextContext: currentCtx,
        outputLines: [
          { type: 'error', text: `Error: VLAN ${vid} does not exist. Create it first with "vlan ${vid}" or "vlan batch ${vid}".` },
        ],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: { view: 'vlanif', vlanId: vid },
      outputLines: [],
    };
  }

  // GigabitEthernet 0/0/x (supports "GigabitEthernet 0/0/1", "GigabitEthernet0/0/1", "g 0/0/1", "g0/0/1")
  const geMatch = joined.match(/^(?:gigabitethernet|gi|g)\s*(0\/0\/\d+)$/i);
  if (geMatch) {
    const norm = normalizeGigabitPort(geMatch[1]);
    if (!norm) {
      return {
        nextSwitch: sw,
        nextContext: currentCtx,
        outputLines: [{ type: 'error', text: 'Error: Port number out of range (valid: 0/0/1 to 0/0/24).' }],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: { view: 'interface', ifName: norm.fullName },
      outputLines: [],
    };
  }

  return {
    nextSwitch: sw,
    nextContext: currentCtx,
    outputLines: [
      {
        type: 'error',
        text: `Error: Invalid interface "${joined}". Examples: GigabitEthernet 0/0/1, Eth-Trunk 1, Vlanif 10.`,
      },
    ],
  };
}

function handleSystemStpCommand(sw: SwitchConfig, args: string[]): CliExecResult {
  if (args.length === 0) {
    return {
      nextSwitch: sw,
      nextContext: { view: 'system' },
      outputLines: [{ type: 'error', text: 'Error: Incomplete stp command.' }],
    };
  }
  const sub = args[0].toLowerCase();

  if (matchPrefix(sub, 'enable', 2)) {
    sw.mstp.enabled = true;
    return {
      nextSwitch: sw,
      nextContext: { view: 'system' },
      outputLines: [{ type: 'success', text: 'Info: STP is enabled globally.' }],
    };
  }
  if (matchPrefix(sub, 'disable', 3)) {
    sw.mstp.enabled = false;
    return {
      nextSwitch: sw,
      nextContext: { view: 'system' },
      outputLines: [{ type: 'info', text: 'Info: STP is disabled globally.' }],
    };
  }
  if (matchPrefix(sub, 'mode', 2) && args[1]) {
    const mode = args[1].toLowerCase();
    if (mode === 'mstp' || mode === 'rstp' || mode === 'stp') {
      sw.mstp.mode = mode;
      return {
        nextSwitch: sw,
        nextContext: { view: 'system' },
        outputLines: [{ type: 'success', text: `Info: STP working mode set to ${mode.toUpperCase()}.` }],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: { view: 'system' },
      outputLines: [{ type: 'error', text: 'Error: Valid STP modes are stp, rstp, mstp.' }],
    };
  }
  if (matchPrefix(sub, 'region-configuration', 3)) {
    return {
      nextSwitch: sw,
      nextContext: { view: 'mst-region' },
      outputLines: [],
    };
  }
  if (matchPrefix(sub, 'instance', 4) && args[1]) {
    const inst = Number(args[1]);
    if (!Number.isInteger(inst) || inst < 0 || inst > 48) {
      return {
        nextSwitch: sw,
        nextContext: { view: 'system' },
        outputLines: [{ type: 'error', text: 'Error: MST instance ID must be 0–48.' }],
      };
    }
    const action = (args[2] || '').toLowerCase();
    if (matchPrefix(action, 'root', 2) && args[3]) {
      const role = args[3].toLowerCase();
      if (matchPrefix(role, 'primary', 3)) {
        sw.mstp.instancePriorities[inst] = 0;
        sw.mstp.instanceRootRoles[inst] = 'primary';
        return {
          nextSwitch: sw,
          nextContext: { view: 'system' },
          outputLines: [
            { type: 'success', text: `Info: ${sw.sysname} configured as primary root bridge for MST instance ${inst} (priority 0).` },
          ],
        };
      }
      if (matchPrefix(role, 'secondary', 3)) {
        sw.mstp.instancePriorities[inst] = 4096;
        sw.mstp.instanceRootRoles[inst] = 'secondary';
        return {
          nextSwitch: sw,
          nextContext: { view: 'system' },
          outputLines: [
            { type: 'success', text: `Info: ${sw.sysname} configured as secondary root bridge for MST instance ${inst} (priority 4096).` },
          ],
        };
      }
    }
    if (matchPrefix(action, 'priority', 3) && args[3]) {
      const pri = Number(args[3]);
      if (!Number.isInteger(pri) || pri < 0 || pri > 61440 || pri % 4096 !== 0) {
        return {
          nextSwitch: sw,
          nextContext: { view: 'system' },
          outputLines: [{ type: 'error', text: 'Error: Priority must be a multiple of 4096 (0–61440).' }],
        };
      }
      sw.mstp.instancePriorities[inst] = pri;
      sw.mstp.instanceRootRoles[inst] = pri === 0 ? 'primary' : pri === 4096 ? 'secondary' : 'normal';
      return {
        nextSwitch: sw,
        nextContext: { view: 'system' },
        outputLines: [{ type: 'success', text: `Info: MST instance ${inst} priority set to ${pri}.` }],
      };
    }
  }

  return {
    nextSwitch: sw,
    nextContext: { view: 'system' },
    outputLines: [{ type: 'error', text: `Error: Unrecognized stp command "stp ${args.join(' ')}".` }],
  };
}

function handleMstRegionCommand(sw: SwitchConfig, tokens: string[], ctx: CliContext): CliExecResult {
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'region-name', 3) && tokens[1]) {
    sw.mstp.stagedRegionName = tokens[1];
    sw.mstp.regionName = tokens[1];
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'info', text: `Info: MST region name set to "${tokens[1]}" (run "active region-configuration" to apply).` }],
    };
  }

  if (matchPrefix(cmd, 'revision-level', 3) && tokens[1]) {
    const rev = Number(tokens[1]);
    if (!Number.isInteger(rev) || rev < 0 || rev > 65535) {
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Revision level must be 0–65535.' }] };
    }
    sw.mstp.stagedRevisionLevel = rev;
    return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
  }

  if (matchPrefix(cmd, 'instance', 4) && tokens[1] && tokens[2] && matchPrefix(tokens[2], 'vlan', 1)) {
    const inst = Number(tokens[1]);
    if (!Number.isInteger(inst) || inst < 1 || inst > 48) {
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Instance ID must be 1–48.' }] };
    }
    const vlans = parseVlanList(tokens.slice(3));
    if (!vlans || vlans.length === 0) {
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN list.' }] };
    }
    // Remove these VLANs from any other instance first
    for (const k of Object.keys(sw.mstp.stagedInstanceVlanMap)) {
      const kNum = Number(k);
      if (kNum !== inst) {
        sw.mstp.stagedInstanceVlanMap[kNum] = sw.mstp.stagedInstanceVlanMap[kNum].filter(
          (v) => !vlans.includes(v)
        );
      }
    }
    const existing = sw.mstp.stagedInstanceVlanMap[inst] || [];
    sw.mstp.stagedInstanceVlanMap[inst] = Array.from(new Set([...existing, ...vlans])).sort((a, b) => a - b);
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'info', text: `Info: Mapped VLAN ${vlans.join(', ')} to MST instance ${inst}.` }],
    };
  }

  if (cmd === 'undo' && tokens[1] && matchPrefix(tokens[1], 'instance', 4) && tokens[2]) {
    const inst = Number(tokens[2]);
    delete sw.mstp.stagedInstanceVlanMap[inst];
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'info', text: `Info: Cleared staged mappings for instance ${inst}.` }],
    };
  }

  if (matchPrefix(cmd, 'active', 3)) {
    sw.mstp.activeRegionName = sw.mstp.stagedRegionName || sw.mstp.activeRegionName;
    sw.mstp.activeRevisionLevel = sw.mstp.stagedRevisionLevel;
    sw.mstp.activeInstanceVlanMap = JSON.parse(JSON.stringify(sw.mstp.stagedInstanceVlanMap));
    sw.mstp.regionActivated = true;
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [
        { type: 'success', text: 'Info: This operation may take a few seconds. Please wait for a moment...done.' },
      ],
    };
  }

  if (matchPrefix(cmd, 'check', 3)) {
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'output', text: formatDisplayStpRegion(sw) }],
    };
  }

  return {
    nextSwitch: sw,
    nextContext: ctx,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in mst-region view.` }],
  };
}

function handlePhysicalInterfaceCommand(
  sw: SwitchConfig,
  tokens: string[],
  ctx: Extract<CliContext, { view: 'interface' }>
): CliExecResult {
  const shortName = ctx.ifName.replace('GigabitEthernet', 'G');
  const iface = sw.interfaces[shortName];
  const cmd = tokens[0].toLowerCase();

  // eth-trunk <id>
  if (matchPrefix(cmd, 'eth-trunk', 3) && tokens[1]) {
    const tid = Number(tokens[1]);
    if (!Number.isInteger(tid) || tid < 0 || tid > 63) {
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid Eth-Trunk ID.' }] };
    }
    if (!sw.ethTrunks[tid]) {
      sw.ethTrunks[tid] = createDefaultEthTrunk(tid);
    }
    // Remove from previous eth-trunk if any
    if (iface.ethTrunkId !== null && sw.ethTrunks[iface.ethTrunkId]) {
      sw.ethTrunks[iface.ethTrunkId].members = sw.ethTrunks[iface.ethTrunkId].members.filter(
        (m) => m !== shortName
      );
    }
    iface.ethTrunkId = tid;
    if (!sw.ethTrunks[tid].members.includes(shortName)) {
      sw.ethTrunks[tid].members = [...sw.ethTrunks[tid].members, shortName].sort();
    }
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'success', text: `Info: ${iface.name} added to Eth-Trunk${tid}.` }],
    };
  }

  if (cmd === 'undo' && tokens[1]) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'eth-trunk', 3)) {
      if (iface.ethTrunkId !== null && sw.ethTrunks[iface.ethTrunkId]) {
        sw.ethTrunks[iface.ethTrunkId].members = sw.ethTrunks[iface.ethTrunkId].members.filter(
          (m) => m !== shortName
        );
      }
      iface.ethTrunkId = null;
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: `Info: Removed ${iface.name} from Eth-Trunk.` }] };
    }
    if (matchPrefix(sub, 'shutdown', 3)) {
      iface.shutdown = false;
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: `Info: ${iface.name} is administratively up.` }] };
    }
    if (matchPrefix(sub, 'stp', 3)) {
      iface.stpEdgedPort = false;
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: 'Info: STP edged-port disabled.' }] };
    }
    if (matchPrefix(sub, 'port', 1) && tokens[2] && matchPrefix(tokens[2], 'trunk', 1)) {
      const vlanIdx = tokens.findIndex((t, idx) => idx >= 3 && matchPrefix(t, 'vlan', 1));
      if (vlanIdx !== -1) {
        const list = parseVlanList(tokens.slice(vlanIdx + 1));
        if (list) {
          iface.trunkAllowedVlans = iface.trunkAllowedVlans.filter((v) => !list.includes(v));
          return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
        }
      }
    }
  }

  if (matchPrefix(cmd, 'shutdown', 3)) {
    iface.shutdown = true;
    return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: `Info: ${iface.name} is shutdown.` }] };
  }

  if (matchPrefix(cmd, 'description', 4)) {
    iface.description = tokens.slice(1).join(' ');
    return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
  }

  if (matchPrefix(cmd, 'stp', 3) && tokens[1] && matchPrefix(tokens[1], 'edged-port', 4)) {
    const flag = (tokens[2] || 'enable').toLowerCase();
    iface.stpEdgedPort = matchPrefix(flag, 'enable', 2);
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'success', text: `Info: STP edged-port ${iface.stpEdgedPort ? 'enabled' : 'disabled'} on ${iface.name}.` }],
    };
  }

  // Port commands (port link-type, port default vlan, port trunk allow-pass vlan)
  if (matchPrefix(cmd, 'port', 1) && tokens.length >= 3) {
    if (iface.ethTrunkId !== null) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [
          {
            type: 'error',
            text: `Error: ${iface.name} is a member of Eth-Trunk${iface.ethTrunkId}. Configure VLAN/trunk settings on Eth-Trunk${iface.ethTrunkId}.`,
          },
        ],
      };
    }

    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'link-type', 1)) {
      const lt = tokens[2].toLowerCase();
      if (matchPrefix(lt, 'access', 1)) {
        iface.linkType = 'access';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
      if (matchPrefix(lt, 'trunk', 1)) {
        iface.linkType = 'trunk';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
      if (matchPrefix(lt, 'hybrid', 1)) {
        iface.linkType = 'hybrid';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
    }

    if (matchPrefix(sub, 'default', 1) && matchPrefix(tokens[2], 'vlan', 1) && tokens[3]) {
      const vid = Number(tokens[3]);
      if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
        return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN ID.' }] };
      }
      if (!sw.vlans.includes(vid)) {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'error', text: `Error: VLAN ${vid} does not exist. Create it first with "vlan batch ${vid}".` }],
        };
      }
      if (iface.linkType !== 'access') {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'error', text: 'Error: Please configure "port link-type access" first.' }],
        };
      }
      iface.defaultVlan = vid;
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'success', text: `Info: ${iface.name} assigned to Access VLAN ${vid}.` }],
      };
    }

    if (
      matchPrefix(sub, 'trunk', 1) &&
      matchPrefix(tokens[2], 'allow-pass', 1) &&
      tokens[3] &&
      matchPrefix(tokens[3], 'vlan', 1) &&
      tokens.length >= 5
    ) {
      if (iface.linkType !== 'trunk') {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'error', text: 'Error: Please configure "port link-type trunk" first.' }],
        };
      }
      const vlans = parseVlanList(tokens.slice(4));
      if (!vlans || vlans.length === 0) {
        return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN list.' }] };
      }
      iface.trunkAllowedVlans = Array.from(new Set([...iface.trunkAllowedVlans, ...vlans])).sort((a, b) => a - b);
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'success', text: `Info: Trunk ${iface.name} allows VLANs ${iface.trunkAllowedVlans.join(' ')}.` }],
      };
    }
  }

  return {
    nextSwitch: sw,
    nextContext: ctx,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in ${iface.name} view.` }],
  };
}

function handleEthTrunkCommand(
  sw: SwitchConfig,
  tokens: string[],
  ctx: Extract<CliContext, { view: 'eth-trunk' }>
): CliExecResult {
  const trunk = sw.ethTrunks[ctx.trunkId];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'mode', 2) && tokens[1]) {
    const modeArg = tokens[1].toLowerCase();
    if (modeArg === 'lacp' || modeArg === 'lacp-static' || matchPrefix(modeArg, 'lacp-static', 4)) {
      trunk.mode = 'lacp-static';
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'success', text: `Info: Eth-Trunk${trunk.id} mode set to lacp-static.` }],
      };
    }
    if (matchPrefix(modeArg, 'manual', 3)) {
      trunk.mode = 'manual';
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} mode set to manual load-balance.` }],
      };
    }
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'error', text: 'Error: Valid modes are lacp-static (or lacp) and manual.' }],
    };
  }

  // trunkport GigabitEthernet 0/0/22 [to [GigabitEthernet] 0/0/23]
  if (matchPrefix(cmd, 'trunkport', 5) && tokens.length >= 2) {
    const added = parseTrunkportArgs(tokens.slice(1));
    if (!added || added.length === 0) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [
          { type: 'error', text: 'Error: Invalid trunkport syntax. Example: trunkport GigabitEthernet 0/0/22 to 0/0/23' },
        ],
      };
    }
    for (const shortName of added) {
      const iface = sw.interfaces[shortName];
      if (!iface) continue;
      if (iface.ethTrunkId !== null && iface.ethTrunkId !== trunk.id && sw.ethTrunks[iface.ethTrunkId]) {
        sw.ethTrunks[iface.ethTrunkId].members = sw.ethTrunks[iface.ethTrunkId].members.filter(
          (m) => m !== shortName
        );
      }
      iface.ethTrunkId = trunk.id;
      if (!trunk.members.includes(shortName)) {
        trunk.members.push(shortName);
      }
    }
    trunk.members.sort();
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [
        { type: 'success', text: `Info: Added ${added.join(', ')} to Eth-Trunk${trunk.id}.` },
      ],
    };
  }

  if (cmd === 'undo' && tokens[1]) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'trunkport', 5)) {
      const removed = parseTrunkportArgs(tokens.slice(2));
      if (removed) {
        trunk.members = trunk.members.filter((m) => !removed.includes(m));
        for (const shortName of removed) {
          if (sw.interfaces[shortName]?.ethTrunkId === trunk.id) {
            sw.interfaces[shortName].ethTrunkId = null;
          }
        }
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'info', text: `Info: Removed ${removed.join(', ')} from Eth-Trunk${trunk.id}.` }],
        };
      }
    }
    if (matchPrefix(sub, 'shutdown', 3)) {
      trunk.shutdown = false;
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} enabled.` }] };
    }
  }

  if (matchPrefix(cmd, 'shutdown', 3)) {
    trunk.shutdown = true;
    return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} is shutdown.` }] };
  }

  if (matchPrefix(cmd, 'port', 1) && tokens.length >= 3) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'link-type', 1)) {
      const lt = tokens[2].toLowerCase();
      if (matchPrefix(lt, 'trunk', 1)) {
        trunk.linkType = 'trunk';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
      if (matchPrefix(lt, 'access', 1)) {
        trunk.linkType = 'access';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
      if (matchPrefix(lt, 'hybrid', 1)) {
        trunk.linkType = 'hybrid';
        return { nextSwitch: sw, nextContext: ctx, outputLines: [] };
      }
    }
    if (
      matchPrefix(sub, 'trunk', 1) &&
      matchPrefix(tokens[2], 'allow-pass', 1) &&
      tokens[3] &&
      matchPrefix(tokens[3], 'vlan', 1) &&
      tokens.length >= 5
    ) {
      if (trunk.linkType !== 'trunk') {
        return {
          nextSwitch: sw,
          nextContext: ctx,
          outputLines: [{ type: 'error', text: 'Error: Please configure "port link-type trunk" on Eth-Trunk first.' }],
        };
      }
      const vlans = parseVlanList(tokens.slice(4));
      if (!vlans || vlans.length === 0) {
        return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN list.' }] };
      }
      trunk.trunkAllowedVlans = Array.from(new Set([...trunk.trunkAllowedVlans, ...vlans])).sort((a, b) => a - b);
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [
          { type: 'success', text: `Info: Eth-Trunk${trunk.id} allows VLANs ${trunk.trunkAllowedVlans.join(' ')}.` },
        ],
      };
    }
  }

  return {
    nextSwitch: sw,
    nextContext: ctx,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in Eth-Trunk${trunk.id} view.` }],
  };
}

function parseTrunkportArgs(args: string[]): string[] | null {
  const joined = args.join(' ').trim();
  // Range: GigabitEthernet 0/0/22 to [GigabitEthernet] 0/0/23
  const rangeMatch = joined.match(
    /^(?:gigabitethernet|gi|g)?\s*(0\/0\/\d+)\s+to\s+(?:gigabitethernet|gi|g)?\s*(0\/0\/\d+)$/i
  );
  if (rangeMatch) {
    const startNum = Number(rangeMatch[1].split('/')[2]);
    const endNum = Number(rangeMatch[2].split('/')[2]);
    if (startNum < 1 || endNum > 24 || endNum < startNum) return null;
    const list: string[] = [];
    for (let i = startNum; i <= endNum; i++) list.push(`G0/0/${i}`);
    return list;
  }
  // Single port
  const singleMatch = joined.match(/^(?:gigabitethernet|gi|g)?\s*(0\/0\/\d+)$/i);
  if (singleMatch) {
    const norm = normalizeGigabitPort(singleMatch[1]);
    return norm ? [norm.shortName] : null;
  }
  return null;
}

function handleVlanifCommand(
  sw: SwitchConfig,
  tokens: string[],
  ctx: Extract<CliContext, { view: 'vlanif' }>
): CliExecResult {
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'ip', 2) && tokens[1] && matchPrefix(tokens[1], 'address', 3) && tokens[2] && tokens[3]) {
    const ip = tokens[2];
    if (!parseIpv4(ip)) {
      return { nextSwitch: sw, nextContext: ctx, outputLines: [{ type: 'error', text: 'Error: Invalid IPv4 address.' }] };
    }
    const maskInfo = parseMaskOrPrefix(tokens[3]);
    if (!maskInfo) {
      return {
        nextSwitch: sw,
        nextContext: ctx,
        outputLines: [{ type: 'error', text: 'Error: Invalid subnet mask or prefix length (e.g. 255.255.255.0 or 24).' }],
      };
    }
    sw.vlanifs[ctx.vlanId] = {
      vlanId: ctx.vlanId,
      ip,
      mask: maskInfo.mask,
      prefixLen: maskInfo.prefixLen,
    };
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [
        { type: 'success', text: `Info: Vlanif${ctx.vlanId} IP configured as ${ip}/${maskInfo.prefixLen}.` },
      ],
    };
  }

  if (cmd === 'undo' && tokens[1] && matchPrefix(tokens[1], 'ip', 2)) {
    delete sw.vlanifs[ctx.vlanId];
    return {
      nextSwitch: sw,
      nextContext: ctx,
      outputLines: [{ type: 'info', text: `Info: Removed IP address from Vlanif${ctx.vlanId}.` }],
    };
  }

  return {
    nextSwitch: sw,
    nextContext: ctx,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in Vlanif${ctx.vlanId} view.` }],
  };
}

function formatDisplayThis(sw: SwitchConfig, ctx: CliContext): string {
  if (ctx.view === 'interface') {
    const shortName = ctx.ifName.replace('GigabitEthernet', 'G');
    const iface = sw.interfaces[shortName];
    const lines = ['#', `interface ${iface.name}`];
    if (iface.ethTrunkId !== null) lines.push(` eth-trunk ${iface.ethTrunkId}`);
    else {
      if (iface.linkType !== 'hybrid') lines.push(` port link-type ${iface.linkType}`);
      if (iface.linkType === 'access') lines.push(` port default vlan ${iface.defaultVlan}`);
      if (iface.linkType === 'trunk') lines.push(` port trunk allow-pass vlan ${iface.trunkAllowedVlans.join(' ')}`);
    }
    if (iface.stpEdgedPort) lines.push(' stp edged-port enable');
    if (iface.shutdown) lines.push(' shutdown');
    lines.push('#', 'return');
    return lines.join('\n');
  }
  if (ctx.view === 'eth-trunk') {
    const t = sw.ethTrunks[ctx.trunkId];
    const lines = ['#', `interface Eth-Trunk${t.id}`];
    if (t.linkType !== 'hybrid') lines.push(` port link-type ${t.linkType}`);
    if (t.linkType === 'trunk') lines.push(` port trunk allow-pass vlan ${t.trunkAllowedVlans.join(' ')}`);
    if (t.mode === 'lacp-static') lines.push(' mode lacp-static');
    lines.push('#', 'return');
    return lines.join('\n');
  }
  if (ctx.view === 'vlanif') {
    const vf = sw.vlanifs[ctx.vlanId];
    const lines = ['#', `interface Vlanif${ctx.vlanId}`];
    if (vf) lines.push(` ip address ${vf.ip} ${vf.mask}`);
    lines.push('#', 'return');
    return lines.join('\n');
  }
  if (ctx.view === 'mst-region') {
    return formatDisplayStpRegion(sw);
  }
  return formatCurrentConfig(sw);
}

function executeSwitchPing(
  srcSwId: SwitchId,
  targetIp: string,
  switches: Record<SwitchId, SwitchConfig>
): string {
  const srcSw = switches[srcSwId];
  const srcVfs = Object.values(srcSw.vlanifs);

  // Check local interface
  if (srcVfs.some((v) => v.ip === targetIp)) {
    return [
      `  PING ${targetIp}: 56  data bytes, press CTRL_C to break`,
      `    Reply from ${targetIp}: bytes=56 Sequence=1 ttl=255 time=1 ms`,
      `    Reply from ${targetIp}: bytes=56 Sequence=2 ttl=255 time=1 ms`,
      `    Reply from ${targetIp}: bytes=56 Sequence=3 ttl=255 time=1 ms`,
      `    Reply from ${targetIp}: bytes=56 Sequence=4 ttl=255 time=1 ms`,
      `  --- ${targetIp} ping statistics ---`,
      `    4 packet(s) transmitted, 4 packet(s) received, 0.00% packet loss`,
    ].join('\n');
  }

  // Check peer switch Vlanif in same VLAN
  for (const dstId of SWITCH_IDS) {
    if (dstId === srcSwId) continue;
    const dstSw = switches[dstId];
    const dstVf = Object.values(dstSw.vlanifs).find((v) => v.ip === targetIp);
    if (dstVf) {
      const hasMatchingVlanif = srcVfs.some((v) => v.vlanId === dstVf.vlanId);
      const sim = evaluateNetwork(switches, []);
      const linksUp =
        sim.connectivity.ethTrunk ||
        Object.values(sim.links).some((l) => l.state === 'forwarding' || l.state === 'dual-mstp');
      if (hasMatchingVlanif && linksUp) {
        return [
          `  PING ${targetIp}: 56  data bytes, press CTRL_C to break`,
          `    Reply from ${targetIp}: bytes=56 Sequence=1 ttl=255 time=2 ms`,
          `    Reply from ${targetIp}: bytes=56 Sequence=2 ttl=255 time=2 ms`,
          `    Reply from ${targetIp}: bytes=56 Sequence=3 ttl=255 time=1 ms`,
          `    Reply from ${targetIp}: bytes=56 Sequence=4 ttl=255 time=2 ms`,
          `  --- ${targetIp} ping statistics ---`,
          `    4 packet(s) transmitted, 4 packet(s) received, 0.00% packet loss`,
        ].join('\n');
      }
    }
  }

  return [
    `  PING ${targetIp}: 56  data bytes, press CTRL_C to break`,
    `    Request time out`,
    `    Request time out`,
    `    Request time out`,
    `    Request time out`,
    `  --- ${targetIp} ping statistics ---`,
    `    4 packet(s) transmitted, 0 packet(s) received, 100.00% packet loss`,
  ].join('\n');
}
