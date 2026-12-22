import type {
  CriterionEvalResult,
  CustomExamPackage,
  ExamCriterion,
  ExamEvalReport,
  ExamSubmissionPackage,
} from '../types/exam';
import type { SandboxDevice, SandboxLink } from '../types/sandbox';
import {
  evaluateSandboxTopology,
  isSwitchKind,
  requestDhcpLease,
  simulateSandboxPing,
} from './sandboxEngine';

function findDeviceByName(devices: SandboxDevice[], name?: string): SandboxDevice | undefined {
  if (!name) return undefined;
  const target = name.trim().toLowerCase();
  return devices.find((d) => d.name.trim().toLowerCase() === target);
}

/**
 * Strips all CLI configuration from Switches & Routers so students start from a clean factory device,
 * preserving device names, models, coordinates, and optionally PC static IP configs.
 */
export function stripDeviceConfigsForStudent(
  devices: SandboxDevice[],
  options: { resetPcIps?: boolean } = {}
): SandboxDevice[] {
  return devices.map((raw) => {
    const d = JSON.parse(JSON.stringify(raw)) as SandboxDevice;
    d.poweredOn = true;
    d.cliContext = { view: 'user' };
    d.cliHistory = [];

    if (d.kind === 'pc') {
      if (options.resetPcIps && d.pcConfig) {
        d.pcConfig = {
          mode: d.pcConfig.mode,
          ip: '',
          mask: '255.255.255.0',
          prefixLen: 24,
          gateway: '',
        };
      }
      return d;
    }
    if (d.kind === 'notebook') return d;

    // Reset Switch or Router to clean factory defaults
    d.vlans = isSwitchKind(d.kind) ? [1] : [];
    d.ethTrunks = {};
    d.vlanifs = {};
    d.staticRoutes = [];
    d.dhcpEnabled = false;
    d.dhcpPools = {};
    d.dhcpLeases = [];
    d.ospfProcesses = {};
    d.ripProcesses = {};
    d.acls = {};
    d.natStatics = [];
    d.aaaUsers = {};
    d.mstp = {
      enabled: true,
      mode: 'mstp',
      stagedRegionName: '',
      stagedRevisionLevel: 0,
      stagedInstanceVlanMap: {},
      activeRegionName: '',
      activeRevisionLevel: 0,
      activeInstanceVlanMap: {},
      regionActivated: false,
      instancePriorities: { 0: 32768, 1: 32768, 2: 32768 },
      instanceRootRoles: { 0: 'normal', 1: 'normal', 2: 'normal' },
    };

    // Keep only base physical ports, reset all settings
    const cleanIfaces: SandboxDevice['interfaces'] = {};
    if (d.kind === 'router') {
      for (let i = 0; i < d.portCount; i++) {
        const s = `G0/0/${i}`;
        cleanIfaces[s] = {
          name: `GigabitEthernet0/0/${i}`,
          shortName: s,
          linkType: 'routed',
          defaultVlan: 1,
          trunkAllowedVlans: [],
          ethTrunkId: null,
          stpEdgedPort: false,
          shutdown: false,
        };
      }
    } else {
      for (let i = 1; i <= d.portCount; i++) {
        const s = `G0/0/${i}`;
        cleanIfaces[s] = {
          name: `GigabitEthernet0/0/${i}`,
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
    d.interfaces = cleanIfaces;
    return d;
  });
}

/**
 * Objective server-independent grading engine:
 * Evaluates every criterion directly against the real simulation engine on the student's topology.
 */
export function evaluateExamCriteria(
  criteria: ExamCriterion[],
  devices: SandboxDevice[],
  links: SandboxLink[]
): ExamEvalReport {
  const evalRes = evaluateSandboxTopology(devices, links);
  const results: CriterionEvalResult[] = [];

  for (const c of criteria) {
    let passed = false;
    let detail = '';

    switch (c.type) {
      case 'vlan': {
        const dev = findDeviceByName(devices, c.deviceName);
        const expected = c.vlans && c.vlans.length > 0 ? c.vlans : [10];
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const missing = expected.filter((v) => !dev.vlans.includes(v));
          passed = missing.length === 0;
          detail = passed
            ? `${dev.name} has VLAN(s) ${expected.join(', ')}.`
            : `${dev.name} missing VLAN(s): ${missing.join(', ')}.`;
        }
        break;
      }

      case 'port-access': {
        const dev = findDeviceByName(devices, c.deviceName);
        const port = c.port || 'G0/0/1';
        const expectedVlan = c.vlans?.[0] ?? 10;
        const iface = dev?.interfaces[port];
        if (!dev || !iface) {
          detail = `${c.deviceName} ${port} not found.`;
        } else {
          passed =
            !iface.shutdown &&
            iface.linkType === 'access' &&
            iface.defaultVlan === expectedVlan &&
            dev.vlans.includes(expectedVlan);
          detail = passed
            ? `${dev.name} ${port} is Access VLAN ${expectedVlan}.`
            : `${dev.name} ${port} is ${iface.linkType} (VLAN ${iface.defaultVlan}), expected Access VLAN ${expectedVlan}.`;
        }
        break;
      }

      case 'port-trunk': {
        const dev = findDeviceByName(devices, c.deviceName);
        const port = c.port || 'G0/0/24';
        const expected = c.vlans && c.vlans.length > 0 ? c.vlans : [10, 20];
        const iface = dev?.interfaces[port];
        if (!dev || !iface) {
          detail = `${c.deviceName} ${port} not found.`;
        } else {
          const missing = expected.filter((v) => !iface.trunkAllowedVlans.includes(v));
          passed = !iface.shutdown && iface.linkType === 'trunk' && missing.length === 0;
          detail = passed
            ? `${dev.name} ${port} is Trunk allowing VLANs ${expected.join(', ')}.`
            : `${dev.name} ${port}: link-type=${iface.linkType}, missing allowed VLANs: ${missing.join(', ') || 'none'}.`;
        }
        break;
      }

      case 'eth-trunk': {
        const dev = findDeviceByName(devices, c.deviceName);
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const trunks = Object.values(dev.ethTrunks || {});
          const validLacp = trunks.find((t) => {
            if (t.mode !== 'lacp-static' || t.members.length < 2 || t.shutdown) return false;
            return t.members.every((m) => {
              const lk = links.find(
                (l) =>
                  l.cableType === 'copper' &&
                  ((l.from.deviceId === dev.id && l.from.port === m) ||
                    (l.to.deviceId === dev.id && l.to.port === m))
              );
              return lk && evalRes.links[lk.id]?.ethTrunkUp;
            });
          });
          passed = Boolean(validLacp);
          detail = passed
            ? `${dev.name} Eth-Trunk${validLacp!.id} (LACP) is UP with ${validLacp!.members.join(', ')}.`
            : `${dev.name} has no active UP LACP Eth-Trunk with ≥2 member links.`;
        }
        break;
      }

      case 'mstp-region': {
        const targetDevs = c.deviceName
          ? [findDeviceByName(devices, c.deviceName)].filter(Boolean) as SandboxDevice[]
          : devices.filter((d) => isSwitchKind(d.kind));
        if (targetDevs.length === 0) {
          detail = 'No switch found.';
        } else {
          const allActivated = targetDevs.every(
            (s) => s.mstp.enabled && s.mstp.mode === 'mstp' && s.mstp.regionActivated && s.mstp.activeRegionName
          );
          const names = new Set(targetDevs.map((s) => s.mstp.activeRegionName));
          passed = allActivated && names.size === 1;
          detail = passed
            ? `Unified MSTP region "${targetDevs[0].mstp.activeRegionName}" active on ${targetDevs.map((s) => s.name).join(', ')}.`
            : 'MSTP region not configured, not activated, or region-name differs across switches.';
        }
        break;
      }

      case 'mstp-root': {
        const dev = findDeviceByName(devices, c.deviceName);
        const inst = c.instanceId ?? 1;
        const expectedRole = c.role ?? 'primary';
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const role = dev.mstp.instanceRootRoles[inst];
          const pri = dev.mstp.instancePriorities[inst] ?? 32768;
          passed =
            expectedRole === 'primary'
              ? role === 'primary' || pri === 0
              : role === 'secondary' || pri === 4096;
          detail = passed
            ? `${dev.name} is MST instance ${inst} ${expectedRole} root (priority ${pri}).`
            : `${dev.name} MST instance ${inst} priority is ${pri}, expected ${expectedRole}.`;
        }
        break;
      }

      case 'interface-ip': {
        const dev = findDeviceByName(devices, c.deviceName);
        const portName = (c.port || '').trim();
        const expectedIp = (c.ip || '').trim();
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else if (/^vlanif/i.test(portName)) {
          const vid = Number(portName.replace(/^vlanif\s*/i, ''));
          const vf = dev.vlanifs?.[vid];
          passed = Boolean(
            vf &&
              dev.vlans.includes(vid) &&
              vf.ip === expectedIp &&
              (!c.prefixLen || vf.prefixLen === c.prefixLen)
          );
          detail = passed
            ? `${dev.name} Vlanif${vid} = ${vf!.ip}/${vf!.prefixLen}.`
            : `${dev.name} Vlanif${vid} is ${vf ? `${vf.ip}/${vf.prefixLen}` : 'unconfigured'}, expected ${expectedIp}${c.prefixLen ? `/${c.prefixLen}` : ''}.`;
        } else {
          const iface =
            dev.interfaces[portName] ||
            Object.values(dev.interfaces).find((i) => i.name.toLowerCase() === portName.toLowerCase());
          passed = Boolean(
            iface &&
              !iface.shutdown &&
              iface.ip === expectedIp &&
              (!c.prefixLen || iface.prefixLen === c.prefixLen)
          );
          detail = passed
            ? `${dev.name} ${iface!.shortName} = ${iface!.ip}/${iface!.prefixLen}.`
            : `${dev.name} ${portName} is ${iface?.ip ? `${iface.ip}/${iface.prefixLen}` : 'unconfigured'}, expected ${expectedIp}${c.prefixLen ? `/${c.prefixLen}` : ''}.`;
        }
        break;
      }

      case 'dhcp-server': {
        const dev = findDeviceByName(devices, c.deviceName);
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const hasIfDhcp =
            Object.values(dev.vlanifs || {}).some((v) => Boolean(v.dhcpSelect)) ||
            Object.values(dev.interfaces || {}).some((i) => Boolean(i.dhcpSelect));
          const hasPool = Object.values(dev.dhcpPools || {}).some((p) => Boolean(p.network));
          const interfaceOnly =
            Object.values(dev.vlanifs || {}).some((v) => v.dhcpSelect === 'interface') ||
            Object.values(dev.interfaces || {}).some((i) => i.dhcpSelect === 'interface');

          // Also check if any PC can receive a lease from this server or already got one
          const pcs = devices.filter((d) => d.kind === 'pc');
          let leaseWorked = dev.dhcpLeases.length > 0;
          if (!leaseWorked && dev.dhcpEnabled && hasIfDhcp) {
            for (const pc of pcs) {
              const test = requestDhcpLease(pc.id, devices, links, evalRes);
              if (test.result.success && test.result.serverDeviceId === dev.id) {
                leaseWorked = true;
                break;
              }
            }
          }
          passed = dev.dhcpEnabled && hasIfDhcp && (hasPool || interfaceOnly || leaseWorked);
          detail = passed
            ? `${dev.name} DHCP service active${leaseWorked ? ' and issuing valid leases' : ''}.`
            : `${dev.name}: dhcpEnabled=${dev.dhcpEnabled}, pools=${Object.keys(dev.dhcpPools || {}).length}, dhcpSelect=${hasIfDhcp}.`;
        }
        break;
      }

      case 'ospf-neighbor': {
        const dev = findDeviceByName(devices, c.deviceName);
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const peers = evalRes.ospfNeighborsByDevice[dev.id] || [];
          passed = peers.length > 0;
          detail = passed
            ? `${dev.name} has ${peers.length} OSPF Full neighbor(s): ${peers.map((p) => p.peerName).join(', ')}.`
            : `${dev.name} has no OSPF Full neighbors.`;
        }
        break;
      }

      case 'static-route': {
        const dev = findDeviceByName(devices, c.deviceName);
        const dst = (c.ip || '').trim();
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const found = dev.staticRoutes.find((r) => !dst || r.destination === dst);
          passed = Boolean(found);
          detail = passed
            ? `${dev.name} has static route ${found!.destination}/${found!.prefixLen} → ${found!.nextHop}.`
            : `${dev.name} missing static route${dst ? ` for ${dst}` : ''}.`;
        }
        break;
      }

      case 'vrrp': {
        const dev = findDeviceByName(devices, c.deviceName);
        const vip = (c.ip || '').trim();
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const allGroups = [
            ...Object.values(dev.vlanifs || {}).flatMap((v) => Object.values(v.vrrpGroups || {})),
            ...Object.values(dev.interfaces || {}).flatMap((i) => Object.values(i.vrrpGroups || {})),
          ];
          const match = allGroups.find((g) => g.virtualIp && (!vip || g.virtualIp === vip));
          passed = Boolean(match);
          detail = passed
            ? `${dev.name} VRRP VRID ${match!.vrid} virtual-ip ${match!.virtualIp} (pri ${match!.priority}).`
            : `${dev.name} missing VRRP group${vip ? ` for virtual IP ${vip}` : ''}.`;
        }
        break;
      }

      case 'acl': {
        const dev = findDeviceByName(devices, c.deviceName);
        if (!dev) {
          detail = `Device "${c.deviceName}" not found.`;
        } else {
          const hasRules = Object.values(dev.acls || {}).some((a) => a.rules.length > 0);
          const applied =
            Object.values(dev.interfaces || {}).some((i) => i.trafficFilterIn || i.trafficFilterOut || i.natOutboundAcl) ||
            Object.values(dev.vlanifs || {}).some((v) => v.trafficFilterIn || v.trafficFilterOut);
          passed = hasRules && applied;
          detail = passed
            ? `${dev.name} ACL configured and applied.`
            : `${dev.name}: ACL rules=${hasRules}, applied on interface=${applied}.`;
        }
        break;
      }

      case 'ping-pass':
      case 'ping-fail': {
        const src = findDeviceByName(devices, c.deviceName);
        const targetIp = (c.ip || '').trim();
        if (!src || !targetIp) {
          detail = `Invalid Ping check (${c.deviceName} → ${targetIp}).`;
        } else {
          const pingRes = simulateSandboxPing(src.id, targetIp, devices, links, evalRes);
          passed = c.type === 'ping-pass' ? pingRes.success : !pingRes.success;
          detail = passed
            ? c.type === 'ping-pass'
              ? `Ping ${src.name} → ${targetIp} OK (${pingRes.hops.join(' → ')}).`
              : `Isolation verified: ${src.name} → ${targetIp} blocked (${pingRes.reason}).`
            : c.type === 'ping-pass'
              ? `Ping ${src.name} → ${targetIp} FAILED: ${pingRes.reason}`
              : `Expected isolation, but ${src.name} reached ${targetIp}!`;
        }
        break;
      }
    }

    results.push({
      criterion: c,
      passed,
      earnedPoints: passed ? c.points : 0,
      detail,
    });
  }

  const totalPossible = criteria.reduce((sum, c) => sum + c.points, 0);
  const totalEarned = results.reduce((sum, r) => sum + r.earnedPoints, 0);
  const passedCount = results.filter((r) => r.passed).length;
  const percent = totalPossible > 0 ? Math.round((totalEarned / totalPossible) * 100) : 0;

  return {
    totalEarned,
    totalPossible,
    percent,
    passedCount,
    totalCount: criteria.length,
    results,
  };
}

/**
 * Auto-extracts grading criteria from a teacher's already-configured working reference topology!
 */
export function extractCriteriaFromReference(
  devices: SandboxDevice[],
  links: SandboxLink[]
): ExamCriterion[] {
  const evalRes = evaluateSandboxTopology(devices, links);
  const list: ExamCriterion[] = [];
  let seq = 1;
  const nextId = () => `crit-${seq++}`;

  for (const d of devices) {
    if (d.kind === 'pc' || d.kind === 'notebook') continue;

    // VLANs
    const extraVlans = d.vlans.filter((v) => v !== 1);
    if (extraVlans.length > 0) {
      list.push({
        id: nextId(),
        title: `${d.name}: Create VLANs ${extraVlans.join(', ')}`,
        points: 10,
        type: 'vlan',
        deviceName: d.name,
        vlans: extraVlans,
      });
    }

    // Access & Trunk ports
    for (const iface of Object.values(d.interfaces)) {
      if (iface.ethTrunkId !== null) continue;
      if (iface.linkType === 'access' && iface.defaultVlan !== 1) {
        list.push({
          id: nextId(),
          title: `${d.name} ${iface.shortName}: Access VLAN ${iface.defaultVlan}`,
          points: 5,
          type: 'port-access',
          deviceName: d.name,
          port: iface.shortName,
          vlans: [iface.defaultVlan],
        });
      } else if (iface.linkType === 'trunk' && iface.trunkAllowedVlans.filter((v) => v !== 1).length > 0) {
        const allow = iface.trunkAllowedVlans.filter((v) => v !== 1);
        list.push({
          id: nextId(),
          title: `${d.name} ${iface.shortName}: Trunk VLANs ${allow.join(', ')}`,
          points: 5,
          type: 'port-trunk',
          deviceName: d.name,
          port: iface.shortName,
          vlans: allow,
        });
      }
      if (iface.ip && iface.prefixLen) {
        list.push({
          id: nextId(),
          title: `${d.name} ${iface.shortName}: IP ${iface.ip}/${iface.prefixLen}`,
          points: 10,
          type: 'interface-ip',
          deviceName: d.name,
          port: iface.shortName,
          ip: iface.ip,
          prefixLen: iface.prefixLen,
        });
      }
    }

    // Vlanifs
    for (const vf of Object.values(d.vlanifs || {})) {
      list.push({
        id: nextId(),
        title: `${d.name} Vlanif${vf.vlanId}: IP ${vf.ip}/${vf.prefixLen}`,
        points: 10,
        type: 'interface-ip',
        deviceName: d.name,
        port: `Vlanif${vf.vlanId}`,
        ip: vf.ip,
        prefixLen: vf.prefixLen,
      });
    }

    // Eth-Trunk
    if (Object.values(d.ethTrunks || {}).some((t) => t.mode === 'lacp-static' && t.members.length >= 2)) {
      list.push({
        id: nextId(),
        title: `${d.name}: Eth-Trunk (LACP) UP`,
        points: 10,
        type: 'eth-trunk',
        deviceName: d.name,
      });
    }

    // DHCP
    if (d.dhcpEnabled) {
      list.push({
        id: nextId(),
        title: `${d.name}: DHCP Server Active`,
        points: 10,
        type: 'dhcp-server',
        deviceName: d.name,
      });
    }

    // OSPF
    if ((evalRes.ospfNeighborsByDevice[d.id] || []).length > 0) {
      list.push({
        id: nextId(),
        title: `${d.name}: OSPF Adjacency Full`,
        points: 10,
        type: 'ospf-neighbor',
        deviceName: d.name,
      });
    }

    // Static routes
    for (const sr of d.staticRoutes || []) {
      list.push({
        id: nextId(),
        title: `${d.name}: Static route to ${sr.destination}/${sr.prefixLen}`,
        points: 10,
        type: 'static-route',
        deviceName: d.name,
        ip: sr.destination,
      });
    }

    // VRRP
    const vrrpIps = [
      ...Object.values(d.vlanifs || {}).flatMap((v) => Object.values(v.vrrpGroups || {})),
      ...Object.values(d.interfaces || {}).flatMap((i) => Object.values(i.vrrpGroups || {})),
    ];
    for (const vg of vrrpIps) {
      if (vg.virtualIp) {
        list.push({
          id: nextId(),
          title: `${d.name}: VRRP Virtual IP ${vg.virtualIp}`,
          points: 10,
          type: 'vrrp',
          deviceName: d.name,
          ip: vg.virtualIp,
        });
      }
    }

    // ACL
    if (Object.values(d.acls || {}).some((a) => a.rules.length > 0)) {
      list.push({
        id: nextId(),
        title: `${d.name}: ACL Configured & Applied`,
        points: 10,
        type: 'acl',
        deviceName: d.name,
      });
    }
  }

  // Unified MSTP region if >= 2 switches activated same region
  const mstSwitches = devices.filter((d) => isSwitchKind(d.kind) && d.mstp.regionActivated && d.mstp.activeRegionName);
  if (mstSwitches.length >= 2) {
    list.push({
      id: nextId(),
      title: 'All switches: Unified MSTP Region Activated',
      points: 10,
      type: 'mstp-region',
    });
  }

  // Successful PC-to-PC pings in the reference topology
  const pcs = devices.filter((d) => d.kind === 'pc' && d.pcConfig?.ip);
  for (let i = 0; i < pcs.length; i++) {
    for (let j = i + 1; j < pcs.length; j++) {
      const res = simulateSandboxPing(pcs[i].id, pcs[j].pcConfig!.ip, devices, links, evalRes);
      if (res.success) {
        list.push({
          id: nextId(),
          title: `Connectivity: ${pcs[i].name} → ${pcs[j].name} (${pcs[j].pcConfig!.ip})`,
          points: 15,
          type: 'ping-pass',
          deviceName: pcs[i].name,
          ip: pcs[j].pcConfig!.ip,
        });
      }
    }
  }

  // Normalize points nicely to sum to 100 if list is non-empty
  if (list.length > 0) {
    const rawSum = list.reduce((s, c) => s + c.points, 0);
    let assigned = 0;
    list.forEach((c, idx) => {
      if (idx === list.length - 1) {
        c.points = Math.max(1, 100 - assigned);
      } else {
        c.points = Math.max(1, Math.round((c.points / rawSum) * 100));
        assigned += c.points;
      }
    });
  }

  return list;
}

/** Deterministic integrity checksum for student submission verification */
export function computeSubmissionChecksum(
  payload: Omit<ExamSubmissionPackage, 'checksum'>
): string {
  const str = JSON.stringify({
    examId: payload.exam.id,
    studentName: payload.studentName,
    studentGroup: payload.studentGroup,
    submittedAt: payload.submittedAt,
    devices: payload.devices.map((d) => ({
      name: d.name,
      vlans: d.vlans,
      vlanifs: d.vlanifs,
      ethTrunks: d.ethTrunks,
      staticRoutes: d.staticRoutes,
      dhcpEnabled: d.dhcpEnabled,
      dhcpPools: d.dhcpPools,
      ospfProcesses: d.ospfProcesses,
      acls: d.acls,
      pcConfig: d.pcConfig,
    })),
    links: payload.links.length,
    reportedScore: payload.reportedScore,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}-${h2.toString(16).padStart(8, '0')}`.toUpperCase();
}

export function encodeExamToUrlHash(exam: CustomExamPackage): string {
  const json = JSON.stringify(exam);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `#exam=${encodeURIComponent(btoa(bin))}`;
}

export function decodeExamFromUrlHash(hash: string): CustomExamPackage | null {
  try {
    if (!hash.startsWith('#exam=')) return null;
    const b64 = decodeURIComponent(hash.slice('#exam='.length));
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as CustomExamPackage;
    if (parsed?.version === 1 && Array.isArray(parsed.starterDevices) && Array.isArray(parsed.criteria)) {
      return parsed;
    }
  } catch {
    // ignore malformed hash
  }
  return null;
}
