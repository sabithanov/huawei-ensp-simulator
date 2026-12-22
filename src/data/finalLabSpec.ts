import { createSandboxDevice } from '../context/SandboxContext';
import {
  evaluateSandboxTopology,
  requestDhcpLease,
  simulateSandboxPing,
} from '../engine/sandboxEngine';
import type { SandboxDevice, SandboxLink } from '../types/sandbox';

export const FINAL_LAB_MANAGED_IDS = ['A1', 'A2', 'D1', 'D2', 'C1', 'EdgeR1', 'DHCP', 'AC1'] as const;
export type FinalLabManagedId = (typeof FINAL_LAB_MANAGED_IDS)[number];

export interface FinalLabTaskEval {
  id: number;
  title: string;
  description: string;
  targetDevices: string[];
  completed: boolean;
  detail: string;
}

export interface FinalLabCheckItem {
  key: string;
  label: string;
  passed: boolean;
}

export interface FinalLabEvalSummary {
  tasks: FinalLabTaskEval[];
  checks: FinalLabCheckItem[];
  completedCount: number;
  totalCount: number;
  percent: number;
  linkStates: Record<string, { label: string; tone: 'emerald' | 'sky' | 'amber' | 'slate' }>;
}

/**
 * Creates the complete Huawei Datacom Final Laboratory #2 topology
 * matching https://github.com/Kaiyrkhan/Huawei-Datacom_eNSP/blob/main/Final_Laboratory.md
 */
export function createFinalLabTopology(): {
  devices: SandboxDevice[];
  links: SandboxLink[];
} {
  const devs: SandboxDevice[] = [];

  const add = (
    kind: SandboxDevice['kind'],
    name: string,
    id: string,
    x: number,
    y: number,
    opts?: {
      ip?: string;
      gw?: string;
      dns?: string;
      mode?: 'static' | 'dhcp';
      addEthernetPorts?: boolean;
    }
  ): SandboxDevice => {
    const d = createSandboxDevice(kind, devs, x, y, name, id);
    if (d.kind === 'pc' && opts) {
      d.pcConfig = {
        mode: opts.mode ?? 'static',
        ip: opts.ip ?? '',
        mask: '255.255.255.0',
        prefixLen: 24,
        gateway: opts.gw ?? '',
        dns: opts.dns,
      };
    }
    // Access switches A1 & A2 (S3700) in Final Lab use Ethernet0/0/1..22 alongside G0/0/1..2!
    if (opts?.addEthernetPorts) {
      for (const n of [1, 2, 3, 4, 5, 22]) {
        const s = `E0/0/${n}`;
        d.interfaces[s] = {
          name: `Ethernet0/0/${n}`,
          shortName: s,
          linkType: 'hybrid',
          defaultVlan: 1,
          trunkAllowedVlans: [1],
          ethTrunkId: null,
          stpEdgedPort: false,
          shutdown: false,
        };
      }
    }
    devs.push(d);
    return d;
  };

  // Top Cloud & Server Farm (exact visual coordinates matching Final_Laboratory_NetworkTopology_v1)
  add('pc', 'Internet', 'Internet', 520, 56, { ip: '192.168.137.1', gw: '192.168.137.254', mode: 'static' });
  add('router', 'EdgeR1', 'EdgeR1', 520, 200);
  add('access-switch', 'D3', 'D3', 820, 200, { addEthernetPorts: true });
  add('pc', 'Bridge', 'Bridge', 820, 56, { ip: '172.16.128.69', gw: '172.16.128.1', mode: 'static' });
  add('pc', 'HTTP Server', 'HTTPServer', 970, 62, { ip: '172.16.128.80', gw: '172.16.128.1', dns: '172.16.128.53', mode: 'static' });
  add('pc', 'DNS Server', 'DNSServer', 1020, 152, { ip: '172.16.128.53', gw: '172.16.128.1', dns: '8.8.8.8', mode: 'static' });
  add('pc', 'FTP Server', 'FTPServer', 1020, 248, { ip: '172.16.128.21', gw: '172.16.128.1', dns: '172.16.128.53', mode: 'static' });
  add('router', 'DHCP', 'DHCP', 900, 345);

  // Core Router C1 + Wireless Controller AC1
  add('router', 'C1', 'C1', 520, 355);
  add('core-switch', 'AC1', 'AC1', 110, 345);

  // Distribution L3 Switches D1 & D2
  add('core-switch', 'D1', 'D1', 330, 515);
  add('core-switch', 'D2', 'D2', 710, 515);

  // Access L2 Switches A1 & A2 (S3700 with Ethernet0/0/x + G0/0/1..2)
  add('access-switch', 'A1', 'A1', 330, 720, { addEthernetPorts: true });
  add('access-switch', 'A2', 'A2', 710, 720, { addEthernetPorts: true });

  // End Hosts & APs
  add('pc', 'AP1', 'AP1', 80, 720, { ip: '', gw: '10.1.43.254', mode: 'dhcp' });
  add('pc', 'AP2', 'AP2', 1000, 720, { ip: '', gw: '10.1.43.254', mode: 'dhcp' });

  add('pc', 'HTTP Client', 'HTTPClient', 180, 865, { ip: '172.16.111.10', gw: '172.16.111.254', dns: '172.16.128.53', mode: 'static' });
  add('pc', 'PC1', 'PC1', 280, 910, { ip: '', gw: '172.16.111.254', mode: 'dhcp' });
  add('pc', 'PC2', 'PC2', 440, 910, { ip: '', gw: '172.16.112.254', mode: 'dhcp' });
  add('pc', 'PC3', 'PC3', 610, 910, { ip: '', gw: '172.16.111.254', mode: 'dhcp' });
  add('pc', 'PC4', 'PC4', 790, 910, { ip: '', gw: '172.16.112.254', mode: 'dhcp' });

  // Note: D3 is an unmanaged L2 bridge switch in the server farm (default VLAN 1 forwarding)
  const links: SandboxLink[] = [
    // Internet & EdgeR1 & Server Farm (D3)
    { id: 'fl-inet', from: { deviceId: 'EdgeR1', port: 'G0/0/1' }, to: { deviceId: 'Internet', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-e-c1', from: { deviceId: 'EdgeR1', port: 'G0/0/0' }, to: { deviceId: 'C1', port: 'G0/0/0' }, cableType: 'copper' },
    { id: 'fl-e-d3', from: { deviceId: 'EdgeR1', port: 'G0/0/2' }, to: { deviceId: 'D3', port: 'E0/0/4' }, cableType: 'copper' },
    { id: 'fl-d3-br', from: { deviceId: 'D3', port: 'G0/0/1' }, to: { deviceId: 'Bridge', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-d3-http', from: { deviceId: 'D3', port: 'E0/0/1' }, to: { deviceId: 'HTTPServer', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-d3-dns', from: { deviceId: 'D3', port: 'E0/0/2' }, to: { deviceId: 'DNSServer', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-d3-ftp', from: { deviceId: 'D3', port: 'E0/0/3' }, to: { deviceId: 'FTPServer', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-d3-dhcp', from: { deviceId: 'D3', port: 'E0/0/5' }, to: { deviceId: 'DHCP', port: 'G0/0/0' }, cableType: 'copper' },

    // Core C1 <-> Distribution D1 & D2
    { id: 'fl-c1-d1', from: { deviceId: 'C1', port: 'G0/0/1' }, to: { deviceId: 'D1', port: 'G0/0/5' }, cableType: 'copper' },
    { id: 'fl-c1-d2', from: { deviceId: 'C1', port: 'G0/0/2' }, to: { deviceId: 'D2', port: 'G0/0/5' }, cableType: 'copper' },

    // AC1 <-> D1 & D2
    { id: 'fl-ac-d1', from: { deviceId: 'AC1', port: 'G0/0/1' }, to: { deviceId: 'D1', port: 'G0/0/24' }, cableType: 'copper' },
    { id: 'fl-ac-d2', from: { deviceId: 'AC1', port: 'G0/0/2' }, to: { deviceId: 'D2', port: 'G0/0/24' }, cableType: 'copper' },

    // D1 <-> D2 LACP Dual Link
    { id: 'fl-lacp-1', from: { deviceId: 'D1', port: 'G0/0/3' }, to: { deviceId: 'D2', port: 'G0/0/3' }, cableType: 'copper' },
    { id: 'fl-lacp-2', from: { deviceId: 'D1', port: 'G0/0/4' }, to: { deviceId: 'D2', port: 'G0/0/4' }, cableType: 'copper' },

    // Distribution D1/D2 <-> Access A1/A2 Full Mesh
    { id: 'fl-d1-a1', from: { deviceId: 'D1', port: 'G0/0/1' }, to: { deviceId: 'A1', port: 'G0/0/1' }, cableType: 'copper' },
    { id: 'fl-d1-a2', from: { deviceId: 'D1', port: 'G0/0/2' }, to: { deviceId: 'A2', port: 'G0/0/2' }, cableType: 'copper' },
    { id: 'fl-d2-a1', from: { deviceId: 'D2', port: 'G0/0/2' }, to: { deviceId: 'A1', port: 'G0/0/2' }, cableType: 'copper' },
    { id: 'fl-d2-a2', from: { deviceId: 'D2', port: 'G0/0/1' }, to: { deviceId: 'A2', port: 'G0/0/1' }, cableType: 'copper' },

    // Access A1/A2 <-> PCs & APs
    { id: 'fl-a1-ap1', from: { deviceId: 'A1', port: 'E0/0/22' }, to: { deviceId: 'AP1', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-a1-hc', from: { deviceId: 'A1', port: 'E0/0/3' }, to: { deviceId: 'HTTPClient', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-a1-pc1', from: { deviceId: 'A1', port: 'E0/0/1' }, to: { deviceId: 'PC1', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-a1-pc2', from: { deviceId: 'A1', port: 'E0/0/2' }, to: { deviceId: 'PC2', port: 'NIC' }, cableType: 'copper' },

    { id: 'fl-a2-pc3', from: { deviceId: 'A2', port: 'E0/0/1' }, to: { deviceId: 'PC3', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-a2-pc4', from: { deviceId: 'A2', port: 'E0/0/2' }, to: { deviceId: 'PC4', port: 'NIC' }, cableType: 'copper' },
    { id: 'fl-a2-ap2', from: { deviceId: 'A2', port: 'E0/0/22' }, to: { deviceId: 'AP2', port: 'NIC' }, cableType: 'copper' },
  ];

  return { devices: devs, links };
}

/**
 * Evaluates all 10 tasks of Kaiyrkhan/Huawei-Datacom_eNSP Final_Laboratory.md in real time.
 */
export function evaluateFinalLab(
  devices: SandboxDevice[],
  links: SandboxLink[]
): FinalLabEvalSummary {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const evalRes = evaluateSandboxTopology(devices, links);

  const a1 = byId.get('A1')!;
  const a2 = byId.get('A2')!;
  const d1 = byId.get('D1')!;
  const d2 = byId.get('D2')!;
  const c1 = byId.get('C1')!;
  const edge = byId.get('EdgeR1')!;
  const dhcp = byId.get('DHCP')!;
  const ac1 = byId.get('AC1')!;

  const hasVlans = (sw: SandboxDevice, list: number[]) => list.every((v) => sw.vlans.includes(v));
  const isAcc = (sw: SandboxDevice, p: string, v: number) =>
    sw.interfaces[p]?.linkType === 'access' && sw.interfaces[p]?.defaultVlan === v;
  const isTrk = (sw: SandboxDevice, p: string, list: number[]) =>
    sw.interfaces[p]?.linkType === 'trunk' && list.every((v) => sw.interfaces[p].trunkAllowedVlans.includes(v));

  // Task 1: VLANs 111, 112, 50 + Access/Trunk on A1, A2, D1, D2
  const t1Vlans = [a1, a2, d1, d2].every((s) => hasVlans(s, [111, 112, 50]));
  const t1Access =
    isAcc(a1, 'E0/0/1', 111) &&
    isAcc(a1, 'E0/0/2', 112) &&
    isAcc(a1, 'E0/0/3', 111) &&
    isAcc(a2, 'E0/0/1', 111) &&
    isAcc(a2, 'E0/0/2', 112);
  const t1Trunks =
    isTrk(a1, 'G0/0/1', [111, 112, 50]) &&
    isTrk(a1, 'G0/0/2', [111, 112, 50]) &&
    isTrk(a2, 'G0/0/1', [111, 112, 50]) &&
    isTrk(a2, 'G0/0/2', [111, 112, 50]) &&
    isTrk(d1, 'G0/0/1', [111, 112, 50]) &&
    isTrk(d1, 'G0/0/2', [111, 112, 50]) &&
    isTrk(d2, 'G0/0/1', [111, 112, 50]) &&
    isTrk(d2, 'G0/0/2', [111, 112, 50]);
  const task1 = t1Vlans && t1Access && t1Trunks;

  // Task 2: LACP Eth-Trunk 1 between D1 & D2 (G0/0/3, G0/0/4, trunk 111/112/50)
  const checkLacp = (sw: SandboxDevice) =>
    Object.values(sw.ethTrunks).some(
      (t) =>
        t.mode === 'lacp-static' &&
        t.linkType === 'trunk' &&
        [111, 112, 50].every((v) => t.trunkAllowedVlans.includes(v)) &&
        t.members.includes('G0/0/3') &&
        t.members.includes('G0/0/4')
    );
  const task2 = checkLacp(d1) && checkLacp(d2);

  // Task 3: MSTP Region HQ1 (inst 1=111, inst 2=112, inst 3=50) + D1 root 1,3 / D2 root 2
  const mstOk = (sw: SandboxDevice) =>
    sw.mstp.enabled &&
    sw.mstp.mode === 'mstp' &&
    sw.mstp.regionActivated &&
    sw.mstp.activeRegionName.trim().length > 0 &&
    (sw.mstp.activeInstanceVlanMap[1] || []).includes(111) &&
    (sw.mstp.activeInstanceVlanMap[2] || []).includes(112) &&
    (sw.mstp.activeInstanceVlanMap[3] || []).includes(50);
  const sameRegion =
    [a1, a2, d1, d2].every(mstOk) &&
    new Set([a1, a2, d1, d2].map((s) => s.mstp.activeRegionName)).size === 1;
  const d1Roots =
    (d1.mstp.instanceRootRoles[1] === 'primary' || d1.mstp.instancePriorities[1] === 0) &&
    (d1.mstp.instanceRootRoles[3] === 'primary' || d1.mstp.instancePriorities[3] === 0) &&
    (d1.mstp.instanceRootRoles[2] === 'secondary' || d1.mstp.instancePriorities[2] === 4096);
  const d2Roots =
    (d2.mstp.instanceRootRoles[2] === 'primary' || d2.mstp.instancePriorities[2] === 0) &&
    (d2.mstp.instanceRootRoles[1] === 'secondary' || d2.mstp.instancePriorities[1] === 4096) &&
    (d2.mstp.instanceRootRoles[3] === 'secondary' || d2.mstp.instancePriorities[3] === 4096);
  const task3 = sameRegion && d1Roots && d2Roots;

  // Task 4: VRRP on D1 & D2 (Vlanif 111/112/50 virtual IPs .254, D1 master 111/50 pri 105, D2 master 112 pri 105)
  const hasVrrp = (sw: SandboxDevice, vid: number, ip: string, vip: string, minPri = 100) => {
    const vf = sw.vlanifs[vid];
    if (!vf || vf.ip !== ip) return false;
    return Object.values(vf.vrrpGroups || {}).some((g) => g.virtualIp === vip && g.priority >= minPri);
  };
  const task4 =
    hasVrrp(d1, 111, '172.16.111.1', '172.16.111.254', 105) &&
    hasVrrp(d1, 112, '172.16.112.1', '172.16.112.254') &&
    hasVrrp(d1, 50, '10.1.50.1', '10.1.50.254', 105) &&
    hasVrrp(d2, 111, '172.16.111.2', '172.16.111.254') &&
    hasVrrp(d2, 112, '172.16.112.2', '172.16.112.254', 105) &&
    hasVrrp(d2, 50, '10.1.50.2', '10.1.50.254');

  // Task 5: L3 Uplinks & Loopback50 + Single-Area OSPF (D1, D2, C1, EdgeR1, DHCP)
  const d1OspfUp =
    d1.vlanifs[4]?.ip === '10.1.1.106' &&
    isAcc(d1, 'G0/0/5', 4) &&
    d1.interfaces['Lo50']?.ip === '50.3.3.3' &&
    (evalRes.ospfNeighborsByDevice['D1']?.length ?? 0) > 0;
  const d2OspfUp =
    d2.vlanifs[8]?.ip === '10.1.1.110' &&
    isAcc(d2, 'G0/0/5', 8) &&
    d2.interfaces['Lo50']?.ip === '50.4.4.4' &&
    (evalRes.ospfNeighborsByDevice['D2']?.length ?? 0) > 0;
  const c1OspfUp =
    c1.interfaces['G0/0/0']?.ip === '10.1.1.102' &&
    c1.interfaces['G0/0/1']?.ip === '10.1.1.105' &&
    c1.interfaces['G0/0/2']?.ip === '10.1.1.109' &&
    c1.interfaces['Lo50']?.ip === '50.2.2.2' &&
    (evalRes.ospfNeighborsByDevice['C1']?.length ?? 0) >= 3;
  const edgeOspfUp =
    edge.interfaces['G0/0/0']?.ip === '10.1.1.101' &&
    edge.interfaces['G0/0/1']?.ip === '192.168.137.254' &&
    edge.interfaces['G0/0/2']?.ip === '172.16.128.1' &&
    edge.interfaces['Lo50']?.ip === '50.1.1.1' &&
    (evalRes.ospfNeighborsByDevice['EdgeR1']?.length ?? 0) >= 2;
  const dhcpOspfUp =
    dhcp.interfaces['G0/0/0']?.ip === '172.16.128.67' &&
    dhcp.interfaces['Lo50']?.ip === '50.5.5.5' &&
    (evalRes.ospfNeighborsByDevice['DHCP']?.length ?? 0) > 0;
  const task5 = d1OspfUp && d2OspfUp && c1OspfUp && edgeOspfUp && dhcpOspfUp;

  // Task 6: DHCP Server (VLAN111, VLAN112 pools on DHCP router) + DHCP Relay on D1 & D2
  const pools = Object.values(dhcp.dhcpPools || {});
  const hasPool111 = pools.some((p) => p.network === '172.16.111.0' && p.gateway === '172.16.111.254');
  const hasPool112 = pools.some((p) => p.network === '172.16.112.0' && p.gateway === '172.16.112.254');
  const relayOk = (sw: SandboxDevice) =>
    sw.dhcpEnabled &&
    sw.vlanifs[111]?.dhcpSelect === 'relay' &&
    sw.vlanifs[111]?.dhcpRelayServerIp === '172.16.128.67' &&
    sw.vlanifs[112]?.dhcpSelect === 'relay' &&
    sw.vlanifs[112]?.dhcpRelayServerIp === '172.16.128.67';
  const dhcpServerReady =
    dhcp.dhcpEnabled && dhcp.interfaces['G0/0/0']?.dhcpSelect === 'global' && hasPool111 && hasPool112;
  const pc1DhcpTest = dhcpServerReady && relayOk(d1) ? requestDhcpLease('PC1', devices, links, evalRes).result.success : false;
  const task6 = dhcpServerReady && relayOk(d1) && relayOk(d2) && pc1DhcpTest;

  // Task 7: NAT Easy IP + Default Static Route + OSPF default-route-advertise on EdgeR1
  const edgeDefaultStatic = edge.staticRoutes.some((r) => r.destination === '0.0.0.0' && r.nextHop === '192.168.137.1');
  const edgeAdvDefault = Object.values(edge.ospfProcesses).some((p) => p.defaultRouteAdvertise);
  const edgeNatAcl = edge.interfaces['G0/0/1']?.natOutboundAcl;
  const edgeAclValid = Boolean(edgeNatAcl && (edge.acls[edgeNatAcl]?.rules.length ?? 0) >= 2);
  const task7 = edgeDefaultStatic && edgeAdvDefault && edgeAclValid;

  // Task 8: Management Vlanif50 on A1 (.101) & A2 (.102) + Default GW + SSH/Telnet AAA
  const mgmtOk =
    a1.vlanifs[50]?.ip === '10.1.50.101' &&
    a1.staticRoutes.some((r) => r.destination === '0.0.0.0' && r.nextHop === '10.1.50.254') &&
    a2.vlanifs[50]?.ip === '10.1.50.102' &&
    a2.staticRoutes.some((r) => r.destination === '0.0.0.0' && r.nextHop === '10.1.50.254');
  const remoteAccessConfigured = [a1, a2, d1, d2, c1, edge, dhcp].filter(
    (dev) => (dev.sshEnabled || dev.telnetEnabled) && Object.keys(dev.aaaUsers || {}).length > 0
  ).length;
  const task8 = mgmtOk && remoteAccessConfigured >= 2;

  // Task 9: Server Farm Reachability (HTTPClient 172.16.111.10 -> HTTP 172.16.128.80, DNS .53, FTP .21, TFTP .69)
  const httpReach = simulateSandboxPing('HTTPClient', '172.16.128.80', devices, links, evalRes).success;
  const dnsReach = simulateSandboxPing('HTTPClient', '172.16.128.53', devices, links, evalRes).success;
  const ftpReach = simulateSandboxPing('EdgeR1', '172.16.128.21', devices, links, evalRes).success;
  const tftpReach = simulateSandboxPing('EdgeR1', '172.16.128.69', devices, links, evalRes).success;
  const task9 = httpReach && dnsReach && ftpReach && tftpReach;

  // Task 10: WLAN AC1 Management VLAN 43 (10.1.43.254/24) + Trunks 43/100/200 + Loopback50 50.6.6.6
  const ac1Ok =
    hasVlans(ac1, [43, 100, 200]) &&
    ac1.vlanifs[43]?.ip === '10.1.43.254' &&
    ac1.interfaces['Lo50']?.ip === '50.6.6.6' &&
    isTrk(d1, 'G0/0/24', [43, 100, 200]) &&
    isTrk(d2, 'G0/0/24', [43, 100, 200]);
  const task10 = ac1Ok;

  const tasks: FinalLabTaskEval[] = [
    { id: 1, title: 'VLAN 111/112/50 + Access & Trunk порты (A1, A2, D1, D2)', description: 'Создайте VLAN 111, 112, 50, настройте Access-порты E0/0/1–3 на A1/A2 и Trunk-порты G0/0/1–2.', targetDevices: ['A1', 'A2', 'D1', 'D2'], completed: task1, detail: `VLAN:${t1Vlans ? 'OK' : '—'} Access:${t1Access ? 'OK' : '—'} Trunk:${t1Trunks ? 'OK' : '—'}` },
    { id: 2, title: 'LACP Eth-Trunk 1 между D1 и D2 (G0/0/3–4)', description: 'Объедините G0/0/3 и G0/0/4 в Eth-Trunk 1 (mode lacp-static, trunk allow VLAN 111 112 50).', targetDevices: ['D1', 'D2'], completed: task2, detail: task2 ? 'Eth-Trunk 1 (LACP) UP' : 'Ожидает настройки D1/D2' },
    { id: 3, title: 'MSTP домен HQ1 (Instances 1, 2, 3) и Root Bridge', description: 'Настройте единый MST-регион на A1, A2, D1, D2: I1→111, I2→112, I3→50; D1 Root I1/I3, D2 Root I2.', targetDevices: ['D1', 'D2', 'A1', 'A2'], completed: task3, detail: task3 ? `Регион "${d1.mstp.activeRegionName}" сошёлся` : 'Ожидает MSTP' },
    { id: 4, title: 'VRRP шлюзы на D1 и D2 (VLAN 111 / 112 / 50)', description: 'Настройте Vlanif 111, 112, 50 и VRRP virtual-ip .254 (D1 Master 111/50 pri 105, D2 Master 112 pri 105).', targetDevices: ['D1', 'D2'], completed: task4, detail: task4 ? 'VRRP Master/Backup активен' : 'Ожидает VRRP' },
    { id: 5, title: 'Single-Area OSPF Area 0 и Loopback50 (D1, D2, C1, EdgeR1, DHCP)', description: 'Настройте VLAN 4/8, IP стыков, Loopback50 (50.1..5) и OSPF Area 0 на всех L3-устройствах.', targetDevices: ['D1', 'D2', 'C1', 'EdgeR1', 'DHCP'], completed: task5, detail: `D1:${d1OspfUp ? 'OK' : '—'} D2:${d2OspfUp ? 'OK' : '—'} C1:${c1OspfUp ? 'OK' : '—'} EdgeR1:${edgeOspfUp ? 'OK' : '—'} DHCP:${dhcpOspfUp ? 'OK' : '—'}` },
    { id: 6, title: 'DHCP Server (пулы VLAN111/VLAN112) + DHCP Relay (D1, D2)', description: 'Настройте глобальные пулы на маршрутизаторе DHCP (172.16.128.67) и DHCP Relay на Vlanif 111/112 D1 и D2.', targetDevices: ['DHCP', 'D1', 'D2'], completed: task6, detail: task6 ? 'DHCP Server + Relay работают' : 'Ожидает DHCP' },
    { id: 7, title: 'NAT (Easy IP) и выход в Интернет на EdgeR1', description: 'Добавьте маршрут 0.0.0.0/0 → 192.168.137.1, OSPF default-route-advertise, ACL 2000 и nat outbound 2000 на G0/0/1.', targetDevices: ['EdgeR1'], completed: task7, detail: task7 ? 'NAT Easy IP + 0.0.0.0/0 активен' : 'Ожидает NAT/Route' },
    { id: 8, title: 'Управление MGMT VLAN 50 (A1/A2) и SSH / Telnet (AAA)', description: 'Настройте Vlanif50 на A1 (.101) и A2 (.102) + default route 10.1.50.254 и включите SSH/Telnet + AAA.', targetDevices: ['A1', 'A2', 'D1', 'D2'], completed: task8, detail: `MGMT:${mgmtOk ? 'OK' : '—'} SSH/Telnet:${remoteAccessConfigured} устр.` },
    { id: 9, title: 'Связь с серверной фермой (HTTP .80, DNS .53, FTP .21, TFTP .69)', description: 'Обеспечьте полную L3-доступность серверов 172.16.128.0/24 от клиентов VLAN 111 и EdgeR1.', targetDevices: ['EdgeR1', 'C1', 'D1'], completed: task9, detail: `HTTP:${httpReach ? 'OK' : '—'} DNS:${dnsReach ? 'OK' : '—'} FTP:${ftpReach ? 'OK' : '—'} TFTP:${tftpReach ? 'OK' : '—'}` },
    { id: 10, title: 'WLAN Контроллер AC1 (VLAN 43/100/200, Vlanif43, Lo50)', description: 'Настройте Trunk VLAN 43/100/200 между AC1 и D1/D2, Vlanif43 (10.1.43.254/24) и Loopback50 (50.6.6.6/32).', targetDevices: ['AC1', 'D1', 'D2'], completed: task10, detail: task10 ? 'AC1 готов' : 'Ожидает AC1' },
  ];

  const checks: FinalLabCheckItem[] = [
    { key: 'vlan', label: 'VLAN 111/112/50 & Trunk', passed: task1 },
    { key: 'lacp', label: 'Eth-Trunk (LACP) D1 ↔ D2', passed: task2 },
    { key: 'mstp', label: 'MSTP (HQ1 · Instances 1–3)', passed: task3 },
    { key: 'vrrp', label: 'VRRP Gateways (.254)', passed: task4 },
    { key: 'ospf', label: 'Single-Area OSPF (Area 0)', passed: task5 },
    { key: 'dhcp', label: 'DHCP Server + Relay (.67)', passed: task6 },
    { key: 'nat', label: 'NAT Easy IP & Default Route', passed: task7 },
    { key: 'remote', label: 'MGMT VLAN 50 + SSH/Telnet', passed: task8 },
    { key: 'servers', label: 'HTTP / DNS / FTP / TFTP', passed: task9 },
    { key: 'wlan', label: 'WLAN AC1 (VLAN 43/100/200)', passed: task10 },
  ];

  const completedCount = tasks.filter((t) => t.completed).length;
  const totalCount = tasks.length;
  const percent = Math.round((completedCount / totalCount) * 100);

  const linkStates: FinalLabEvalSummary['linkStates'] = {};
  for (const lk of links) {
    const ev = evalRes.links[lk.id];
    if (!ev) continue;
    linkStates[lk.id] = {
      label: ev.badgeText,
      tone: ev.badgeTone === 'rose' ? 'slate' : ev.badgeTone,
    };
  }

  return { tasks, checks, completedCount, totalCount, percent, linkStates };
}
