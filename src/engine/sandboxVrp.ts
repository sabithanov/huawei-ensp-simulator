import type {
  AclRule,
  SandboxCliContext,
  SandboxDevice,
  SandboxEthTrunkConfig,
  SandboxEvalResult,
  SandboxInterfaceConfig,
  SandboxLink,
  SandboxTerminalLine,
} from '../types/sandbox';
import {
  collectL3Interfaces,
  evaluateSandboxTopology,
  isSwitchKind,
  networkOf,
  simulateSandboxPing,
} from './sandboxEngine';

export interface SandboxCliExecResult {
  nextDevice: SandboxDevice;
  outputLines: Omit<SandboxTerminalLine, 'id'>[];
  clearScreen?: boolean;
  triggerSave?: boolean;
}

export function getSandboxCliPrompt(dev: SandboxDevice): string {
  const name = dev.name;
  const ctx = dev.cliContext;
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
    case 'ip-pool':
      return `[${name}-ip-pool-${ctx.poolName}]`;
    case 'ospf':
      return `[${name}-ospf-${ctx.processId}]`;
    case 'ospf-area':
      return `[${name}-ospf-${ctx.processId}-area-${ctx.areaId}]`;
    case 'rip':
      return `[${name}-rip-${ctx.processId}]`;
    case 'acl':
      return `[${name}-acl-${ctx.aclNumber >= 3000 ? 'adv' : 'basic'}-${ctx.aclNumber}]`;
    case 'port-group':
      return `[${name}-port-group]`;
    case 'aaa':
      return `[${name}-aaa]`;
    case 'user-interface':
      return `[${name}-ui-${ctx.uiName}]`;
  }
}

function matchPrefix(input: string, full: string, minLen = 1): boolean {
  const low = input.toLowerCase();
  const target = full.toLowerCase();
  return low.length >= minLen && target.startsWith(low);
}

function cloneDevice(d: SandboxDevice): SandboxDevice {
  const c = JSON.parse(JSON.stringify(d)) as SandboxDevice;
  // Ensure extended fields exist even for older persisted devices
  c.dhcpEnabled = c.dhcpEnabled ?? false;
  c.dhcpPools = c.dhcpPools ?? {};
  c.dhcpLeases = c.dhcpLeases ?? [];
  c.ospfProcesses = c.ospfProcesses ?? {};
  c.ripProcesses = c.ripProcesses ?? {};
  c.acls = c.acls ?? {};
  c.natStatics = c.natStatics ?? [];
  c.lldpEnabled = c.lldpEnabled ?? true;
  c.infoCenterEnabled = c.infoCenterEnabled ?? true;
  c.aaaUsers = c.aaaUsers ?? {};
  return c;
}

function parseIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function parseMaskOrPrefix(raw: string): { mask: string; prefixLen: number } | null {
  if (/^\d+$/.test(raw)) {
    const prefix = Number(raw);
    if (prefix < 0 || prefix > 32) return null;
    const maskInt = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    const mask = [(maskInt >>> 24) & 255, (maskInt >>> 16) & 255, (maskInt >>> 8) & 255, maskInt & 255].join('.');
    return { mask, prefixLen: prefix };
  }
  if (!parseIpv4(raw)) return null;
  const parts = raw.split('.').map(Number);
  const bits = parts.map((n) => n.toString(2).padStart(8, '0')).join('');
  if (!/^1*0*$/.test(bits)) return null;
  const prefixLen = bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
  return { mask: raw, prefixLen };
}

function parseVlanList(tokens: string[]): number[] | null {
  const result = new Set<number>();
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i].toLowerCase();
    if (tok === 'all') {
      for (const v of [1, 10, 20, 30, 40, 50, 100, 200]) result.add(v);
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

function formatAreaId(raw: string): string {
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  return raw;
}

function createEthTrunk(id: number): SandboxEthTrunkConfig {
  return {
    id,
    mode: 'manual',
    members: [],
    linkType: 'hybrid',
    defaultVlan: 1,
    trunkAllowedVlans: [1],
    shutdown: false,
  };
}

function normalizePortRange(dev: SandboxDevice, args: string[]): string[] {
  const joined = args.join(' ').trim();
  const rangeMatch = joined.match(
    /^(?:gigabitethernet|gi|g)?\s*(0\/0\/\d+)\s+to\s+(?:gigabitethernet|gi|g)?\s*(0\/0\/\d+)$/i
  );
  if (rangeMatch) {
    const s = Number(rangeMatch[1].split('/')[2]);
    const e = Number(rangeMatch[2].split('/')[2]);
    const out: string[] = [];
    for (let i = s; i <= e; i++) {
      if (dev.interfaces[`G0/0/${i}`]) out.push(`G0/0/${i}`);
    }
    return out;
  }
  // Space-separated list of ports
  const out: string[] = [];
  for (const tok of args) {
    const cleaned = tok.replace(/^gigabitethernet/i, '').replace(/^gi/i, '').replace(/^g/i, '');
    const m = cleaned.match(/^0\/0\/(\d+)$/);
    if (m && dev.interfaces[`G0/0/${Number(m[1])}`]) {
      out.push(`G0/0/${Number(m[1])}`);
    }
  }
  return out;
}

export function getSandboxContextualHelp(dev: SandboxDevice): string[] {
  const isRouter = dev.kind === 'router';
  const common = [
    '  display current-configuration    Show full running configuration (dis cu)',
    '  display interface brief          Show physical ports UP/DOWN (dis int b)',
    '  display ip interface brief       Show Layer-3 IP addresses (dis ip int b)',
    '  display ip routing-table         Show Direct/Static/OSPF/RIP routes',
    '  display ip pool [name <n>]       Show DHCP pools & active leases',
    '  display ospf peer [brief]        Show OSPF Full adjacencies',
    '  display vrrp [brief]             Show VRRP virtual gateway groups',
    '  display acl all                  Show ACL rules',
    '  display lldp neighbor            Show connected physical neighbors',
    '  display arp | display mac-address | display version',
    ...(!isRouter
      ? [
          '  display vlan                     Show VLAN membership table',
          '  display eth-trunk                Show Eth-Trunk LACP status',
          '  display stp brief                Show STP/MSTP port roles & states',
        ]
      : ['  display nat outbound | static    Show NAT rules']),
    '  ping <ip>                        ICMP ping across topology',
    '  clear                            Clear terminal output',
  ];

  switch (dev.cliContext.view) {
    case 'user':
      return [
        'User view commands:',
        '  system-view (sy / sys)           Enter system configuration view',
        '  save (sa)                        Save running configuration',
        '  reboot                           Restart device',
        ...common,
      ];
    case 'system':
      return [
        'System view commands:',
        '  sysname <name>                   Rename device',
        '  undo info-center enable          Disable console log popups',
        '  dhcp enable                      Enable DHCP server globally',
        '  ip pool <name>                   Create/enter DHCP IP pool',
        '  ospf [<id>] [router-id <ip>]     Configure OSPF routing',
        '  rip [<id>]                       Configure RIPv2 routing',
        '  acl [number] <2000-3999>         Configure Basic/Advanced ACL',
        '  ip route-static <dst> <m> <nh>   Add IPv4 static route',
        '  interface GigabitEthernet 0/0/x[.vid] | LoopBack <n>',
        ...(!isRouter
          ? [
              '  vlan <id> | vlan batch <ids...>  Create VLAN(s)',
              '  port-group group-member g0/0/x to g0/0/y',
              '  interface Eth-Trunk <id> | interface Vlanif <id>',
              '  stp mode mstp|rstp|stp | stp root primary | stp region-configuration',
            ]
          : ['  nat static global <g-ip> inside <i-ip>']),
        '  aaa | user-interface console 0 | vty 0 4 | lldp enable',
        '  quit (q) | return (Ctrl+Z)',
      ];
    case 'ip-pool':
      return [
        'DHCP IP Pool commands:',
        '  network <ip> mask <mask|prefix>  Set DHCP pool subnet',
        '  gateway-list <ip>                Set default gateway for clients',
        '  dns-list <ip>                    Set DNS server for clients',
        '  excluded-ip-address <s-ip> [e-ip] Exclude static IPs from DHCP',
        '  lease day <d> | lease unlimited  Set lease duration',
        '  static-bind ip-address <ip> mac-address <mac>',
        '  quit | return',
      ];
    case 'ospf':
      return ['OSPF view commands:', '  area <id>                        Enter OSPF area view (e.g. area 0)', '  quit | return'];
    case 'ospf-area':
      return ['OSPF area commands:', '  network <ip> <wildcard>          Advertise subnet (e.g. network 192.168.10.0 0.0.0.255)', '  quit | return'];
    case 'rip':
      return ['RIP view commands:', '  version 2', '  undo summary', '  network <ip>', '  quit | return'];
    case 'acl':
      return ['ACL commands:', '  rule [<id>] permit|deny [ip|icmp|tcp|udp] [source <ip> <wild>|any] [destination <ip> <wild>|any]', '  undo rule <id>', '  quit | return'];
    case 'port-group':
      return [
        'Port-Group bulk commands (applies to all group members):',
        '  port link-type access|trunk|hybrid',
        '  port default vlan <id>',
        '  port trunk allow-pass vlan <ids|all>',
        '  stp edged-port enable',
        '  eth-trunk <id>',
        '  shutdown | undo shutdown',
        '  quit | return',
      ];
    case 'interface':
      return [
        'Interface commands:',
        ...(isRouter
          ? [
              '  ip address <ip> <mask|prefix>    Assign IPv4 address',
              '  dot1q termination vid <id>       Enable 802.1Q sub-interface (RoaS)',
              '  arp broadcast enable             Enable ARP broadcast on sub-interface',
              '  dhcp select global|interface|relay',
              '  dhcp relay server-ip <ip>',
              '  vrrp vrid <id> virtual-ip <ip> | priority <n>',
              '  nat outbound <acl-num>',
              '  traffic-filter inbound|outbound acl <num>',
            ]
          : [
              '  port link-type access|trunk|hybrid',
              '  port default vlan <id>',
              '  port trunk allow-pass vlan <ids|all>',
              '  port hybrid untagged|tagged vlan <ids>',
              '  eth-trunk <id>',
              '  stp edged-port enable',
              '  traffic-filter inbound|outbound acl <num>',
            ]),
        '  shutdown | undo shutdown | description <text> | display this',
      ];
    case 'vlanif':
      return [
        'Vlanif commands:',
        '  ip address <ip> <mask|prefix>',
        '  dhcp select global | interface | relay',
        '  dhcp relay server-ip <ip>',
        '  dhcp server dns-list <ip>',
        '  vrrp vrid <id> virtual-ip <ip> | priority <n>',
        '  traffic-filter inbound|outbound acl <num>',
        '  shutdown | undo shutdown | display this',
      ];
    case 'eth-trunk':
      return [
        'Eth-Trunk commands:',
        '  mode lacp-static | mode manual',
        '  trunkport GigabitEthernet 0/0/x to 0/0/y',
        '  port link-type trunk|access',
        '  port trunk allow-pass vlan <ids|all>',
        '  max active-linknumber <n> | lacp preempt enable',
      ];
    case 'mst-region':
      return ['MST region commands:', '  region-name <name>', '  revision-level <n>', '  instance <id> vlan <ids>', '  active region-configuration', '  check region-configuration'];
    default:
      return ['Commands:', '  quit | return', ...common];
  }
}

export function getSandboxAutocomplete(input: string, dev: SandboxDevice): string[] {
  const isRouter = dev.kind === 'router';
  const map: Record<SandboxCliContext['view'], string[]> = {
    user: [
      'system-view',
      'save',
      'display current-configuration',
      'display interface brief',
      'display ip interface brief',
      'display ip routing-table',
      'display ip pool',
      'display lldp neighbor',
      'display ospf peer',
      'display vrrp brief',
      'display acl all',
      'display arp',
      'display version',
      ...(isRouter ? ['display nat outbound'] : ['display vlan', 'display eth-trunk', 'display stp brief', 'display stp region-configuration']),
      'ping ',
      'clear',
    ],
    system: [
      'sysname ',
      'dhcp enable',
      'ip pool ',
      'ip route-static ',
      'ospf 1',
      'rip 1',
      'acl 2000',
      'acl 3000',
      'undo info-center enable',
      'lldp enable',
      'interface GigabitEthernet 0/0/',
      'interface LoopBack 0',
      'aaa',
      'user-interface console 0',
      'user-interface vty 0 4',
      ...(isRouter
        ? ['nat static global ']
        : [
            'vlan batch ',
            'vlan ',
            'port-group group-member GigabitEthernet 0/0/',
            'interface Eth-Trunk 1',
            'interface Vlanif ',
            'stp mode mstp',
            'stp enable',
            'stp root primary',
            'stp region-configuration',
            'stp instance 1 root primary',
            'stp instance 2 root primary',
          ]),
      'display current-configuration',
      'quit',
      'return',
    ],
    'ip-pool': [
      'network ',
      'gateway-list ',
      'dns-list ',
      'excluded-ip-address ',
      'lease day ',
      'static-bind ip-address ',
      'display this',
      'quit',
    ],
    ospf: ['area 0', 'quit', 'return'],
    'ospf-area': ['network ', 'quit', 'return'],
    rip: ['version 2', 'undo summary', 'network ', 'quit', 'return'],
    acl: ['rule permit ', 'rule deny ', 'undo rule ', 'display this', 'quit'],
    'port-group': [
      'port link-type access',
      'port link-type trunk',
      'port default vlan ',
      'port trunk allow-pass vlan ',
      'stp edged-port enable',
      'eth-trunk ',
      'shutdown',
      'undo shutdown',
      'quit',
    ],
    interface: [
      ...(isRouter
        ? [
            'ip address ',
            'dot1q termination vid ',
            'arp broadcast enable',
            'dhcp select global',
            'dhcp select interface',
            'dhcp select relay',
            'dhcp relay server-ip ',
            'vrrp vrid 1 virtual-ip ',
            'nat outbound ',
            'traffic-filter inbound acl ',
          ]
        : [
            'port link-type access',
            'port link-type trunk',
            'port link-type hybrid',
            'port default vlan ',
            'port trunk allow-pass vlan ',
            'port hybrid untagged vlan ',
            'port hybrid tagged vlan ',
            'eth-trunk ',
            'stp edged-port enable',
            'traffic-filter inbound acl ',
          ]),
      'shutdown',
      'undo shutdown',
      'description ',
      'display this',
      'quit',
    ],
    'eth-trunk': ['mode lacp-static', 'mode manual', 'trunkport GigabitEthernet 0/0/', 'port link-type trunk', 'port trunk allow-pass vlan ', 'max active-linknumber ', 'display this', 'quit'],
    vlanif: ['ip address ', 'dhcp select global', 'dhcp select interface', 'dhcp select relay', 'dhcp relay server-ip ', 'dhcp server dns-list ', 'vrrp vrid 1 virtual-ip ', 'vrrp vrid 1 priority ', 'traffic-filter inbound acl ', 'shutdown', 'undo shutdown', 'display this', 'quit'],
    'mst-region': ['region-name ', 'revision-level ', 'instance 1 vlan ', 'instance 2 vlan ', 'active region-configuration', 'check region-configuration', 'quit'],
    vlan: ['quit', 'return', 'display vlan'],
    aaa: ['local-user ', 'quit'],
    'user-interface': ['authentication-mode password', 'authentication-mode aaa', 'set authentication password cipher ', 'protocol inbound all', 'quit'],
  };

  const trimmed = input.trimStart().toLowerCase();
  if (!trimmed) return [];
  return (map[dev.cliContext.view] || []).filter((c) => c.toLowerCase().startsWith(trimmed));
}

export function formatSandboxCurrentConfig(dev: SandboxDevice): string {
  const lines = ['#', `sysname ${dev.name}`, '#'];
  if (!dev.infoCenterEnabled) lines.push('undo info-center enable');
  if (dev.dhcpEnabled) lines.push('dhcp enable');
  if (dev.lldpEnabled) lines.push('lldp enable');

  if (isSwitchKind(dev.kind)) {
    const extraVlans = dev.vlans.filter((v) => v !== 1).sort((a, b) => a - b);
    if (extraVlans.length > 0) lines.push('#', `vlan batch ${extraVlans.join(' ')}`);
    lines.push('#', `stp mode ${dev.mstp.mode}`);
    if (!dev.mstp.enabled) lines.push('stp disable');
    for (const [instStr, role] of Object.entries(dev.mstp.instanceRootRoles)) {
      const inst = Number(instStr);
      if (role === 'primary') lines.push(inst === 0 ? 'stp root primary' : `stp instance ${inst} root primary`);
      else if (role === 'secondary') lines.push(inst === 0 ? 'stp root secondary' : `stp instance ${inst} root secondary`);
      else if (dev.mstp.instancePriorities[inst] !== undefined && dev.mstp.instancePriorities[inst] !== 32768) {
        lines.push(inst === 0 ? `stp priority ${dev.mstp.instancePriorities[inst]}` : `stp instance ${inst} priority ${dev.mstp.instancePriorities[inst]}`);
      }
    }
    if (dev.mstp.activeRegionName || dev.mstp.stagedRegionName) {
      lines.push('#', 'stp region-configuration');
      const rName = dev.mstp.activeRegionName || dev.mstp.stagedRegionName;
      if (rName) lines.push(` region-name ${rName}`);
      const map = dev.mstp.regionActivated ? dev.mstp.activeInstanceVlanMap : dev.mstp.stagedInstanceVlanMap;
      for (const inst of Object.keys(map).map(Number).sort((a, b) => a - b)) {
        if (map[inst].length > 0) lines.push(` instance ${inst} vlan ${map[inst].join(' ')}`);
      }
      if (dev.mstp.regionActivated) lines.push(' active region-configuration');
    }
  }

  // DHCP Pools
  for (const pool of Object.values(dev.dhcpPools || {})) {
    lines.push('#', `ip pool ${pool.name}`);
    if (pool.gateway) lines.push(` gateway-list ${pool.gateway}`);
    if (pool.network && pool.mask) lines.push(` network ${pool.network} mask ${pool.mask}`);
    for (const ex of pool.excludedRanges) {
      lines.push(ex.start === ex.end ? ` excluded-ip-address ${ex.start}` : ` excluded-ip-address ${ex.start} ${ex.end}`);
    }
    if (pool.dnsList.length > 0) lines.push(` dns-list ${pool.dnsList.join(' ')}`);
    if (pool.leaseDays !== 1) lines.push(` lease day ${pool.leaseDays}`);
  }

  // ACLs
  for (const acl of Object.values(dev.acls || {}).sort((a, b) => a.number - b.number)) {
    lines.push('#', `acl number ${acl.number}`);
    for (const r of [...acl.rules].sort((a, b) => a.id - b.id)) {
      const src = r.sourceIp && r.sourceIp !== 'any' ? ` source ${r.sourceIp} ${r.sourceWildcard || '0.0.0.0'}` : '';
      const dst = r.destIp && r.destIp !== 'any' ? ` destination ${r.destIp} ${r.destWildcard || '0.0.0.0'}` : '';
      lines.push(` rule ${r.id} ${r.action} ${r.protocol}${src}${dst}`);
    }
  }

  // Vlanifs
  for (const vf of Object.values(dev.vlanifs || {}).sort((a, b) => a.vlanId - b.vlanId)) {
    lines.push('#', `interface Vlanif${vf.vlanId}`);
    lines.push(` ip address ${vf.ip} ${vf.mask}`);
    if (vf.dhcpSelect) lines.push(` dhcp select ${vf.dhcpSelect}`);
    if (vf.dhcpRelayServerIp) lines.push(` dhcp relay server-ip ${vf.dhcpRelayServerIp}`);
    if (vf.dhcpDnsList?.length) lines.push(` dhcp server dns-list ${vf.dhcpDnsList.join(' ')}`);
    for (const vg of Object.values(vf.vrrpGroups || {})) {
      lines.push(` vrrp vrid ${vg.vrid} virtual-ip ${vg.virtualIp}`);
      if (vg.priority !== 100) lines.push(` vrrp vrid ${vg.vrid} priority ${vg.priority}`);
    }
    if (vf.trafficFilterIn) lines.push(` traffic-filter inbound acl ${vf.trafficFilterIn}`);
    if (vf.trafficFilterOut) lines.push(` traffic-filter outbound acl ${vf.trafficFilterOut}`);
    if (vf.shutdown) lines.push(' shutdown');
  }

  // Eth-Trunks
  for (const t of Object.values(dev.ethTrunks || {}).sort((a, b) => a.id - b.id)) {
    lines.push('#', `interface Eth-Trunk${t.id}`);
    if (t.linkType !== 'hybrid') lines.push(` port link-type ${t.linkType}`);
    if (t.linkType === 'trunk') lines.push(` port trunk allow-pass vlan ${t.trunkAllowedVlans.join(' ')}`);
    if (t.mode === 'lacp-static') lines.push(' mode lacp-static');
    if (t.maxActiveLinkNumber) lines.push(` max active-linknumber ${t.maxActiveLinkNumber}`);
    if (t.shutdown) lines.push(' shutdown');
  }

  // Interfaces (Physical, Sub-interfaces, LoopBack)
  for (const iface of Object.values(dev.interfaces || {})) {
    const custom =
      iface.ip ||
      iface.dot1qVid ||
      iface.dhcpSelect ||
      iface.natOutboundAcl ||
      iface.trafficFilterIn ||
      iface.trafficFilterOut ||
      Object.keys(iface.vrrpGroups || {}).length > 0 ||
      iface.ethTrunkId !== null ||
      (isSwitchKind(dev.kind) && (iface.linkType !== 'hybrid' || iface.defaultVlan !== 1 || iface.hybridUntaggedVlans?.length || iface.hybridTaggedVlans?.length)) ||
      iface.stpEdgedPort ||
      iface.shutdown ||
      iface.description;
    if (!custom) continue;
    lines.push('#', `interface ${iface.name}`);
    if (iface.description) lines.push(` description ${iface.description}`);
    if (iface.dot1qVid) lines.push(` dot1q termination vid ${iface.dot1qVid}`);
    if (iface.ip && iface.mask) lines.push(` ip address ${iface.ip} ${iface.mask}`);
    if (iface.arpBroadcastEnable) lines.push(' arp broadcast enable');
    if (iface.dhcpSelect) lines.push(` dhcp select ${iface.dhcpSelect}`);
    if (iface.dhcpRelayServerIp) lines.push(` dhcp relay server-ip ${iface.dhcpRelayServerIp}`);
    if (iface.dhcpDnsList?.length) lines.push(` dhcp server dns-list ${iface.dhcpDnsList.join(' ')}`);
    for (const vg of Object.values(iface.vrrpGroups || {})) {
      lines.push(` vrrp vrid ${vg.vrid} virtual-ip ${vg.virtualIp}`);
      if (vg.priority !== 100) lines.push(` vrrp vrid ${vg.vrid} priority ${vg.priority}`);
    }
    if (iface.natOutboundAcl) lines.push(` nat outbound ${iface.natOutboundAcl}`);
    if (iface.trafficFilterIn) lines.push(` traffic-filter inbound acl ${iface.trafficFilterIn}`);
    if (iface.trafficFilterOut) lines.push(` traffic-filter outbound acl ${iface.trafficFilterOut}`);
    if (iface.ethTrunkId !== null) lines.push(` eth-trunk ${iface.ethTrunkId}`);
    else if (isSwitchKind(dev.kind)) {
      if (iface.linkType !== 'hybrid') lines.push(` port link-type ${iface.linkType}`);
      if (iface.linkType === 'access' && iface.defaultVlan !== 1) lines.push(` port default vlan ${iface.defaultVlan}`);
      if (iface.linkType === 'trunk') lines.push(` port trunk allow-pass vlan ${iface.trunkAllowedVlans.join(' ')}`);
      if (iface.hybridUntaggedVlans?.length) lines.push(` port hybrid untagged vlan ${iface.hybridUntaggedVlans.join(' ')}`);
      if (iface.hybridTaggedVlans?.length) lines.push(` port hybrid tagged vlan ${iface.hybridTaggedVlans.join(' ')}`);
    }
    if (iface.stpEdgedPort) lines.push(' stp edged-port enable');
    if (iface.shutdown) lines.push(' shutdown');
  }

  // OSPF
  for (const proc of Object.values(dev.ospfProcesses || {})) {
    lines.push('#', proc.routerId ? `ospf ${proc.processId} router-id ${proc.routerId}` : `ospf ${proc.processId}`);
    for (const area of Object.values(proc.areas)) {
      lines.push(` area ${area.areaId}`);
      for (const n of area.networks) lines.push(`  network ${n.network} ${n.wildcard}`);
    }
  }

  // RIP
  for (const rip of Object.values(dev.ripProcesses || {})) {
    lines.push('#', `rip ${rip.processId}`);
    if (rip.undoSummary) lines.push(' undo summary');
    lines.push(` version ${rip.version}`);
    for (const n of rip.networks) lines.push(` network ${n}`);
  }

  // Static routes & NAT static
  if (dev.staticRoutes.length > 0 || dev.natStatics.length > 0) {
    lines.push('#');
    for (const r of dev.staticRoutes) {
      lines.push(`ip route-static ${r.destination} ${r.mask} ${r.nextHop}${r.preference && r.preference !== 60 ? ` preference ${r.preference}` : ''}`);
    }
    for (const ns of dev.natStatics) {
      lines.push(`nat static global ${ns.globalIp} inside ${ns.insideIp}`);
    }
  }

  lines.push('#', 'return');
  return lines.join('\n');
}

export function executeSandboxVrpCommand(
  rawCommand: string,
  deviceId: string,
  allDevices: SandboxDevice[],
  links: SandboxLink[]
): SandboxCliExecResult {
  const original = allDevices.find((d) => d.id === deviceId)!;
  const dev = cloneDevice(original);
  const trimmed = rawCommand.trim();

  if (!trimmed) return { nextDevice: dev, outputLines: [] };

  const tokens = trimmed.split(/\s+/);
  const cmd = tokens[0].toLowerCase();

  if (cmd === 'clear' || cmd === 'cls') {
    return { nextDevice: dev, outputLines: [], clearScreen: true };
  }
  if (cmd === '?' || cmd === 'help') {
    return { nextDevice: dev, outputLines: getSandboxContextualHelp(dev).map((text) => ({ type: 'info', text })) };
  }

  // Global: return
  if (matchPrefix(cmd, 'return', 3)) {
    dev.cliContext = { view: 'user' };
    return { nextDevice: dev, outputLines: [] };
  }

  // Global: quit
  if (matchPrefix(cmd, 'quit', 1)) {
    if (dev.cliContext.view === 'user') {
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Already in user view.' }] };
    }
    if (dev.cliContext.view === 'ospf-area') {
      dev.cliContext = { view: 'ospf', processId: dev.cliContext.processId };
      return { nextDevice: dev, outputLines: [] };
    }
    dev.cliContext = dev.cliContext.view === 'system' ? { view: 'user' } : { view: 'system' };
    return { nextDevice: dev, outputLines: [] };
  }

  // Global: display (accepts `di` / `dis` / `display`, supports `| include`, `| begin`, `section`)
  if (matchPrefix(cmd, 'display', 2)) {
    const pipeIdx = tokens.indexOf('|');
    const cleanTokens = pipeIdx !== -1 ? tokens.slice(0, pipeIdx) : tokens;
    const updatedList = allDevices.map((d) => (d.id === dev.id ? dev : d));
    const evalRes = evaluateSandboxTopology(updatedList, links);
    let out = handleDisplay(dev, cleanTokens.slice(1), updatedList, links, evalRes);
    if (pipeIdx !== -1 && tokens[pipeIdx + 1] && tokens[pipeIdx + 2]) {
      const mode = tokens[pipeIdx + 1].toLowerCase();
      const kw = tokens.slice(pipeIdx + 2).join(' ').toLowerCase();
      out = out.map((o) => {
        const lines = o.text.split('\n');
        if (matchPrefix(mode, 'include', 2)) {
          return { ...o, text: lines.filter((l) => l.toLowerCase().includes(kw)).join('\n') || '(no matching lines)' };
        }
        if (matchPrefix(mode, 'begin', 2)) {
          const idx = lines.findIndex((l) => l.toLowerCase().includes(kw));
          return { ...o, text: idx >= 0 ? lines.slice(idx).join('\n') : '(pattern not found)' };
        }
        return o;
      });
    }
    return { nextDevice: dev, outputLines: out };
  }

  // Global: ping (also accepts domain google.com / lab.local)
  if (matchPrefix(cmd, 'ping', 4)) {
    const rawTarget = tokens[1];
    const ip =
      rawTarget?.toLowerCase() === 'google.com'
        ? '8.8.8.8'
        : rawTarget?.toLowerCase() === 'lab.local'
          ? '172.16.128.80'
          : rawTarget;
    if (!ip || !parseIpv4(ip)) {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid IPv4 address. Usage: ping <ip-address>' }] };
    }
    const updatedList = allDevices.map((d) => (d.id === dev.id ? dev : d));
    const evalRes = evaluateSandboxTopology(updatedList, links);
    const res = simulateSandboxPing(dev.id, ip, updatedList, links, evalRes);
    const lines = [
      `  PING ${ip}: 56  data bytes, press CTRL_C to break`,
      ...(res.success
        ? res.rttMs.map((ms, i) => `    Reply from ${ip}: bytes=56 Sequence=${i + 1} ttl=${res.ttl} time=${ms} ms`)
        : ['    Request time out', '    Request time out', '    Request time out', '    Request time out']),
      `  --- ${ip} ping statistics ---`,
      res.success
        ? `    4 packet(s) transmitted, 4 packet(s) received, 0.00% packet loss`
        : `    4 packet(s) transmitted, 0 packet(s) received, 100.00% packet loss`,
      `  [Path] ${res.hops.join(' → ')} (${res.reason})`,
    ];
    return { nextDevice: dev, outputLines: [{ type: res.success ? 'success' : 'error', text: lines.join('\n') }] };
  }

  // USER VIEW
  if (dev.cliContext.view === 'user') {
    if (matchPrefix(cmd, 'system-view', 2)) {
      dev.cliContext = { view: 'system' };
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Enter system view, return user view with Ctrl+Z.' }] };
    }
    if (matchPrefix(cmd, 'undo', 2) && tokens[1] && matchPrefix(tokens[1], 'terminal', 2)) {
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Current terminal monitor is off.' }] };
    }
    if (matchPrefix(cmd, 'terminal', 3)) {
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Current terminal monitor is on.' }] };
    }
    if (matchPrefix(cmd, 'save', 2)) {
      return {
        nextDevice: dev,
        triggerSave: true,
        outputLines: [
          { type: 'success', text: 'The current configuration will be written to the device.\nSave the configuration successfully.' },
        ],
      };
    }
    if (cmd === 'dir') {
      return {
        nextDevice: dev,
        outputLines: [{ type: 'output', text: 'Directory of flash:/\n  Idx  Attr     Size(Byte)  FileName\n    0  -rw-           1024  vrpcfg.zip\n    1  -rw-            256  file1.txt' }],
      };
    }
    if ((cmd === 'ftp' || cmd === 'tftp' || cmd === 'stelnet' || cmd === 'telnet') && tokens[1]) {
      const updatedList = allDevices.map((d) => (d.id === dev.id ? dev : d));
      const evalRes = evaluateSandboxTopology(updatedList, links);
      const pingRes = simulateSandboxPing(dev.id, tokens[1], updatedList, links, evalRes);
      if (!pingRes.success) {
        return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Failed to connect to ${tokens[1]} (${pingRes.reason}).` }] };
      }
      if (cmd === 'tftp') {
        const op = tokens[2] || 'get';
        const file = tokens[3] || 'f1.conf';
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `TFTP: ${op === 'put' ? 'Uploading' : 'Downloading'} "${file}" (${tokens[1]}) successfully.` }] };
      }
      if (cmd === 'ftp') {
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `220 FTP server (${tokens[1]}) ready. Transfer test OK.` }] };
      }
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `${cmd.toUpperCase()} session to ${tokens[1]} established successfully (path: ${pingRes.hops.join(' → ')}).` }] };
    }
    if (matchPrefix(cmd, 'reboot', 3)) {
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: ${dev.name} rebooted cleanly. All saved configurations loaded.` }] };
    }
    return {
      nextDevice: dev,
      outputLines: [{ type: 'error', text: `Error: Unrecognized command "${trimmed}" in user view.` }],
    };
  }

  // Direct `interface ...` jump from any config view
  if (matchPrefix(cmd, 'interface', 2) && tokens.length >= 2) {
    return handleInterfaceJump(dev, tokens.slice(1));
  }

  // Dispatch sub-views
  switch (dev.cliContext.view) {
    case 'mst-region':
      return handleMstRegion(dev, tokens);
    case 'interface':
      return handlePhysicalInterface(dev, tokens);
    case 'eth-trunk':
      return handleEthTrunk(dev, tokens);
    case 'vlanif':
      return handleVlanif(dev, tokens);
    case 'ip-pool':
      return handleIpPool(dev, tokens);
    case 'ospf':
      return handleOspfView(dev, tokens);
    case 'ospf-area':
      return handleOspfAreaView(dev, tokens);
    case 'rip':
      return handleRipView(dev, tokens);
    case 'acl':
      return handleAclView(dev, tokens);
    case 'port-group':
      return handlePortGroupView(dev, tokens);
    case 'aaa':
      return handleAaaView(dev, tokens);
    case 'user-interface': {
      if (matchPrefix(cmd, 'authentication-mode', 4) && tokens[1]) {
        dev.vtyAuthMode = tokens[1];
      }
      return {
        nextDevice: dev,
        outputLines: [{ type: 'success', text: `Info: User-interface command "${trimmed}" applied.` }],
      };
    }
    case 'vlan': {
      if (matchPrefix(cmd, 'description', 4)) {
        return { nextDevice: dev, outputLines: [] };
      }
      break;
    }
    default:
      break;
  }

  // SYSTEM / VLAN VIEW COMMANDS
  if (matchPrefix(cmd, 'sysname', 4) && tokens[1]) {
    dev.name = tokens[1];
    dev.cliContext = { view: 'system' };
    return { nextDevice: dev, outputLines: [] };
  }

  // dhcp enable
  if (matchPrefix(cmd, 'dhcp', 2) && tokens[1] && matchPrefix(tokens[1], 'enable', 2)) {
    dev.dhcpEnabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: The operation may take a few seconds. Please wait for a moment.done. (DHCP enabled)' }] };
  }

  // ip pool <name>
  if (matchPrefix(cmd, 'ip', 2) && tokens[1] && matchPrefix(tokens[1], 'pool', 2) && tokens[2]) {
    const poolName = tokens[2];
    if (!dev.dhcpPools[poolName]) {
      dev.dhcpPools[poolName] = { name: poolName, dnsList: [], excludedRanges: [], leaseDays: 1, staticBinds: {} };
    }
    dev.cliContext = { view: 'ip-pool', poolName };
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: It's successful to create an IP address pool "${poolName}".` }] };
  }

  // ip route-static <dst> <mask> <next-hop> [preference <p>]
  if (matchPrefix(cmd, 'ip', 2) && tokens[1] && matchPrefix(tokens[1], 'route-static', 4)) {
    const dst = tokens[2];
    const maskRaw = tokens[3];
    const nh = tokens[4];
    if (!dst || !maskRaw || !nh || !parseIpv4(dst) || !parseIpv4(nh)) {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: ip route-static <dest-network> <mask|prefix> <next-hop-ip>' }] };
    }
    const maskInfo = parseMaskOrPrefix(maskRaw);
    if (!maskInfo) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid subnet mask or prefix.' }] };
    let preference = 60;
    const prefIdx = tokens.findIndex((t) => matchPrefix(t, 'preference', 4));
    if (prefIdx !== -1 && tokens[prefIdx + 1]) preference = Number(tokens[prefIdx + 1]) || 60;

    dev.staticRoutes = dev.staticRoutes.filter((r) => !(r.destination === dst && r.prefixLen === maskInfo.prefixLen && r.nextHop === nh));
    dev.staticRoutes.push({ destination: dst, mask: maskInfo.mask, prefixLen: maskInfo.prefixLen, nextHop: nh, preference });
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Static route ${dst}/${maskInfo.prefixLen} via ${nh} added.` }] };
  }

  // ospf [<pid>] [router-id <ip>]
  if (matchPrefix(cmd, 'ospf', 2)) {
    let pid = 1;
    let routerId: string | undefined;
    for (let i = 1; i < tokens.length; i++) {
      if (/^\d+$/.test(tokens[i])) pid = Number(tokens[i]);
      else if (matchPrefix(tokens[i], 'router-id', 3) && tokens[i + 1] && parseIpv4(tokens[i + 1])) {
        routerId = tokens[i + 1];
        i++;
      }
    }
    if (!dev.ospfProcesses[pid]) {
      dev.ospfProcesses[pid] = { processId: pid, routerId, areas: {} };
    } else if (routerId) {
      dev.ospfProcesses[pid].routerId = routerId;
    }
    dev.cliContext = { view: 'ospf', processId: pid };
    return { nextDevice: dev, outputLines: [] };
  }

  // rip [<pid>]
  if (matchPrefix(cmd, 'rip', 3)) {
    const pid = tokens[1] && /^\d+$/.test(tokens[1]) ? Number(tokens[1]) : 1;
    if (!dev.ripProcesses[pid]) {
      dev.ripProcesses[pid] = { processId: pid, version: 1, undoSummary: false, networks: [] };
    }
    dev.cliContext = { view: 'rip', processId: pid };
    return { nextDevice: dev, outputLines: [] };
  }

  // acl [number] <2000..3999>
  if (matchPrefix(cmd, 'acl', 2)) {
    const numTok = matchPrefix(tokens[1] || '', 'number', 3) ? tokens[2] : tokens[1];
    const num = Number(numTok);
    if (!Number.isInteger(num) || num < 2000 || num > 3999) {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: ACL number must be 2000–2999 (basic) or 3000–3999 (advanced).' }] };
    }
    if (!dev.acls[num]) dev.acls[num] = { number: num, rules: [] };
    dev.cliContext = { view: 'acl', aclNumber: num };
    return { nextDevice: dev, outputLines: [] };
  }

  // port-group group-member GigabitEthernet 0/0/1 to GigabitEthernet 0/0/5
  if (isSwitchKind(dev.kind) && matchPrefix(cmd, 'port-group', 4)) {
    const gmIdx = tokens.findIndex((t) => matchPrefix(t, 'group-member', 5));
    const portArgs = gmIdx !== -1 ? tokens.slice(gmIdx + 1) : tokens.slice(1);
    const members = normalizePortRange(dev, portArgs);
    if (members.length === 0) {
      return {
        nextDevice: dev,
        outputLines: [{ type: 'error', text: 'Error: Usage: port-group group-member GigabitEthernet 0/0/1 to GigabitEthernet 0/0/4' }],
      };
    }
    dev.cliContext = { view: 'port-group', members };
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Entered port-group with ${members.length} ports (${members.join(', ')}).` }] };
  }

  // nat static global <g> inside <i>
  if (matchPrefix(cmd, 'nat', 3) && tokens[1] && matchPrefix(tokens[1], 'static', 3)) {
    const gIdx = tokens.findIndex((t) => matchPrefix(t, 'global', 3));
    const iIdx = tokens.findIndex((t) => matchPrefix(t, 'inside', 3));
    if (gIdx !== -1 && iIdx !== -1 && tokens[gIdx + 1] && tokens[iIdx + 1]) {
      dev.natStatics.push({ globalIp: tokens[gIdx + 1], insideIp: tokens[iIdx + 1] });
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Static NAT ${tokens[gIdx + 1]} ↔ ${tokens[iIdx + 1]} configured.` }] };
    }
  }

  // Remote Access (SSH / Telnet / RSA)
  if (matchPrefix(cmd, 'stelnet', 4) && tokens[1] && matchPrefix(tokens[1], 'server', 3)) {
    dev.sshEnabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: Succeeded in starting the Stelnet server.' }] };
  }
  if (matchPrefix(cmd, 'telnet', 3) && tokens[1] && matchPrefix(tokens[1], 'server', 3)) {
    dev.telnetEnabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: Succeeded in starting the Telnet server.' }] };
  }
  if (matchPrefix(cmd, 'rsa', 3)) {
    dev.rsaKeyCreated = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: Succeeded in creating RSA local key pair (2048 bits).' }] };
  }
  if (matchPrefix(cmd, 'ssh', 3)) {
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: SSH parameter "${trimmed}" configured.` }] };
  }
  if ((cmd === 'stelnet' || cmd === 'telnet') && tokens[1]) {
    const updatedList = allDevices.map((d) => (d.id === dev.id ? dev : d));
    const evalRes = evaluateSandboxTopology(updatedList, links);
    const pingRes = simulateSandboxPing(dev.id, tokens[1], updatedList, links, evalRes);
    return {
      nextDevice: dev,
      outputLines: [
        pingRes.success
          ? { type: 'success', text: `${cmd.toUpperCase()} connection to ${tokens[1]} succeeded (${pingRes.hops.join(' → ')}).` }
          : { type: 'error', text: `Error: Cannot reach ${tokens[1]} (${pingRes.reason}).` },
      ],
    };
  }

  // info-center / lldp / aaa / user-interface
  if (matchPrefix(cmd, 'info-center', 4)) {
    dev.infoCenterEnabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Information center enabled.' }] };
  }
  if (matchPrefix(cmd, 'lldp', 4)) {
    dev.lldpEnabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: Global LLDP is enabled successfully.' }] };
  }
  if (cmd === 'aaa') {
    dev.cliContext = { view: 'aaa' };
    return { nextDevice: dev, outputLines: [] };
  }
  if (matchPrefix(cmd, 'user-interface', 4) && tokens[1]) {
    dev.cliContext = { view: 'user-interface', uiName: tokens.slice(1).join('-') };
    return { nextDevice: dev, outputLines: [] };
  }

  // UNDO commands in system view
  if (matchPrefix(cmd, 'undo', 2) && tokens[1]) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'info-center', 2)) {
      dev.infoCenterEnabled = false;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Information center is disabled.' }] };
    }
    if (matchPrefix(sub, 'dhcp', 2)) {
      dev.dhcpEnabled = false;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: DHCP disabled.' }] };
    }
    if (matchPrefix(sub, 'lldp', 3)) {
      dev.lldpEnabled = false;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: LLDP disabled.' }] };
    }
    if (matchPrefix(sub, 'ip', 2) && tokens[2] && matchPrefix(tokens[2], 'pool', 2) && tokens[3]) {
      delete dev.dhcpPools[tokens[3]];
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Deleted IP pool "${tokens[3]}".` }] };
    }
    if (matchPrefix(sub, 'ip', 2) && tokens[2] && matchPrefix(tokens[2], 'route-static', 4) && tokens[3]) {
      dev.staticRoutes = dev.staticRoutes.filter((r) => r.destination !== tokens[3]);
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed static route(s) for ${tokens[3]}.` }] };
    }
    if (matchPrefix(sub, 'ospf', 2)) {
      const pid = Number(tokens[2]) || 1;
      delete dev.ospfProcesses[pid];
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Deleted OSPF process ${pid}.` }] };
    }
    if (matchPrefix(sub, 'rip', 3)) {
      const pid = Number(tokens[2]) || 1;
      delete dev.ripProcesses[pid];
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Deleted RIP process ${pid}.` }] };
    }
    if (matchPrefix(sub, 'acl', 2)) {
      const num = Number(matchPrefix(tokens[2] || '', 'number', 3) ? tokens[3] : tokens[2]);
      delete dev.acls[num];
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Deleted ACL ${num}.` }] };
    }
    if (isSwitchKind(dev.kind) && matchPrefix(sub, 'vlan', 2)) {
      const list =
        tokens[2] && matchPrefix(tokens[2], 'batch', 2)
          ? parseVlanList(tokens.slice(3))
          : parseVlanList(tokens.slice(2));
      if (list) {
        dev.vlans = dev.vlans.filter((v) => v === 1 || !list.includes(v));
        return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Removed VLAN(s).' }] };
      }
    }
    if (isSwitchKind(dev.kind) && matchPrefix(sub, 'stp', 3)) {
      if (tokens[2] && matchPrefix(tokens[2], 'enable', 2)) {
        dev.mstp.enabled = false;
        return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: STP disabled.' }] };
      }
      if (tokens[2] && matchPrefix(tokens[2], 'instance', 4) && tokens[3]) {
        const inst = Number(tokens[3]);
        dev.mstp.instancePriorities[inst] = 32768;
        dev.mstp.instanceRootRoles[inst] = 'normal';
        return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Reset MST instance ${inst} priority.` }] };
      }
    }
  }

  // VLAN creation
  if (isSwitchKind(dev.kind) && matchPrefix(cmd, 'vlan', 2)) {
    if (tokens[1] && matchPrefix(tokens[1], 'batch', 1)) {
      const list = parseVlanList(tokens.slice(2));
      if (!list || list.length === 0) {
        return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: vlan batch <id1> <id2> ...' }] };
      }
      dev.vlans = Array.from(new Set([...dev.vlans, ...list])).sort((a, b) => a - b);
      dev.cliContext = { view: 'system' };
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Created VLAN(s): ${list.join(', ')}.` }] };
    }
    const vid = Number(tokens[1]);
    if (Number.isInteger(vid) && vid >= 1 && vid <= 4094) {
      if (!dev.vlans.includes(vid)) dev.vlans = [...dev.vlans, vid].sort((a, b) => a - b);
      dev.cliContext = { view: 'vlan', vlanId: vid };
      return { nextDevice: dev, outputLines: [] };
    }
    return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN ID (1–4094).' }] };
  }

  // STP
  if (isSwitchKind(dev.kind) && matchPrefix(cmd, 'stp', 3)) {
    return handleSystemStp(dev, tokens.slice(1));
  }

  return {
    nextDevice: dev,
    outputLines: [{ type: 'error', text: `Error: Unrecognized command "${trimmed}". Type ? for help.` }],
  };
}

function handleInterfaceJump(dev: SandboxDevice, args: string[]): SandboxCliExecResult {
  const joined = args.join(' ').trim();

  // LoopBack <id>
  const loMatch = joined.match(/^(?:loopback|lo)\s*(\d+)$/i);
  if (loMatch) {
    const lid = Number(loMatch[1]);
    const shortName = `Lo${lid}`;
    const fullName = `LoopBack${lid}`;
    if (!dev.interfaces[shortName]) {
      dev.interfaces[shortName] = {
        name: fullName,
        shortName,
        linkType: 'routed',
        defaultVlan: 1,
        trunkAllowedVlans: [],
        ethTrunkId: null,
        stpEdgedPort: false,
        shutdown: false,
      };
    }
    dev.cliContext = { view: 'interface', ifName: fullName };
    return { nextDevice: dev, outputLines: [] };
  }

  if (isSwitchKind(dev.kind)) {
    const ethMatch = joined.match(/^(?:eth-?trunk|eth|et)\s*(\d+)$/i);
    if (ethMatch) {
      const tid = Number(ethMatch[1]);
      if (!dev.ethTrunks[tid]) dev.ethTrunks[tid] = createEthTrunk(tid);
      dev.cliContext = { view: 'eth-trunk', trunkId: tid };
      return { nextDevice: dev, outputLines: [] };
    }
    const vfMatch = joined.match(/^(?:vlanif|vl)\s*(\d+)$/i);
    if (vfMatch) {
      const vid = Number(vfMatch[1]);
      if (!dev.vlans.includes(vid)) {
        return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: VLAN ${vid} does not exist. Create it first with "vlan ${vid}".` }] };
      }
      dev.cliContext = { view: 'vlanif', vlanId: vid };
      return { nextDevice: dev, outputLines: [] };
    }
  }

  // Router sub-interface: GigabitEthernet 0/0/0.10
  const subMatch = joined.match(/^(?:gigabitethernet|gi|g)\s*(0\/0\/\d+)\.(\d+)$/i);
  if (subMatch && dev.kind === 'router') {
    const parentShort = `G${subMatch[1]}`;
    if (!dev.interfaces[parentShort]) {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Parent interface ${parentShort} does not exist.` }] };
    }
    const subId = Number(subMatch[2]);
    const shortName = `${parentShort}.${subId}`;
    const fullName = `GigabitEthernet${subMatch[1]}.${subId}`;
    if (!dev.interfaces[shortName]) {
      dev.interfaces[shortName] = {
        name: fullName,
        shortName,
        linkType: 'routed',
        defaultVlan: 1,
        trunkAllowedVlans: [],
        ethTrunkId: null,
        stpEdgedPort: false,
        shutdown: false,
      };
    }
    dev.cliContext = { view: 'interface', ifName: fullName };
    return { nextDevice: dev, outputLines: [] };
  }

  // Standard physical GigabitEthernet 0/0/x OR Ethernet 0/0/x (S3700 Access switches use Ethernet0/0/x!)
  const geMatch = joined.match(/^(?:gigabitethernet|ethernet|gi|eth|g|e)\s*(0\/0\/\d+)$/i);
  if (geMatch) {
    const num = Number(geMatch[1].split('/')[2]);
    const isEthernetExplicit = /^(?:ethernet|e\s*0)/i.test(joined);
    const candidates = isEthernetExplicit
      ? [`E0/0/${num}`, `G0/0/${num}`]
      : [`G0/0/${num}`, `E0/0/${num}`];
    const iface = candidates.map((k) => dev.interfaces[k]).find(Boolean);
    if (!iface) {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Interface "${joined}" does not exist on ${dev.name}.` }] };
    }
    dev.cliContext = { view: 'interface', ifName: iface.name };
    return { nextDevice: dev, outputLines: [] };
  }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Invalid interface "${joined}".` }] };
}

function handleIpPool(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'ip-pool' }>;
  const pool = dev.dhcpPools[ctx.poolName];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'network', 3) && tokens[1]) {
    if (!parseIpv4(tokens[1])) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid network IP.' }] };
    const maskTok = matchPrefix(tokens[2] || '', 'mask', 1) ? tokens[3] : tokens[2];
    const maskInfo = maskTok ? parseMaskOrPrefix(maskTok) : null;
    if (!maskInfo) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: network <ip> mask <mask|prefix>' }] };
    pool.network = networkOf(tokens[1], maskInfo.prefixLen);
    pool.mask = maskInfo.mask;
    pool.prefixLen = maskInfo.prefixLen;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Pool "${pool.name}" network set to ${pool.network}/${pool.prefixLen}.` }] };
  }

  if (matchPrefix(cmd, 'gateway-list', 2) && tokens[1] && parseIpv4(tokens[1])) {
    pool.gateway = tokens[1];
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Pool "${pool.name}" gateway set to ${tokens[1]}.` }] };
  }

  if (matchPrefix(cmd, 'dns-list', 3) && tokens[1]) {
    const validIps = tokens.slice(1).filter(parseIpv4);
    if (validIps.length === 0) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid DNS IPv4 address.' }] };
    pool.dnsList = validIps;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Pool "${pool.name}" DNS set to ${validIps.join(', ')}.` }] };
  }

  if (matchPrefix(cmd, 'excluded-ip-address', 2) && tokens[1] && parseIpv4(tokens[1])) {
    const start = tokens[1];
    const end = tokens[2] && parseIpv4(tokens[2]) ? tokens[2] : start;
    pool.excludedRanges.push({ start, end });
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Excluded IP range ${start} – ${end} from pool "${pool.name}".` }] };
  }

  if (matchPrefix(cmd, 'lease', 3)) {
    if (tokens[1] && matchPrefix(tokens[1], 'day', 1) && tokens[2]) {
      pool.leaseDays = Number(tokens[2]) || 1;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Lease duration set to ${pool.leaseDays} day(s).` }] };
    }
    if (tokens[1] && matchPrefix(tokens[1], 'unlimited', 2)) {
      pool.leaseDays = 9999;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: Lease duration set to unlimited.' }] };
    }
  }

  if (matchPrefix(cmd, 'static-bind', 4)) {
    const ipIdx = tokens.findIndex((t) => matchPrefix(t, 'ip-address', 2));
    const macIdx = tokens.findIndex((t) => matchPrefix(t, 'mac-address', 3));
    if (ipIdx !== -1 && macIdx !== -1 && tokens[ipIdx + 1] && tokens[macIdx + 1]) {
      pool.staticBinds[tokens[macIdx + 1]] = tokens[ipIdx + 1];
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Static DHCP binding ${tokens[macIdx + 1]} → ${tokens[ipIdx + 1]} added.` }] };
    }
  }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in ip-pool "${pool.name}".` }] };
}

function handleOspfView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'ospf' }>;
  const proc = dev.ospfProcesses[ctx.processId];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'area', 2) && tokens[1]) {
    const areaId = formatAreaId(tokens[1]);
    if (!proc.areas[areaId]) proc.areas[areaId] = { areaId, networks: [] };
    dev.cliContext = { view: 'ospf-area', processId: ctx.processId, areaId };
    return { nextDevice: dev, outputLines: [] };
  }
  if (matchPrefix(cmd, 'default-route-advertise', 7)) {
    proc.defaultRouteAdvertise = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: OSPF default-route-advertise enabled.' }] };
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized command in ospf-${ctx.processId}.` }] };
}

function handleOspfAreaView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'ospf-area' }>;
  const area = dev.ospfProcesses[ctx.processId].areas[ctx.areaId];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'network', 3) && tokens[1] && tokens[2] && parseIpv4(tokens[1]) && parseIpv4(tokens[2])) {
    area.networks.push({ network: tokens[1], wildcard: tokens[2] });
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: OSPF area ${ctx.areaId} advertising ${tokens[1]} (wildcard ${tokens[2]}).` }] };
  }
  if (matchPrefix(cmd, 'undo', 2) && tokens[1] && matchPrefix(tokens[1], 'network', 3) && tokens[2]) {
    area.networks = area.networks.filter((n) => n.network !== tokens[2]);
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed network ${tokens[2]} from OSPF area ${ctx.areaId}.` }] };
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: network <ip> <wildcard> (e.g. network 192.168.10.0 0.0.0.255)' }] };
}

function handleRipView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'rip' }>;
  const rip = dev.ripProcesses[ctx.processId];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'version', 3) && (tokens[1] === '1' || tokens[1] === '2')) {
    rip.version = Number(tokens[1]) as 1 | 2;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: RIP version set to ${rip.version}.` }] };
  }
  if (matchPrefix(cmd, 'undo', 2) && tokens[1] && matchPrefix(tokens[1], 'summary', 3)) {
    rip.undoSummary = true;
    return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: RIP auto-summary disabled.' }] };
  }
  if (matchPrefix(cmd, 'network', 3) && tokens[1] && parseIpv4(tokens[1])) {
    if (!rip.networks.includes(tokens[1])) rip.networks.push(tokens[1]);
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: RIP network ${tokens[1]} added.` }] };
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized RIP command "${tokens.join(' ')}".` }] };
}

function handleAclView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'acl' }>;
  const acl = dev.acls[ctx.aclNumber];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'undo', 2) && tokens[1] && matchPrefix(tokens[1], 'rule', 2) && tokens[2]) {
    const rid = Number(tokens[2]);
    acl.rules = acl.rules.filter((r) => r.id !== rid);
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed ACL rule ${rid}.` }] };
  }

  if (matchPrefix(cmd, 'rule', 2)) {
    let idx = 1;
    let id = acl.rules.length > 0 ? Math.max(...acl.rules.map((r) => r.id)) + 5 : 5;
    if (/^\d+$/.test(tokens[idx] || '')) {
      id = Number(tokens[idx]);
      idx++;
    }
    const actionTok = (tokens[idx] || '').toLowerCase();
    if (actionTok !== 'permit' && actionTok !== 'deny') {
      return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: rule [<id>] permit|deny [ip|icmp|tcp|udp] [source <ip> <wild>] [destination <ip> <wild>]' }] };
    }
    idx++;

    let protocol: AclRule['protocol'] = 'ip';
    const protoTok = (tokens[idx] || '').toLowerCase();
    if (protoTok === 'ip' || protoTok === 'icmp' || protoTok === 'tcp' || protoTok === 'udp') {
      protocol = protoTok;
      idx++;
    }

    let sourceIp: string | undefined;
    let sourceWildcard: string | undefined;
    let destIp: string | undefined;
    let destWildcard: string | undefined;

    while (idx < tokens.length) {
      const t = tokens[idx].toLowerCase();
      if (matchPrefix(t, 'source', 3)) {
        if (tokens[idx + 1]?.toLowerCase() === 'any') {
          sourceIp = 'any';
          idx += 2;
        } else if (tokens[idx + 1] && parseIpv4(tokens[idx + 1])) {
          sourceIp = tokens[idx + 1];
          sourceWildcard = tokens[idx + 2] && parseIpv4(tokens[idx + 2]) ? tokens[idx + 2] : '0.0.0.0';
          idx += tokens[idx + 2] && parseIpv4(tokens[idx + 2]) ? 3 : 2;
        } else {
          idx++;
        }
      } else if (matchPrefix(t, 'destination', 3)) {
        if (tokens[idx + 1]?.toLowerCase() === 'any') {
          destIp = 'any';
          idx += 2;
        } else if (tokens[idx + 1] && parseIpv4(tokens[idx + 1])) {
          destIp = tokens[idx + 1];
          destWildcard = tokens[idx + 2] && parseIpv4(tokens[idx + 2]) ? tokens[idx + 2] : '0.0.0.0';
          idx += tokens[idx + 2] && parseIpv4(tokens[idx + 2]) ? 3 : 2;
        } else {
          idx++;
        }
      } else {
        idx++;
      }
    }

    acl.rules = acl.rules.filter((r) => r.id !== id);
    acl.rules.push({ id, action: actionTok, protocol, sourceIp, sourceWildcard, destIp, destWildcard });
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ACL ${acl.number} rule ${id} (${actionTok} ${protocol}) added.` }] };
  }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized ACL command.` }] };
}

function handlePortGroupView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'port-group' }>;
  let successCount = 0;
  let lastError: string | null = null;

  for (const shortName of ctx.members) {
    const iface = dev.interfaces[shortName];
    if (!iface) continue;
    const prevCtx = dev.cliContext;
    dev.cliContext = { view: 'interface', ifName: iface.name };
    const subRes = handlePhysicalInterface(dev, tokens);
    // Copy mutated interface back
    dev.interfaces[shortName] = subRes.nextDevice.interfaces[shortName];
    dev.ethTrunks = subRes.nextDevice.ethTrunks;
    dev.cliContext = prevCtx;

    const err = subRes.outputLines.find((l) => l.type === 'error');
    if (err) lastError = err.text;
    else successCount++;
  }

  if (successCount === 0 && lastError) {
    return { nextDevice: dev, outputLines: [{ type: 'error', text: lastError }] };
  }
  return {
    nextDevice: dev,
    outputLines: [{ type: 'success', text: `Info: Applied "${tokens.join(' ')}" to ${successCount} port(s) in port-group.` }],
  };
}

function handleAaaView(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  if (matchPrefix(tokens[0], 'local-user', 5) && tokens[1]) {
    const user = tokens[1];
    if (!dev.aaaUsers[user]) dev.aaaUsers[user] = { password: '***', privilege: 3, services: ['terminal'] };
    const joined = tokens.slice(2).join(' ').toLowerCase();
    if (joined.includes('password')) dev.aaaUsers[user].password = tokens[tokens.length - 1];
    if (joined.includes('privilege')) dev.aaaUsers[user].privilege = Number(tokens[tokens.length - 1]) || 15;
    if (joined.includes('service-type')) dev.aaaUsers[user].services = tokens.slice(3);
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Local user "${user}" updated.` }] };
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Usage: local-user <name> password cipher <pwd> | privilege level 15 | service-type ssh telnet' }] };
}

function handleSystemStp(dev: SandboxDevice, args: string[]): SandboxCliExecResult {
  const sub = (args[0] || '').toLowerCase();
  if (matchPrefix(sub, 'enable', 2)) {
    dev.mstp.enabled = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: STP enabled.' }] };
  }
  if (matchPrefix(sub, 'disable', 3)) {
    dev.mstp.enabled = false;
    return { nextDevice: dev, outputLines: [{ type: 'info', text: 'Info: STP disabled.' }] };
  }
  if (matchPrefix(sub, 'mode', 2) && args[1]) {
    const m = args[1].toLowerCase();
    if (m === 'mstp' || m === 'rstp' || m === 'stp') {
      dev.mstp.mode = m;
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: STP mode set to ${m.toUpperCase()}.` }] };
    }
  }
  if (matchPrefix(sub, 'root', 2) && args[1]) {
    const role = args[1].toLowerCase();
    if (matchPrefix(role, 'primary', 3)) {
      dev.mstp.instancePriorities[0] = 0;
      dev.mstp.instanceRootRoles[0] = 'primary';
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${dev.name} set as STP Root Primary (priority 0).` }] };
    }
    if (matchPrefix(role, 'secondary', 3)) {
      dev.mstp.instancePriorities[0] = 4096;
      dev.mstp.instanceRootRoles[0] = 'secondary';
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${dev.name} set as STP Root Secondary (priority 4096).` }] };
    }
  }
  if (matchPrefix(sub, 'priority', 3) && args[1]) {
    const pri = Number(args[1]);
    if (Number.isInteger(pri) && pri >= 0 && pri <= 61440 && pri % 4096 === 0) {
      dev.mstp.instancePriorities[0] = pri;
      dev.mstp.instanceRootRoles[0] = pri === 0 ? 'primary' : pri === 4096 ? 'secondary' : 'normal';
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: STP bridge priority set to ${pri}.` }] };
    }
  }
  if (matchPrefix(sub, 'edged-port', 4) || matchPrefix(sub, 'bpdu-protection', 4)) {
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Global STP ${sub} configured.` }] };
  }
  if (matchPrefix(sub, 'region-configuration', 3)) {
    dev.cliContext = { view: 'mst-region' };
    return { nextDevice: dev, outputLines: [] };
  }
  if (matchPrefix(sub, 'instance', 4) && args[1]) {
    const inst = Number(args[1]);
    const action = (args[2] || '').toLowerCase();
    if (matchPrefix(action, 'root', 2) && args[3]) {
      const role = args[3].toLowerCase();
      if (matchPrefix(role, 'primary', 3)) {
        dev.mstp.instancePriorities[inst] = 0;
        dev.mstp.instanceRootRoles[inst] = 'primary';
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Primary root for MST instance ${inst} (priority 0).` }] };
      }
      if (matchPrefix(role, 'secondary', 3)) {
        dev.mstp.instancePriorities[inst] = 4096;
        dev.mstp.instanceRootRoles[inst] = 'secondary';
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Secondary root for MST instance ${inst} (priority 4096).` }] };
      }
    }
    if (matchPrefix(action, 'priority', 3) && args[3]) {
      const pri = Number(args[3]);
      if (Number.isInteger(pri) && pri >= 0 && pri <= 61440 && pri % 4096 === 0) {
        dev.mstp.instancePriorities[inst] = pri;
        dev.mstp.instanceRootRoles[inst] = pri === 0 ? 'primary' : pri === 4096 ? 'secondary' : 'normal';
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: MST instance ${inst} priority set to ${pri}.` }] };
      }
    }
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid stp command.' }] };
}

function handleMstRegion(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const cmd = tokens[0].toLowerCase();
  if (matchPrefix(cmd, 'region-name', 3) && tokens[1]) {
    dev.mstp.stagedRegionName = tokens[1];
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Region name "${tokens[1]}" staged.` }] };
  }
  if (matchPrefix(cmd, 'revision-level', 3) && tokens[1]) {
    dev.mstp.stagedRevisionLevel = Number(tokens[1]) || 0;
    return { nextDevice: dev, outputLines: [] };
  }
  if (matchPrefix(cmd, 'instance', 4) && tokens[1] && tokens[2] && matchPrefix(tokens[2], 'vlan', 1)) {
    const inst = Number(tokens[1]);
    const vlans = parseVlanList(tokens.slice(3));
    if (Number.isInteger(inst) && vlans && vlans.length > 0) {
      dev.mstp.stagedInstanceVlanMap[inst] = Array.from(new Set([...(dev.mstp.stagedInstanceVlanMap[inst] || []), ...vlans])).sort((a, b) => a - b);
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Mapped VLAN ${vlans.join(', ')} → instance ${inst}.` }] };
    }
  }
  if (matchPrefix(cmd, 'active', 3)) {
    dev.mstp.activeRegionName = dev.mstp.stagedRegionName || dev.mstp.activeRegionName;
    dev.mstp.activeInstanceVlanMap = JSON.parse(JSON.stringify(dev.mstp.stagedInstanceVlanMap));
    dev.mstp.regionActivated = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: 'Info: MST region configuration activated.' }] };
  }
  if (matchPrefix(cmd, 'check', 3)) {
    return { nextDevice: dev, outputLines: [{ type: 'output', text: `Staged region: ${dev.mstp.stagedRegionName || '(unset)'}` }] };
  }
  return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid mst-region command.' }] };
}

function findIfaceByFullName(dev: SandboxDevice, ifName: string): SandboxInterfaceConfig | undefined {
  return Object.values(dev.interfaces).find((i) => i.name.toLowerCase() === ifName.toLowerCase());
}

function handlePhysicalInterface(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'interface' }>;
  const iface = findIfaceByFullName(dev, ctx.ifName);
  if (!iface) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Interface not found.' }] };
  const shortName = iface.shortName;
  const cmd = tokens[0].toLowerCase();
  const isLoopback = shortName.toLowerCase().startsWith('lo');
  const canHaveIp = dev.kind === 'router' || isLoopback;

  // IP address on Router physical/sub-interface or LoopBack
  if (canHaveIp && matchPrefix(cmd, 'ip', 2) && tokens[1] && matchPrefix(tokens[1], 'address', 3) && tokens[2] && tokens[3]) {
    if (!parseIpv4(tokens[2])) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid IPv4 address.' }] };
    const maskInfo = parseMaskOrPrefix(tokens[3]);
    if (!maskInfo) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid mask or prefix.' }] };
    iface.ip = tokens[2];
    iface.mask = maskInfo.mask;
    iface.prefixLen = maskInfo.prefixLen;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} IP set to ${iface.ip}/${iface.prefixLen}.` }] };
  }

  // Router-on-a-Stick: dot1q termination vid <id> & arp broadcast enable
  if (matchPrefix(cmd, 'dot1q', 3) && tokens[1] && matchPrefix(tokens[1], 'termination', 4) && tokens[2] && matchPrefix(tokens[2], 'vid', 1) && tokens[3]) {
    const vid = Number(tokens[3]);
    if (!Number.isInteger(vid) || vid < 1 || vid > 4094) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid VLAN ID.' }] };
    iface.dot1qVid = vid;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} 802.1Q termination VLAN ${vid} enabled.` }] };
  }
  if (matchPrefix(cmd, 'arp', 3) && tokens[1] && matchPrefix(tokens[1], 'broadcast', 4)) {
    iface.arpBroadcastEnable = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ARP broadcast enabled on ${iface.name}.` }] };
  }

  // DHCP on Router interface / sub-interface
  if (matchPrefix(cmd, 'dhcp', 2) && tokens[1]) {
    if (matchPrefix(tokens[1], 'select', 3) && tokens[2]) {
      const m = tokens[2].toLowerCase();
      if (matchPrefix(m, 'global', 2)) { iface.dhcpSelect = 'global'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} DHCP mode set to global pool.` }] }; }
      if (matchPrefix(m, 'interface', 2)) { iface.dhcpSelect = 'interface'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} DHCP mode set to interface pool.` }] }; }
      if (matchPrefix(m, 'relay', 2)) { iface.dhcpSelect = 'relay'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} DHCP relay enabled.` }] }; }
    }
    if (matchPrefix(tokens[1], 'relay', 3) && tokens[2] && matchPrefix(tokens[2], 'server-ip', 3) && tokens[3] && parseIpv4(tokens[3])) {
      iface.dhcpRelayServerIp = tokens[3];
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: DHCP relay server IP set to ${tokens[3]}.` }] };
    }
    if (matchPrefix(tokens[1], 'server', 3) && tokens[2]) {
      if (matchPrefix(tokens[2], 'dns-list', 3) && tokens[3]) {
        iface.dhcpDnsList = tokens.slice(3).filter(parseIpv4);
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Interface DHCP DNS set.` }] };
      }
      if (matchPrefix(tokens[2], 'excluded-ip-address', 2) && tokens[3] && parseIpv4(tokens[3])) {
        iface.dhcpExcludedRanges = iface.dhcpExcludedRanges || [];
        iface.dhcpExcludedRanges.push({ start: tokens[3], end: tokens[4] && parseIpv4(tokens[4]) ? tokens[4] : tokens[3] });
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Interface DHCP excluded IP range added.` }] };
      }
    }
  }

  // VRRP on Router interface
  if (matchPrefix(cmd, 'vrrp', 2) && tokens[1] && matchPrefix(tokens[1], 'vrid', 2) && tokens[2]) {
    const vrid = Number(tokens[2]);
    iface.vrrpGroups = iface.vrrpGroups || {};
    if (!iface.vrrpGroups[vrid]) iface.vrrpGroups[vrid] = { vrid, virtualIp: '', priority: 100 };
    if (tokens[3] && matchPrefix(tokens[3], 'virtual-ip', 3) && tokens[4] && parseIpv4(tokens[4])) {
      iface.vrrpGroups[vrid].virtualIp = tokens[4];
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: VRRP VRID ${vrid} virtual IP ${tokens[4]} configured.` }] };
    }
    if (tokens[3] && matchPrefix(tokens[3], 'priority', 3) && tokens[4]) {
      iface.vrrpGroups[vrid].priority = Number(tokens[4]) || 100;
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: VRRP VRID ${vrid} priority set to ${iface.vrrpGroups[vrid].priority}.` }] };
    }
  }

  // NAT outbound <acl>
  if (matchPrefix(cmd, 'nat', 3) && tokens[1] && matchPrefix(tokens[1], 'outbound', 3) && tokens[2]) {
    iface.natOutboundAcl = Number(tokens[2]);
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Easy IP NAT outbound with ACL ${iface.natOutboundAcl} enabled on ${iface.name}.` }] };
  }

  // traffic-filter inbound|outbound acl <num>
  if (matchPrefix(cmd, 'traffic-filter', 4) && tokens[1] && tokens[2] && matchPrefix(tokens[2], 'acl', 2) && tokens[3]) {
    const num = Number(tokens[3]);
    if (matchPrefix(tokens[1], 'inbound', 2)) iface.trafficFilterIn = num;
    else if (matchPrefix(tokens[1], 'outbound', 2)) iface.trafficFilterOut = num;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Applied ACL ${num} (${tokens[1]}) on ${iface.name}.` }] };
  }

  if (matchPrefix(cmd, 'shutdown', 3)) {
    iface.shutdown = true;
    return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: ${iface.name} is shutdown.` }] };
  }

  if (matchPrefix(cmd, 'undo', 2) && tokens[1]) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'shutdown', 3)) {
      iface.shutdown = false;
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} is administratively up.` }] };
    }
    if (canHaveIp && matchPrefix(sub, 'ip', 2)) {
      delete iface.ip; delete iface.mask; delete iface.prefixLen;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed IP from ${iface.name}.` }] };
    }
    if (matchPrefix(sub, 'dhcp', 2)) {
      delete iface.dhcpSelect; delete iface.dhcpRelayServerIp;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Disabled DHCP on ${iface.name}.` }] };
    }
    if (matchPrefix(sub, 'traffic-filter', 4)) {
      delete iface.trafficFilterIn; delete iface.trafficFilterOut;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed traffic-filter on ${iface.name}.` }] };
    }
    if (isSwitchKind(dev.kind) && matchPrefix(sub, 'eth-trunk', 3)) {
      if (iface.ethTrunkId !== null && dev.ethTrunks[iface.ethTrunkId]) {
        dev.ethTrunks[iface.ethTrunkId].members = dev.ethTrunks[iface.ethTrunkId].members.filter((m) => m !== shortName);
      }
      iface.ethTrunkId = null;
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed ${iface.name} from Eth-Trunk.` }] };
    }
  }

  if (matchPrefix(cmd, 'description', 4)) {
    iface.description = tokens.slice(1).join(' ');
    return { nextDevice: dev, outputLines: [] };
  }

  // Switch L2 port commands
  if (isSwitchKind(dev.kind) && !isLoopback) {
    if (matchPrefix(cmd, 'eth-trunk', 3) && tokens[1]) {
      const tid = Number(tokens[1]);
      if (!dev.ethTrunks[tid]) dev.ethTrunks[tid] = createEthTrunk(tid);
      iface.ethTrunkId = tid;
      if (!dev.ethTrunks[tid].members.includes(shortName)) {
        dev.ethTrunks[tid].members = [...dev.ethTrunks[tid].members, shortName].sort();
      }
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} joined Eth-Trunk${tid}.` }] };
    }
    if (matchPrefix(cmd, 'stp', 3) && tokens[1]) {
      if (matchPrefix(tokens[1], 'edged-port', 4)) {
        iface.stpEdgedPort = matchPrefix(tokens[2] || 'enable', 'enable', 2);
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: STP edged-port updated on ${iface.name}.` }] };
      }
      if (matchPrefix(tokens[1], 'root-protection', 4) || matchPrefix(tokens[1], 'loop-protection', 4)) {
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: STP ${tokens[1]} enabled on ${iface.name}.` }] };
      }
    }
    if (matchPrefix(cmd, 'port', 1) && tokens.length >= 3) {
      if (iface.ethTrunkId !== null) {
        return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Port belongs to Eth-Trunk${iface.ethTrunkId}. Configure VLANs on Eth-Trunk.` }] };
      }
      const sub = tokens[1].toLowerCase();
      if (matchPrefix(sub, 'link-type', 1)) {
        const lt = tokens[2].toLowerCase();
        if (matchPrefix(lt, 'access', 1)) { iface.linkType = 'access'; return { nextDevice: dev, outputLines: [] }; }
        if (matchPrefix(lt, 'trunk', 1)) { iface.linkType = 'trunk'; return { nextDevice: dev, outputLines: [] }; }
        if (matchPrefix(lt, 'hybrid', 1)) { iface.linkType = 'hybrid'; return { nextDevice: dev, outputLines: [] }; }
      }
      if (matchPrefix(sub, 'default', 1) && matchPrefix(tokens[2], 'vlan', 1) && tokens[3]) {
        const vid = Number(tokens[3]);
        if (!dev.vlans.includes(vid)) return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: VLAN ${vid} does not exist. Create it first.` }] };
        if (iface.linkType !== 'access') return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Configure "port link-type access" first.' }] };
        iface.defaultVlan = vid;
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: ${iface.name} assigned to Access VLAN ${vid}.` }] };
      }
      if (matchPrefix(sub, 'trunk', 1)) {
        if (matchPrefix(tokens[2], 'pvid', 2) && tokens[3] && matchPrefix(tokens[3], 'vlan', 1) && tokens[4]) {
          iface.trunkPvid = Number(tokens[4]) || 1;
          return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Trunk PVID set to VLAN ${iface.trunkPvid}.` }] };
        }
        if (matchPrefix(tokens[2], 'allow-pass', 1) && tokens[3] && matchPrefix(tokens[3], 'vlan', 1) && tokens.length >= 5) {
          if (iface.linkType !== 'trunk') return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Configure "port link-type trunk" first.' }] };
          const list = parseVlanList(tokens.slice(4));
          if (list) {
            iface.trunkAllowedVlans = Array.from(new Set([...iface.trunkAllowedVlans, ...list])).sort((a, b) => a - b);
            return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Trunk ${iface.name} allows VLANs ${iface.trunkAllowedVlans.join(' ')}.` }] };
          }
        }
      }
      if (matchPrefix(sub, 'hybrid', 1)) {
        if (matchPrefix(tokens[2], 'pvid', 2) && tokens[4]) {
          iface.defaultVlan = Number(tokens[4]) || 1;
          return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Hybrid PVID set to VLAN ${iface.defaultVlan}.` }] };
        }
        if (matchPrefix(tokens[2], 'untagged', 1) && tokens[4]) {
          const list = parseVlanList(tokens.slice(4));
          if (list) {
            iface.hybridUntaggedVlans = Array.from(new Set([...(iface.hybridUntaggedVlans || []), ...list])).sort((a, b) => a - b);
            return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Hybrid untagged VLANs: ${iface.hybridUntaggedVlans.join(' ')}.` }] };
          }
        }
        if (matchPrefix(tokens[2], 'tagged', 1) && tokens[4]) {
          const list = parseVlanList(tokens.slice(4));
          if (list) {
            iface.hybridTaggedVlans = Array.from(new Set([...(iface.hybridTaggedVlans || []), ...list])).sort((a, b) => a - b);
            return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Hybrid tagged VLANs: ${iface.hybridTaggedVlans.join(' ')}.` }] };
          }
        }
      }
    }
  }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized command "${tokens.join(' ')}" in ${iface.name}.` }] };
}

function handleEthTrunk(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'eth-trunk' }>;
  const trunk = dev.ethTrunks[ctx.trunkId];
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'mode', 2) && tokens[1]) {
    const m = tokens[1].toLowerCase();
    if (m === 'lacp' || matchPrefix(m, 'lacp-static', 4)) {
      trunk.mode = 'lacp-static';
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Eth-Trunk${trunk.id} mode set to lacp-static.` }] };
    }
    if (matchPrefix(m, 'manual', 3)) {
      trunk.mode = 'manual';
      return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} mode set to manual.` }] };
    }
  }
  if (matchPrefix(cmd, 'max', 3) && tokens[1] && matchPrefix(tokens[1], 'active-linknumber', 4) && tokens[2]) {
    trunk.maxActiveLinkNumber = Number(tokens[2]) || 2;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Max active links set to ${trunk.maxActiveLinkNumber}.` }] };
  }
  if (matchPrefix(cmd, 'lacp', 4)) {
    trunk.lacpPreempt = true;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: LACP parameter applied on Eth-Trunk${trunk.id}.` }] };
  }
  if (matchPrefix(cmd, 'trunkport', 5) && tokens.length >= 2) {
    const ports = normalizePortRange(dev, tokens.slice(1));
    if (ports.length === 0) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid trunkport range.' }] };
    for (const p of ports) {
      dev.interfaces[p].ethTrunkId = trunk.id;
      if (!trunk.members.includes(p)) trunk.members.push(p);
    }
    trunk.members.sort();
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Added ${ports.join(', ')} to Eth-Trunk${trunk.id}.` }] };
  }
  if (matchPrefix(cmd, 'port', 1) && tokens.length >= 3) {
    const sub = tokens[1].toLowerCase();
    if (matchPrefix(sub, 'link-type', 1)) {
      const lt = tokens[2].toLowerCase();
      if (matchPrefix(lt, 'trunk', 1)) { trunk.linkType = 'trunk'; return { nextDevice: dev, outputLines: [] }; }
      if (matchPrefix(lt, 'access', 1)) { trunk.linkType = 'access'; return { nextDevice: dev, outputLines: [] }; }
    }
    if (matchPrefix(sub, 'trunk', 1) && matchPrefix(tokens[2], 'allow-pass', 1) && tokens[3] && matchPrefix(tokens[3], 'vlan', 1) && tokens.length >= 5) {
      const list = parseVlanList(tokens.slice(4));
      if (list) {
        trunk.trunkAllowedVlans = Array.from(new Set([...trunk.trunkAllowedVlans, ...list])).sort((a, b) => a - b);
        return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Eth-Trunk${trunk.id} allows VLANs ${trunk.trunkAllowedVlans.join(' ')}.` }] };
      }
    }
  }
  if (matchPrefix(cmd, 'shutdown', 3)) { trunk.shutdown = true; return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} shutdown.` }] }; }
  if (matchPrefix(cmd, 'undo', 2) && tokens[1] && matchPrefix(tokens[1], 'shutdown', 3)) { trunk.shutdown = false; return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Eth-Trunk${trunk.id} up.` }] }; }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized command in Eth-Trunk${trunk.id}.` }] };
}

function handleVlanif(dev: SandboxDevice, tokens: string[]): SandboxCliExecResult {
  const ctx = dev.cliContext as Extract<SandboxCliContext, { view: 'vlanif' }>;
  const cmd = tokens[0].toLowerCase();

  if (matchPrefix(cmd, 'ip', 2) && tokens[1] && matchPrefix(tokens[1], 'address', 3) && tokens[2] && tokens[3]) {
    if (!parseIpv4(tokens[2])) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid IPv4 address.' }] };
    const maskInfo = parseMaskOrPrefix(tokens[3]);
    if (!maskInfo) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Invalid mask or prefix.' }] };
    dev.vlanifs[ctx.vlanId] = {
      ...(dev.vlanifs[ctx.vlanId] || {}),
      vlanId: ctx.vlanId,
      ip: tokens[2],
      mask: maskInfo.mask,
      prefixLen: maskInfo.prefixLen,
    };
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} IP configured as ${tokens[2]}/${maskInfo.prefixLen}.` }] };
  }

  const vf = dev.vlanifs[ctx.vlanId];

  if (matchPrefix(cmd, 'dhcp', 2) && tokens[1]) {
    if (!vf) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Configure "ip address" on Vlanif first.' }] };
    if (matchPrefix(tokens[1], 'select', 3) && tokens[2]) {
      const m = tokens[2].toLowerCase();
      if (matchPrefix(m, 'global', 2)) { vf.dhcpSelect = 'global'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} DHCP mode set to global.` }] }; }
      if (matchPrefix(m, 'interface', 2)) { vf.dhcpSelect = 'interface'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} DHCP mode set to interface.` }] }; }
      if (matchPrefix(m, 'relay', 2)) { vf.dhcpSelect = 'relay'; return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} DHCP relay enabled.` }] }; }
    }
    if (matchPrefix(tokens[1], 'relay', 3) && tokens[2] && matchPrefix(tokens[2], 'server-ip', 3) && tokens[3] && parseIpv4(tokens[3])) {
      vf.dhcpRelayServerIp = tokens[3];
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} DHCP relay server IP ${tokens[3]}.` }] };
    }
    if (matchPrefix(tokens[1], 'server', 3) && tokens[2] && matchPrefix(tokens[2], 'dns-list', 3) && tokens[3]) {
      vf.dhcpDnsList = tokens.slice(3).filter(parseIpv4);
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Vlanif${ctx.vlanId} DHCP DNS set.` }] };
    }
  }

  if (matchPrefix(cmd, 'vrrp', 2) && tokens[1] && matchPrefix(tokens[1], 'vrid', 2) && tokens[2]) {
    if (!vf) return { nextDevice: dev, outputLines: [{ type: 'error', text: 'Error: Configure "ip address" on Vlanif first.' }] };
    const vrid = Number(tokens[2]);
    vf.vrrpGroups = vf.vrrpGroups || {};
    if (!vf.vrrpGroups[vrid]) vf.vrrpGroups[vrid] = { vrid, virtualIp: '', priority: 100 };
    if (tokens[3] && matchPrefix(tokens[3], 'virtual-ip', 3) && tokens[4] && parseIpv4(tokens[4])) {
      vf.vrrpGroups[vrid].virtualIp = tokens[4];
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: VRRP VRID ${vrid} virtual IP ${tokens[4]} configured on Vlanif${ctx.vlanId}.` }] };
    }
    if (tokens[3] && matchPrefix(tokens[3], 'priority', 3) && tokens[4]) {
      vf.vrrpGroups[vrid].priority = Number(tokens[4]) || 100;
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: VRRP VRID ${vrid} priority set to ${vf.vrrpGroups[vrid].priority}.` }] };
    }
    if (tokens[3] && matchPrefix(tokens[3], 'preempt-mode', 4)) {
      return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: VRRP VRID ${vrid} preempt-mode updated.` }] };
    }
  }

  if (matchPrefix(cmd, 'traffic-filter', 4) && tokens[1] && tokens[2] && matchPrefix(tokens[2], 'acl', 2) && tokens[3] && vf) {
    const num = Number(tokens[3]);
    if (matchPrefix(tokens[1], 'inbound', 2)) vf.trafficFilterIn = num;
    else vf.trafficFilterOut = num;
    return { nextDevice: dev, outputLines: [{ type: 'success', text: `Info: Applied ACL ${num} on Vlanif${ctx.vlanId}.` }] };
  }

  if (matchPrefix(cmd, 'shutdown', 3) && vf) { vf.shutdown = true; return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Vlanif${ctx.vlanId} shutdown.` }] }; }
  if (matchPrefix(cmd, 'undo', 2) && tokens[1]) {
    if (matchPrefix(tokens[1], 'ip', 2)) { delete dev.vlanifs[ctx.vlanId]; return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Removed IP from Vlanif${ctx.vlanId}.` }] }; }
    if (matchPrefix(tokens[1], 'shutdown', 3) && vf) { vf.shutdown = false; return { nextDevice: dev, outputLines: [{ type: 'info', text: `Info: Vlanif${ctx.vlanId} up.` }] }; }
  }

  return { nextDevice: dev, outputLines: [{ type: 'error', text: `Error: Unrecognized command in Vlanif${ctx.vlanId}.` }] };
}

function handleDisplay(
  dev: SandboxDevice,
  args: string[],
  allDevices: SandboxDevice[],
  links: SandboxLink[],
  evalRes: SandboxEvalResult
): Omit<SandboxTerminalLine, 'id'>[] {
  const sub = (args[0] || '').toLowerCase();
  const devMap = new Map(allDevices.map((d) => [d.id, d]));

  if (matchPrefix(sub, 'current-configuration', 2) || matchPrefix(sub, 'this', 2)) {
    return [{ type: 'output', text: formatSandboxCurrentConfig(dev) }];
  }

  if (matchPrefix(sub, 'version', 3)) {
    return [{
      type: 'output',
      text: [
        'Huawei Versatile Routing Platform Software',
        'VRP (R) software, Version 5.170 (eNSP Virtual Simulation Engine)',
        `Model: ${dev.kind === 'router' ? 'AR2220' : 'CloudEngine S5735-L24T4X-A'}`,
        `Hostname: ${dev.name} | MAC: ${dev.mac}`,
      ].join('\n'),
    }];
  }

  if (matchPrefix(sub, 'interface', 3)) {
    const lines = ['Interface                     PHY     Protocol  Peer / Info'];
    for (const iface of Object.values(dev.interfaces)) {
      const link = links.find(
        (l) => l.cableType === 'copper' && ((l.from.deviceId === dev.id && l.from.port === iface.shortName) || (l.to.deviceId === dev.id && l.to.port === iface.shortName))
      );
      const ev = link ? evalRes.links[link.id] : null;
      const peer = link
        ? link.from.deviceId === dev.id
          ? `${devMap.get(link.to.deviceId)?.name} ${link.to.port}`
          : `${devMap.get(link.from.deviceId)?.name} ${link.from.port}`
        : iface.shortName.startsWith('Lo')
          ? 'Loopback'
          : iface.dot1qVid
            ? `dot1q VLAN ${iface.dot1qVid}`
            : '(not connected)';
      const phy = iface.shutdown ? '*down' : iface.shortName.startsWith('Lo') || ev?.physicalUp ? 'up' : 'down';
      const proto = iface.shortName.startsWith('Lo') || (ev?.physicalUp && ev.stpState !== 'blocking') ? 'up' : 'down';
      if (link || iface.ip || iface.dot1qVid || iface.ethTrunkId !== null || iface.linkType !== 'hybrid' || iface.shutdown) {
        lines.push(`${iface.name.padEnd(30)}${phy.padEnd(8)}${proto.padEnd(10)}${peer}`);
      }
    }
    if (lines.length === 1) lines.push('(no connected or configured interfaces yet)');
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'lldp', 3)) {
    if (!dev.lldpEnabled) return [{ type: 'info', text: 'Info: LLDP is disabled on this device. Run "lldp enable".' }];
    const lines = ['Local Intf          Neighbor Dev        Neighbor Intf       Status'];
    for (const link of links.filter((l) => l.cableType === 'copper')) {
      const ev = evalRes.links[link.id];
      if (!ev?.physicalUp) continue;
      if (link.from.deviceId === dev.id) {
        const peer = devMap.get(link.to.deviceId);
        if (peer) lines.push(`${link.from.port.padEnd(20)}${peer.name.padEnd(20)}${link.to.port.padEnd(20)}${ev.badgeText}`);
      } else if (link.to.deviceId === dev.id) {
        const peer = devMap.get(link.from.deviceId);
        if (peer) lines.push(`${link.to.port.padEnd(20)}${peer.name.padEnd(20)}${link.from.port.padEnd(20)}${ev.badgeText}`);
      }
    }
    if (lines.length === 1) lines.push('(no active physical neighbors)');
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'ip', 2) && args[1]) {
    const arg2 = args[1].toLowerCase();
    if (matchPrefix(arg2, 'pool', 2)) {
      const pools = Object.values(dev.dhcpPools || {});
      const lines = [
        `DHCP Service: ${dev.dhcpEnabled ? 'ENABLED' : 'DISABLED (run "dhcp enable")'}`,
        '------------------------------------------------------------------------',
      ];
      if (pools.length === 0) {
        lines.push('No global IP pools configured.');
      } else {
        for (const p of pools) {
          const leases = (dev.dhcpLeases || []).filter((l) => l.poolName === p.name);
          lines.push(`Pool-name      : ${p.name}`);
          lines.push(` Network       : ${p.network ? `${p.network}/${p.prefixLen} (${p.mask})` : '(unset)'}`);
          lines.push(` Gateway       : ${p.gateway || '(unset)'}   DNS: ${p.dnsList.join(', ') || '(unset)'}`);
          lines.push(` Active Leases : ${leases.length}`);
          for (const l of leases) {
            lines.push(`   - ${l.ip.padEnd(16)} MAC: ${l.mac}  Client: ${l.clientName}`);
          }
          lines.push('');
        }
      }
      const ifaceLeases = (dev.dhcpLeases || []).filter((l) => l.poolName.startsWith('interface-'));
      if (ifaceLeases.length > 0) {
        lines.push('Interface-Pool Active Leases:');
        for (const l of ifaceLeases) lines.push(`   - ${l.ip.padEnd(16)} MAC: ${l.mac}  Client: ${l.clientName}`);
      }
      return [{ type: 'output', text: lines.join('\n').trimEnd() }];
    }

    if (matchPrefix(arg2, 'interface', 3)) {
      const lines = ['Interface                     IP Address/Mask      Physical   Protocol'];
      for (const vf of Object.values(dev.vlanifs || {}).sort((a, b) => a.vlanId - b.vlanId)) {
        const up = !vf.shutdown && dev.vlans.includes(vf.vlanId);
        lines.push(`${`Vlanif${vf.vlanId}`.padEnd(30)}${`${vf.ip}/${vf.prefixLen}`.padEnd(21)}${(up ? 'up' : 'down').padEnd(11)}${up ? 'up' : 'down'}`);
      }
      for (const iface of Object.values(dev.interfaces)) {
        if (iface.ip && iface.prefixLen) {
          const parent = iface.shortName.includes('.') ? iface.shortName.split('.')[0] : iface.shortName;
          const isLo = iface.shortName.startsWith('Lo');
          const link = links.find((l) => l.cableType === 'copper' && ((l.from.deviceId === dev.id && l.from.port === parent) || (l.to.deviceId === dev.id && l.to.port === parent)));
          const up = !iface.shutdown && (isLo || Boolean(link && evalRes.links[link.id]?.physicalUp));
          lines.push(`${iface.name.padEnd(30)}${`${iface.ip}/${iface.prefixLen}`.padEnd(21)}${(up ? 'up' : 'down').padEnd(11)}${up ? 'up' : 'down'}`);
        }
      }
      if (lines.length === 1) lines.push('(no Layer-3 IP interfaces configured)');
      return [{ type: 'output', text: lines.join('\n') }];
    }

    if (matchPrefix(arg2, 'routing-table', 3)) {
      const lines = ['Destination/Mask        Proto   Pre  Cost  NextHop         Interface'];
      for (const vf of Object.values(dev.vlanifs || {})) {
        const net = networkOf(vf.ip, vf.prefixLen);
        lines.push(`${`${net}/${vf.prefixLen}`.padEnd(24)}Direct  0    0     ${vf.ip.padEnd(16)}Vlanif${vf.vlanId}`);
      }
      for (const iface of Object.values(dev.interfaces)) {
        if (iface.ip && iface.prefixLen) {
          const net = networkOf(iface.ip, iface.prefixLen);
          lines.push(`${`${net}/${iface.prefixLen}`.padEnd(24)}Direct  0    0     ${iface.ip.padEnd(16)}${iface.shortName}`);
        }
      }
      for (const r of dev.staticRoutes) {
        lines.push(`${`${r.destination}/${r.prefixLen}`.padEnd(24)}Static  ${String(r.preference ?? 60).padEnd(5)}0     ${r.nextHop.padEnd(16)}—`);
      }
      for (const dr of evalRes.dynamicRoutesByDevice[dev.id] || []) {
        const pre = dr.proto === 'OSPF' ? '10' : '100';
        lines.push(`${`${dr.destination}/${dr.prefixLen}`.padEnd(24)}${dr.proto.padEnd(8)}${pre.padEnd(5)}${String(dr.cost).padEnd(6)}${dr.nextHop.padEnd(16)}${dr.outInterface}`);
      }
      return [{ type: 'output', text: lines.join('\n') }];
    }
  }

  if (matchPrefix(sub, 'ospf', 2)) {
    const peers = evalRes.ospfNeighborsByDevice[dev.id] || [];
    const lines = ['Area ID          Router ID        Peer IP          State   Peer Device'];
    if (peers.length === 0) lines.push('(no OSPF neighbors formed yet — configure matching area & network statements)');
    else {
      for (const p of peers) {
        lines.push(`${p.areaId.padEnd(17)}${p.peerRouterId.padEnd(17)}${p.peerIp.padEnd(17)}${p.state.padEnd(8)}${p.peerName}`);
      }
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'vrrp', 2)) {
    const lines = ['Interface          VRID  State   Priority  Virtual IP'];
    for (const vf of Object.values(dev.vlanifs || {})) {
      for (const vg of Object.values(vf.vrrpGroups || {})) {
        lines.push(`${`Vlanif${vf.vlanId}`.padEnd(19)}${String(vg.vrid).padEnd(6)}${(vg.priority >= 100 ? 'Master' : 'Backup').padEnd(8)}${String(vg.priority).padEnd(10)}${vg.virtualIp}`);
      }
    }
    for (const iface of Object.values(dev.interfaces)) {
      for (const vg of Object.values(iface.vrrpGroups || {})) {
        lines.push(`${iface.shortName.padEnd(19)}${String(vg.vrid).padEnd(6)}${(vg.priority >= 100 ? 'Master' : 'Backup').padEnd(8)}${String(vg.priority).padEnd(10)}${vg.virtualIp}`);
      }
    }
    if (lines.length === 1) lines.push('(no VRRP groups configured)');
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'acl', 2)) {
    const acls = Object.values(dev.acls || {});
    if (acls.length === 0) return [{ type: 'output', text: 'Info: No ACLs configured.' }];
    const lines: string[] = [];
    for (const a of acls.sort((x, y) => x.number - y.number)) {
      lines.push(`${a.number >= 3000 ? 'Advanced' : 'Basic'} ACL ${a.number}, ${a.rules.length} rule(s):`);
      for (const r of [...a.rules].sort((x, y) => x.id - y.id)) {
        lines.push(`  rule ${r.id} ${r.action} ${r.protocol} ${r.sourceIp ? `source ${r.sourceIp} ${r.sourceWildcard || ''}` : ''} ${r.destIp ? `destination ${r.destIp} ${r.destWildcard || ''}` : ''}`.trimEnd());
      }
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'nat', 3)) {
    const lines = ['NAT Rules:'];
    for (const iface of Object.values(dev.interfaces)) {
      if (iface.natOutboundAcl) lines.push(`  Outbound Easy-IP on ${iface.name} (ACL ${iface.natOutboundAcl})`);
    }
    for (const ns of dev.natStatics || []) lines.push(`  Static NAT global ${ns.globalIp} ↔ inside ${ns.insideIp}`);
    if (lines.length === 1) lines.push('  (no NAT rules configured)');
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'arp', 3)) {
    const allL3 = collectL3Interfaces(allDevices).filter((i) => i.deviceId !== dev.id);
    const lines = ['IP ADDRESS      MAC ADDRESS     DEVICE'];
    for (const d of allDevices) {
      if (d.kind === 'pc' && d.pcConfig?.ip) lines.push(`${d.pcConfig.ip.padEnd(16)}${d.mac.padEnd(16)}${d.name}`);
    }
    for (const l3 of allL3.slice(0, 12)) {
      const peerDev = devMap.get(l3.deviceId);
      if (peerDev) lines.push(`${l3.ip.padEnd(16)}${peerDev.mac.padEnd(16)}${l3.deviceName} (${l3.ifLabel})`);
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'mac-address', 3)) {
    const lines = ['MAC Address      VLAN   Port'];
    for (const link of links.filter((l) => l.cableType === 'copper')) {
      if (link.from.deviceId === dev.id) {
        const p = devMap.get(link.to.deviceId);
        if (p) lines.push(`${p.mac.padEnd(17)}${String(dev.interfaces[link.from.port]?.defaultVlan || 1).padEnd(7)}${link.from.port}`);
      } else if (link.to.deviceId === dev.id) {
        const p = devMap.get(link.from.deviceId);
        if (p) lines.push(`${p.mac.padEnd(17)}${String(dev.interfaces[link.to.port]?.defaultVlan || 1).padEnd(7)}${link.to.port}`);
      }
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'port', 2) && args[1] && matchPrefix(args[1], 'vlan', 2)) {
    const lines = ['Port                        Link Type    PVID  Trunk VLAN List'];
    for (const iface of Object.values(dev.interfaces)) {
      if (iface.ethTrunkId !== null) continue;
      if (iface.linkType !== 'hybrid' || iface.defaultVlan !== 1) {
        const list = iface.linkType === 'trunk' ? iface.trunkAllowedVlans.join(' ') : '-';
        lines.push(`${iface.name.padEnd(28)}${iface.linkType.padEnd(13)}${String(iface.defaultVlan).padEnd(6)}${list}`);
      }
    }
    for (const t of Object.values(dev.ethTrunks || {})) {
      lines.push(`${`Eth-Trunk${t.id}`.padEnd(28)}${t.linkType.padEnd(13)}${String(t.defaultVlan).padEnd(6)}${t.trunkAllowedVlans.join(' ')}`);
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (matchPrefix(sub, 'dhcp', 3)) {
    const leases = dev.dhcpLeases || [];
    return [{
      type: 'output',
      text: [
        'DHCP Server Statistics:',
        `  DHCP Service : ${dev.dhcpEnabled ? 'Enabled' : 'Disabled'}`,
        `  Active Pools : ${Object.keys(dev.dhcpPools || {}).length}`,
        `  Active Leases: ${leases.length}`,
      ].join('\n'),
    }];
  }

  if (matchPrefix(sub, 'ssh', 3) || matchPrefix(sub, 'telnet', 3) || matchPrefix(sub, 'rsa', 3)) {
    return [{
      type: 'output',
      text: `SSH (Stelnet) server: ${dev.sshEnabled ? 'Enable' : 'Disable'} | Telnet server: ${dev.telnetEnabled ? 'Enable' : 'Disable'} | RSA Key: ${dev.rsaKeyCreated ? 'Generated (2048b)' : 'None'}`,
    }];
  }

  if (isSwitchKind(dev.kind) && matchPrefix(sub, 'vlan', 2)) {
    const lines = [`Total VLANs: ${dev.vlans.length}`, 'VID   Ports'];
    for (const vid of [...dev.vlans].sort((a, b) => a - b)) {
      const ports: string[] = [];
      for (const t of Object.values(dev.ethTrunks)) {
        if (t.linkType === 'trunk' && t.trunkAllowedVlans.includes(vid)) ports.push(`TG:Eth-Trunk${t.id}`);
      }
      for (const iface of Object.values(dev.interfaces)) {
        if (iface.ethTrunkId !== null) continue;
        if (iface.linkType === 'access' && iface.defaultVlan === vid) ports.push(`UT:${iface.shortName}`);
        if (iface.linkType === 'trunk' && iface.trunkAllowedVlans.includes(vid)) ports.push(`TG:${iface.shortName}`);
        if (iface.hybridUntaggedVlans?.includes(vid)) ports.push(`UT:${iface.shortName}`);
        if (iface.hybridTaggedVlans?.includes(vid)) ports.push(`TG:${iface.shortName}`);
      }
      lines.push(`${String(vid).padEnd(6)}${ports.length ? ports.join('  ') : vid === 1 ? '(default ports)' : '(none)'}`);
    }
    return [{ type: 'output', text: lines.join('\n') }];
  }

  if (isSwitchKind(dev.kind) && matchPrefix(sub, 'eth-trunk', 3)) {
    const trunks = Object.values(dev.ethTrunks);
    if (trunks.length === 0) return [{ type: 'output', text: 'Info: No Eth-Trunk configured.' }];
    const out: string[] = [];
    for (const t of trunks) {
      let upMembers = 0;
      const rows = t.members.map((m) => {
        const link = links.find((l) => l.cableType === 'copper' && ((l.from.deviceId === dev.id && l.from.port === m) || (l.to.deviceId === dev.id && l.to.port === m)));
        const ok = Boolean(link && evalRes.links[link.id]?.ethTrunkUp);
        if (ok) upMembers++;
        return `${dev.interfaces[m].name.padEnd(30)}${(ok ? 'Up (Selected)' : 'Down').padEnd(16)}1`;
      });
      out.push(`Eth-Trunk${t.id} | Mode: ${t.mode} | Operate: ${upMembers > 0 ? 'UP' : 'DOWN'} (${upMembers}/${t.members.length} active)`);
      out.push('PortName                      Status          Weight');
      out.push(...(rows.length ? rows : ['(no members)']));
      out.push('');
    }
    return [{ type: 'output', text: out.join('\n').trimEnd() }];
  }

  if (isSwitchKind(dev.kind) && matchPrefix(sub, 'stp', 2)) {
    const arg = (args[1] || '').toLowerCase();
    if (matchPrefix(arg, 'region-configuration', 3)) {
      const lines = [`Region name : ${dev.mstp.activeRegionName || '(default)'}`, `Activated   : ${dev.mstp.regionActivated ? 'Yes' : 'No'}`];
      const map = dev.mstp.regionActivated ? dev.mstp.activeInstanceVlanMap : dev.mstp.stagedInstanceVlanMap;
      for (const inst of Object.keys(map).map(Number).sort((a, b) => a - b)) lines.push(`Instance ${inst}  : VLAN ${map[inst].join(', ')}`);
      return [{ type: 'output', text: lines.join('\n') }];
    }
    const stpRows = evalRes.stpByDevice[dev.id] || [];
    const lines = [' MSTID  Port                        Role  STP State'];
    if (stpRows.length === 0) lines.push(' (no active STP ports — connect switches with copper cables)');
    else for (const r of stpRows) lines.push(` ${String(r.mstId).padEnd(7)}${r.port.padEnd(28)}${r.role.padEnd(6)}${r.state}`);
    return [{ type: 'output', text: lines.join('\n') }];
  }

  return [{ type: 'error', text: `Error: Unrecognized display command "${args.join(' ')}". Type ? for help.` }];
}
