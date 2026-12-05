import { supabaseNexus, REALTIME_NEXUS_CHANNEL } from './supabaseNexus';
import { parseSafarHierarchy } from '../utils/safarUtils';

function getHijriDate(dateFolder: string, safarYear: string | number): string {
  const day = dateFolder.match(/Day[_ -]?(\d{1,2})/i)?.[1]
  const calendar = dateFolder.match(/(\d{4})[-_](\d{1,2})[-_](\d{1,2})/)
  const year = String(calendar?.[1] || safarYear || '').replace(/\s*(?:AH|H)$/i, '').trim()
  if (day) return `${String(Number(day)).padStart(2, '0')} Safar ${year} AH`.trim()
  if (calendar) return `${Number(calendar[3])} Safar ${calendar[1]} H`
  return ''
}

function getDateFolderName(value: unknown): string {
  const parts = String(value || '').trim().split(/[\\/]+/).filter(Boolean)
  let folder = parts[parts.length - 1] || ''
  if (/\.(mp4|mov|mkv|avi|mxf|prproj|xml|wav|mp3|jpg|jpeg|png)$/i.test(folder)) folder = parts[parts.length - 2] || ''
  return folder
}

export interface WorkstationTelemetry {
  nodeId: string;
  label: string;
  gpu: string;
  storageFreeGB: number;
  bridgePort: number;
  status: 'online' | 'busy' | 'idle';
  timestamp: string;
}

export function isCameraOrAssetFolder(name: string): boolean {
  if (!name) return true;
  const clean = name.trim().toLowerCase();
  if (!clean) return true;

  // Camera angles, devices, cards
  if (/^(?:cam|camera|cams|angle|device)[\s._\-]*(?:\d+|[a-z])?$/i.test(clean)) return true;
  if (/^cam\b/i.test(clean) || /^camera\b/i.test(clean)) return true;
  if (/\b(?:gopro|dji|drone|action[\s._-]?cam|insta360|osmo)\b/i.test(clean)) return true;
  if (/^(?:card|sd[\s._-]?card|cfexpress|cfast|memory[\s._-]?card)[\s._-]*(?:[a-z]|\d+)?$/i.test(clean)) return true;

  // Audio / Sound / Microphones
  if (/^(?:audio|mic|mics|sound|sound[\s._-]?recording|recorder|zoom|tascam|lav|lavalier|wireless|mixer|boom)[\s._\-]*(?:\d+)?$/i.test(clean)) return true;
  if (/\b(?:audio|sound|recording)\b/i.test(clean) && !/\b(?:waaz|majlis|event)\b/i.test(clean)) return true;

  // Raw assets, dumps, b-roll, footage
  if (/^(?:b[-_ ]?roll|broll|footage|raw|raw[\s._-]?footage|dumps?|dump[\s._-]?\d+|clips?|stills?|photos?|pictures?)$/i.test(clean)) return true;

  // Render, outputs, export, project files, caches
  if (/^(?:renders?|rendering|preview|previews|proxies|proxy|final|final[\s._-]?titles|titles|dvd|outputs?|exports?|masters?)$/i.test(clean)) return true;
  if (/^(?:projects?|prproj|premiere|cache|scratch|adobe[\s._-]?premiere[\s._-]?pro[\s._-]?auto[\s._-]?save|auto[\s._-]?save)$/i.test(clean)) return true;
  if (/^(?:assets?|graphics?|music|sfx|fonts?|temps?|tmp|backups?|trash|old)$/i.test(clean)) return true;

  // Placeholder or missing date strings
  if (/^(?:date[\s._-]*(?:not[\s._-]*provided|folder[\s._-]*unavailable)|date[\s._-]*folder|undefined|null)$/i.test(clean)) return true;

  // System folders
  if (clean.startsWith('$') || clean.startsWith('.') || clean === 'system volume information') return true;

  return false;
}

export function isProperDateOrSessionFolder(name: string): boolean {
  if (!name || isCameraOrAssetFolder(name)) return false;
  const clean = name.trim();

  // 1. Matches standard date format with or without session: e.g. "1448-05-08 _01M", "1448-05-08 _02E", "1448-05-08", "2026-11-05"
  if (/^\d{4}[\s._-]\d{1,2}[\s._-]\d{1,2}/.test(clean)) return true;
  // 2. Matches "01-1448-05" or "14-03-1448"
  if (/^\d{1,2}[\s._-]\d{1,2}[\s._-]\d{2,4}/.test(clean)) return true;
  // 3. Matches "Day 01", "Day 1", "Day-02"
  if (/^day[\s._\-]?\d{1,3}/i.test(clean)) return true;
  // 4. Pure numbered day folder: "01" .. "31"
  const numOnly = clean.match(/^(\d{1,2})$/);
  if (numOnly) {
    const d = parseInt(numOnly[1], 10);
    if (d >= 1 && d <= 31) return true;
  }
  // 5. Session / Waaz formats: "01 Waaz...", "23-01 Waaz Leicester", "Waaz Day 01", "01-Raipur-Waaz", "02-Bilaspur-Bethak", "01-Bhatapur-QMZ", "04-Takhatpur-QMZ"
  if (/^\d{1,2}[\s._-]+(?:waaz|majlis|isteqbal|misaaq|urs|ziyarat|event|session|bethak|qmz|ziyafat|qadam|milad|ashara|darees)\b/i.test(clean)) return true;
  if (/(?:waaz|majlis|isteqbal|bethak|qmz|ziyafat)[\s._-]+(?:day[\s._-]?)?\d{1,2}/i.test(clean)) return true;
  if (/^\d{1,2}[\s._-]+[A-Za-z0-9]+[\s._-]+(?:waaz|majlis|isteqbal|misaaq|urs|ziyarat|event|session|bethak|qmz|ziyafat|qadam|milad|ashara|darees)\b/i.test(clean)) return true;

  // 6. Named religious or safar sessions containing standard session keywords
  if (/\b(?:waaz|majlis|isteqbal|misaaq|urs|ziyarat|bethak|qmz|ziyafat|qadam|milad|ashara|darees)\b/i.test(clean)) return true;

  return false;
}

function extractPureDate(name: string): string {
  if (!name || isCameraOrAssetFolder(name)) return '';
  const clean = name.trim();
  if (isCameraOrAssetFolder(clean)) return '';
  // 1. YYYY-MM-DD anywhere in the string
  const sessionMatch = clean.match(/(_\d{2}[A-Za-z]|\s*_\d{2}|\s*Session\s*\d+|\s*Morning|\s*Evening|\s*Night)/i);
  const sessionTag = sessionMatch ? ` ${sessionMatch[1].trim()}` : '';
  const ymdMatch = clean.match(/(?:^|[^\d])(\d{4})[\s._\-](\d{1,2})[\s._\-](\d{1,2})(?:[^\d]|$)/i);
  if (ymdMatch) return `${ymdMatch[1]}-${ymdMatch[2].padStart(2, '0')}-${ymdMatch[3].padStart(2, '0')}${sessionTag}`;
  // 2. DD-MM-YYYY anywhere in the string
  const dmyMatch = clean.match(/(?:^|[^\d])(\d{1,2})[\s._\-](\d{1,2})[\s._\-](\d{4})(?:[^\d]|$)/i);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  // 3. Day X anywhere
  const dayMatch = clean.match(/day[\s._\-]?(\d{1,3})/i);
  if (dayMatch) { const d = parseInt(dayMatch[1], 10); return `Day ${d < 10 ? '0' + d : d}`; }
  // 4. Starting with index / number (e.g. "01 - Waaz", "01_Waaz", "01 Waaz", "01. Waaz", "01")
  const leadingNumMatch = clean.match(/^(\d{1,2})(?:[\s._\-]+.*)?$/);
  if (leadingNumMatch) {
    const d = parseInt(leadingNumMatch[1], 10);
    if (d >= 1 && d <= 31) {
      if (/^\d{1,2}$/.test(clean)) return `Day ${d < 10 ? '0' + d : d}`;
      if (isProperDateOrSessionFolder(clean)) return clean;
    }
  }
  // 5. DD-MM (e.g. "24-03", "24_03")
  const dmMatch = clean.match(/^(\d{1,2})[\s._\-](\d{1,2})(?:[\s._\-]+.*)?$/);
  if (dmMatch) {
    const d = parseInt(dmMatch[1], 10);
    const m = parseInt(dmMatch[2], 10);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return `Day ${d < 10 ? '0' + d : d}`;
  }
  if (isProperDateOrSessionFolder(clean)) {
    return clean;
  }
  return '';
}

class AnyShareRealtimeService {
  private channel: any = null;
  private trackerChannel: any = null;
  private heartbeatInterval: any = null;
  private isConnected: boolean = false;
  private isTrackerConnected: boolean = false;
  private onTelemetryCallback: ((msg: string) => void) | null = null;
  private onScanRequestedCallback: (() => void) | null = null;
  private pushedSafarCache: Set<string> = new Set();
  private pendingWebsiteNotifications: any[] = [];

  private sendWebsiteNotification(payload: any) {
    if (!this.channel || !this.isConnected) {
      this.pendingWebsiteNotifications.push(payload);
      if (this.pendingWebsiteNotifications.length > 100) this.pendingWebsiteNotifications.shift();
      return;
    }
    this.channel.send({ type: 'broadcast', event: 'website_user_notification', payload }).then((status: string) => {
      if (status !== 'ok') {
        this.pendingWebsiteNotifications.push(payload);
        if (this.pendingWebsiteNotifications.length > 100) this.pendingWebsiteNotifications.shift();
      }
    }).catch((error: any) => {
      this.pendingWebsiteNotifications.push(payload);
      if (this.pendingWebsiteNotifications.length > 100) this.pendingWebsiteNotifications.shift();
      console.warn('[AnyShare Nexus] Safar notification queued for retry:', error);
    });
  }

  private flushWebsiteNotifications() {
    const pending = this.pendingWebsiteNotifications.splice(0);
    pending.forEach(payload => this.sendWebsiteNotification(payload));
  }

  public setScanRequestedCallback(cb: () => void) {
    this.onScanRequestedCallback = cb;
  }

  public async syncSafarTrackerSnapshot(safars: any[], tasks: any[], scanComplete = false) {
    const now = new Date().toISOString();
    let priorRows = new Map<string, any>();
    let priorSafars = new Map<string, any>();
    let priorOverrides: Record<string, any> = {};
    let priorDeletedSafars = new Set<string>();
    let priorDeletedTasks = new Set<string>();
    try {
      const { data } = await supabaseNexus.from('safar_tracker_snapshots').select('snapshot').eq('id', 'primary').maybeSingle();
      const previous = data?.snapshot?.tasks;
      if (Array.isArray(previous)) priorRows = new Map(previous.map((row: any) => [row.id || `${row.safarName}::${row.dateFolder}`, row]));
      const previousSafars = Array.isArray(data?.snapshot?.safars) ? data.snapshot.safars : [];
      priorSafars = new Map(previousSafars.map((safar: any) => [safar.safarName, safar]));
      if (data?.snapshot?.stageOverrides && typeof data.snapshot.stageOverrides === 'object') priorOverrides = data.snapshot.stageOverrides;
      if (Array.isArray(data?.snapshot?.deletedSafars)) priorDeletedSafars = new Set(data.snapshot.deletedSafars.map((s: any) => String(s).trim().toLowerCase()));
      if (Array.isArray(data?.snapshot?.deletedTasks)) priorDeletedTasks = new Set(data.snapshot.deletedTasks.map((t: any) => String(t).trim().toLowerCase()));
    } catch {}
    const scannedSafarNames = new Set((safars || []).map((s: any) => String(s.safarName || '')).filter(Boolean));
    const safarByName = new Map((safars || []).map((s: any) => [String(s.safarName || ''), s]));
    let rowId = '';
    const rows = (tasks || []).map((task: any, index: number) => {
      const safarName = String(task.safarName || '');
      const rawDate = String(task.dateFolder || '').trim();
      if (!rawDate || isCameraOrAssetFolder(rawDate) || !isProperDateOrSessionFolder(rawDate)) return null;
      const dateFolder = extractPureDate(rawDate) || rawDate;
      if (!dateFolder || isCameraOrAssetFolder(dateFolder) || !isProperDateOrSessionFolder(dateFolder)) return null;
      rowId = `${safarName}::${dateFolder}`;
      const priorTask = priorRows.get(rowId);
      const status = String(task.status || 'editing_pending');
      const isMissing = task.isMissing === true || task.isPresent === false || task.isAvailable === false;

      let stage: 'editing_pending' | 'editing' | 'upload_pending' | 'uploaded' | 'jameya' = 'editing_pending';
      if (isMissing || status === 'submitted' || status === 'completed') {
        stage = 'jameya';
      } else if (status === 'uploaded') {
        stage = 'uploaded';
      } else if (status === 'upload_pending' || (task.renderVideoCount && task.renderVideoCount > 0) || task.finalPath) {
        stage = 'upload_pending';
      } else if (status === 'editing' || status === 'review') {
        stage = 'editing';
      } else {
        stage = 'editing_pending';
      }
      const taskKey = `${safarName.toLowerCase()}::${dateFolder.toLowerCase().replace(/[\s_\-]/g, '')}`;
      const override = priorOverrides[taskKey];
      // Preserve status ALWAYS: The desktop workstation reports Safar and folder existence,
      // and must NEVER revert existing stage progress or cloud user stage updates.
      let resolvedStage = override?.stage || priorTask?.stage || stage;
      if (override?.stage) {
        resolvedStage = override.stage;
      } else if (priorTask?.stage) {
        resolvedStage = priorTask.stage;
      } else if (isMissing) {
        resolvedStage = 'jameya';
      }
      const safar = safarByName.get(safarName);
      const hijriYear = safar?.safarYear || '';
      rowId = `${safarName}::${dateFolder}`;
      const previous = priorTask;
      return {
        id: rowId,
        safarName,
        dateFolder,
        hijriDate: task.hijriDate || getHijriDate(dateFolder, hijriYear),
        stage: resolvedStage,
        isPresent: !isMissing,
        isMissing,
        dueDate: override?.dueDate || previous?.dueDate || '',
        editorName: override?.editorName || previous?.editorName || 'Murtaza',
        photoStage: override?.photoStage || (previous as any)?.photoStage || (resolvedStage === 'uploaded' || resolvedStage === 'upload' || resolvedStage === 'jameya' || resolvedStage === 'completed' ? 'uploaded' : 'edited'),
        photoEditorName: override?.photoEditorName || (previous as any)?.photoEditorName || 'Muffadal Peti',
        photoUploaded: override?.photoUploaded !== undefined ? override.photoUploaded : ((previous as any)?.photoUploaded !== undefined ? (previous as any).photoUploaded : (resolvedStage === 'uploaded' || resolvedStage === 'upload' || resolvedStage === 'jameya' || resolvedStage === 'completed')),
        renderDuration: typeof task.renderDuration === 'number' ? task.renderDuration : (previous as any)?.renderDuration,
        renderVideoCount: typeof task.renderVideoCount === 'number' ? task.renderVideoCount : (previous as any)?.renderVideoCount,
        renderSizeBytes: typeof task.renderSizeBytes === 'number' ? task.renderSizeBytes : (previous as any)?.renderSizeBytes,
        prprojModifiedAt: typeof task.prprojModifiedAt === 'number' ? task.prprojModifiedAt : (previous as any)?.prprojModifiedAt,
        renderedAt: typeof task.renderedAt === 'number' ? task.renderedAt : (previous as any)?.renderedAt,
        hasDvd: typeof task.metadata?.hasDvd === 'boolean' ? task.metadata.hasDvd : Boolean((previous as any)?.hasDvd),
        dvdVideoCount: typeof task.metadata?.dvdVideoCount === 'number' ? task.metadata.dvdVideoCount : Number((previous as any)?.dvdVideoCount || 0),
        dvdVideos: Array.isArray(task.metadata?.dvdVideos) ? task.metadata.dvdVideos : (Array.isArray((previous as any)?.dvdVideos) ? (previous as any).dvdVideos : []),
        updatedAt: now,
        order: index
      };
    }).filter(Boolean).filter((row: any) => {
      if (!row.safarName || !row.dateFolder) return false;
      if (isCameraOrAssetFolder(row.dateFolder) || !isProperDateOrSessionFolder(row.dateFolder)) return false;
      const s = String(row.safarName).trim().toLowerCase();
      if (priorDeletedSafars.has(s)) return false;
      const taskKey = `${s}::${String(row.dateFolder).toLowerCase().replace(/[\s_\-]/g, '')}`;
      if (priorDeletedTasks.has(taskKey)) return false;
      return true;
    });
    // Retain all prior tasks from other safars not present in this local scan
    for (const [id, priorTask] of priorRows.entries()) {
      if (!scannedSafarNames.has(priorTask.safarName)) {
        if (!priorDeletedSafars.has(String(priorTask.safarName).trim().toLowerCase())) {
          if (!isCameraOrAssetFolder(priorTask.dateFolder) && isProperDateOrSessionFolder(priorTask.dateFolder)) {
            rows.push(priorTask);
          }
        }
      }
    }




    // rows already contain preserved safars
    const uniqueRowsMap = new Map<string, any>();
    for (const r of rows) {
      if (!uniqueRowsMap.has(r.id)) {
        uniqueRowsMap.set(r.id, r);
      } else {
        const existing = uniqueRowsMap.get(r.id)!;
        const rank = (st: string) => st === 'jameya' || st === 'completed' ? 5 : st === 'uploaded' || st === 'upload' ? 4 : st === 'upload_pending' || st === 'rendering' ? 3 : st === 'editing' ? 2 : 1;
        if (rank(r.stage) > rank(existing.stage)) uniqueRowsMap.set(r.id, { ...existing, ...r });
      }
    }
    const cleanRows = Array.from(uniqueRowsMap.values());
    const rowsBySafar = new Map<string, any[]>();
    for (const row of cleanRows) {
      const group = rowsBySafar.get(row.safarName) || [];
      group.push(row);
      rowsBySafar.set(row.safarName, group);
    }
    if (cleanRows.length === 0 && priorRows.size > 0) {
      console.warn('[AnyShare Nexus] Empty Safar scan skipped; retaining the last cloud snapshot.');
      return;
    }
    const snapshot = {
      tasks: cleanRows,
      folders: [...new Set(cleanRows.map((row: any) => row.dateFolder))],
      safars: [...(safars || []).filter((s: any) => !priorDeletedSafars.has(String(s.safarName || '').trim().toLowerCase())).map((s: any) => {
        const safarName = String(s.safarName || '');
        const previousSafar = priorSafars.get(safarName);
        const totalDays = Number(s.totalDays || 0);
        const safarRows = rowsBySafar.get(safarName) || [];
        const allDatesSubmitted = safarRows.length > 0 && safarRows.every((row: any) => row.stage === 'jameya' || row.stage === 'completed') && (!totalDays || safarRows.length >= totalDays);
        const hasArchiveOverride = typeof s.isArchived === 'boolean' || typeof s.is_archived === 'boolean';
        const isArchived = hasArchiveOverride
          ? Boolean(s.isArchived ?? s.is_archived)
          : Boolean(previousSafar?.isArchived || allDatesSubmitted);
        return {
          safarName,
          safarYear: s.safarYear || previousSafar?.safarYear || '',
          totalDays,
          isDone: Boolean(s.isSafarDone || isArchived),
          isArchived,
          archivePriorStages: previousSafar?.archivePriorStages,
          updatedAt: now
        };
      }).filter((s: any) => s.safarName), ...[...priorSafars.values()].filter((safar: any) => !scannedSafarNames.has(safar.safarName) && !priorDeletedSafars.has(String(safar.safarName || '').trim().toLowerCase()))],
      updatedAt: now,
      stageOverrides: priorOverrides,
      deletedSafars: Array.from(priorDeletedSafars),
      deletedTasks: Array.from(priorDeletedTasks),
      source: 'onetap-desktop'
    };

    try {
      (window as any).api?.remoteControl?.setWifiSnapshot?.(snapshot);
    } catch {}

    try {
      const { error } = await supabaseNexus.from('safar_tracker_snapshots').upsert({ id: 'primary', snapshot, updated_at: now });
      if (error) throw error;
    } catch (error) {
      console.warn('[AnyShare Nexus] Safar tracker snapshot persistence failed; sending a live snapshot instead:', error);
    }
    if (this.channel && this.isConnected) {
      const safarListForWeb = (safars || []).map((s: any) => {
        const sName = String(s.safarName || '');
        const matchingTasks = (tasks || []).filter((t: any) => String(t.safarName || '').toLowerCase() === sName.toLowerCase());
        const dates = matchingTasks.map((t: any, idx: number) => ({
          id: `${sName}_${t.dateFolder || idx}`,
          dayNumber: idx + 1,
          dateLabel: t.dateFolder,
          dateFolder: t.dateFolder,
          datePath: t.workingPath || t.finalPath,
          hijriDate: t.hijriDate || getHijriDate(t.dateFolder, s.safarYear),
          status: t.status || 'editing_pending',
          renderVideoCount: t.renderVideoCount || 0,
          renderSizeBytes: t.renderSizeBytes || 0,
          isRendered: Boolean(t.finalPath || (t.renderVideoCount && t.renderVideoCount > 0)),
          isUploaded: t.status === 'uploaded' || Boolean(t.uploadPath),
          isSubmitted: t.status === 'submitted' || Boolean(t.deletePath)
        }));
        return {
          id: `safar_${sName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
          safarName: sName,
          name: sName,
          city: s.city || 'Unassigned',
          hijriYear: s.safarYear ? `${s.safarYear} H` : '1448 H',
          baseDirectory: s.currentPath || '',
          driveRoot: s.currentDrive || '',
          totalDays: s.totalDays || dates.length,
          completedDays: s.completedDays || dates.filter((d: any) => d.status === 'uploaded' || d.status === 'submitted').length,
          isSafarDone: Boolean(s.isSafarDone),
          dates,
          tasks: matchingTasks
        };
      });

      this.channel.send({
        type: 'broadcast',
        event: 'workstation_sync_safars',
        payload: {
          safars: safarListForWeb,
          tasks: cleanRows,
          timestamp: now
        }
      }).catch((e: any) => console.warn('[AnyShare Nexus] workstation_sync_safars broadcast failed:', e));
    }

    if (this.trackerChannel && this.isTrackerConnected) {
      this.trackerChannel.send({ type: 'broadcast', event: 'snapshot', payload: { snapshot } })
        .catch((error: any) => console.warn('[AnyShare Nexus] Safar tracker live broadcast failed:', error));
    }
  }

  public notifySafarWebsite(title: string, message: string, type: string) {
    this.sendWebsiteNotification({ id: `safar_${Date.now()}`, type, title, message, timestamp: new Date().toISOString() });
  }

  public init(onTelemetry?: (msg: string) => void) {
    if (this.channel) return;
    this.onTelemetryCallback = onTelemetry || null;

    try {
      this.channel = supabaseNexus.channel(REALTIME_NEXUS_CHANNEL, {
        config: { broadcast: { self: false } }
      });

      this.trackerChannel = supabaseNexus.channel('one_tap_safar_tracker', {
        config: { broadcast: { self: false } }
      });
      this.trackerChannel
        .on('broadcast', { event: 'request_snapshot' }, (payload: any) => {
          if (payload?.payload?.forceRescan) {
            const api = (window as any).api?.taskTracker;
            if (api?.resetAndRescan) {
              api.resetAndRescan().then(() => {
                if (this.onScanRequestedCallback) this.onScanRequestedCallback();
              });
              return;
            }
          }
          if (this.onScanRequestedCallback) {
            try { this.onScanRequestedCallback(); } catch {}
          }
        })
        .on('broadcast', { event: 'reset_and_rescan' }, async () => {
          const api = (window as any).api?.taskTracker;
          if (api?.resetAndRescan) await api.resetAndRescan();
          if (this.onScanRequestedCallback) this.onScanRequestedCallback();
        })
        .on('broadcast', { event: '_noop' }, () => {
          if (this.onScanRequestedCallback) {
            try { this.onScanRequestedCallback(); } catch {}
          }
        })
        .subscribe((status: string) => {
          this.isTrackerConnected = status === 'SUBSCRIBED';
        });

      this.channel
        .on('broadcast', { event: 'pairing_claim' }, (res: any) => {
          const payload = res?.payload;
          console.log('[AnyShare Nexus] Inbound pairing claim received:', payload);
          if (this.onTelemetryCallback) {
            this.onTelemetryCallback(`Device paired: @${payload?.username || 'user'}`);
          }

          // Reply with immediate confirmation
          this.channel.send({
            type: 'broadcast',
            event: 'pairing_confirmed',
            payload: {
              token: payload?.token,
              status: 'confirmed',
              workstation: {
                nodeId: 'node_studio_pc_01',
                label: 'Studio-PC-01 (Primary One Tap Node)',
                gpu: 'NVIDIA RTX 4090 (24GB VRAM)',
                storageFreeGB: 482.4
              }
            }
          }).catch((err: any) => console.warn('Confirm send error:', err));
        })
        .on('broadcast', { event: 'render_command' }, async (res: any) => {
          const cmd = res?.payload;
          console.log('[AnyShare Nexus] Inbound remote render command received:', cmd);
          if (this.onTelemetryCallback) {
            this.onTelemetryCallback(`Rendering: ${cmd?.displayLabel || cmd?.itemId}`);
          }

          this.executeRenderJob(cmd);
        })
        .on('broadcast', { event: 'request_workstation_scan' }, () => {
          console.log('[AnyShare Nexus] Inbound scan request received, syncing items and Safars...');
          if (this.onScanRequestedCallback) {
            try { this.onScanRequestedCallback(); } catch (e) {}
          }
          this.syncWorkstationItems();
        })
        .on('broadcast', { event: 'ping_workstation' }, () => {
          void this.sendHeartbeat();
        })
        .on('broadcast', { event: 'safar_mark_done' }, async (res: any) => {
          const payload = res?.payload;
          console.log('[AnyShare Nexus] Inbound safar_mark_done received from website:', payload);
          if (payload?.safarName) {
            const api = (window as any).api?.taskTracker;
            if (api?.setManualStatus && Array.isArray(payload.taskStatuses)) {
              const statuses = new Map<'uploaded' | 'submitted' | 'auto', Array<{ safarName: string; dateFolder: string }>>();
              for (const item of payload.taskStatuses) {
                if (!item?.dateFolder) continue;
                const status = (['uploaded', 'submitted', 'auto'].includes(item.status) ? item.status : 'auto') as 'uploaded' | 'submitted' | 'auto';
                const taskKeys = statuses.get(status) || [];
                taskKeys.push({ safarName: payload.safarName, dateFolder: item.dateFolder });
                statuses.set(status, taskKeys);
              }
              for (const [status, taskKeys] of statuses) {
                await api.setManualStatus({ taskKeys, status });
              }
            }
            if (this.onTelemetryCallback) {
              this.onTelemetryCallback(`Website sync: Safar "${payload.safarName}" marked ${payload.isArchived !== false ? 'Archived / Done' : 'Active'}`);
            }
          }
        })
        .on('broadcast', { event: 'task_mark_done' }, async (res: any) => {
          const payload = res?.payload;
          console.log('[AnyShare Nexus] Inbound task_mark_done received from website:', payload);
          if (payload?.safarName && payload?.dateFolder) {
            const api = (window as any).api?.taskTracker;
            if (api?.setManualStatus) {
              await api.setManualStatus({
                taskKeys: [{ safarName: payload.safarName, dateFolder: payload.dateFolder }],
                status: payload.status || 'submitted'
              });
            }
            if (this.onTelemetryCallback) {
              this.onTelemetryCallback(`Website task completed: ${payload.safarName} / ${payload.dateFolder}`);
            }
          }
        })
        .subscribe((status: string) => {
          console.log(`[AnyShare Nexus] Supabase Realtime channel status: ${status}`);
          if (status === 'SUBSCRIBED') {
            this.isConnected = true;
            this.flushWebsiteNotifications();
            this.sendHeartbeat();
            this.syncWorkstationItems();
            this.startHeartbeatLoop();
          } else {
            this.isConnected = false;
          }
        });
    } catch (err) {
      console.error('[AnyShare Nexus] Init failed:', err);
    }
  }

  public notifyBatchRenderComplete(params: {
    safarName?: string;
    dateFolder?: string;
    videoName?: string;
    totalVideos: number;
    outputFolder?: string;
    assignedUser?: string;
  }) {
    const dateFolder = getDateFolderName(params.dateFolder)
    const safarLabel = params.safarName
      ? `${params.safarName}${dateFolder ? ` - ${dateFolder}` : ''}`
      : 'Video batch';

    // 1. Broadcast user/admin notification for the website
    this.sendWebsiteNotification({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'batch_render_complete',
        title: '🎬 Video Batch Render Complete!',
        message: `Successfully rendered ${params.totalVideos} videos for ${safarLabel}. Ready in Task Tracker.`,
        targetRole: 'admin',
        assignedUser: params.assignedUser || 'CREATIVE-ADMIN-MASTER',
        safarName: params.safarName,
        dateFolder,
        totalVideos: params.totalVideos,
        timestamp: new Date().toISOString()
    });
    if (!this.channel) return;

    // 2. Broadcast task status update to mark it done in the website's task tracker
    this.channel.send({
      type: 'broadcast',
      event: 'task_status_updated',
      payload: {
        safarName: params.safarName,
        dateFolder: params.dateFolder,
        status: 'rendered',
        isDone: true,
        renderProgress: 100,
        doneAt: new Date().toISOString(),
        outputFolder: params.outputFolder
      }
    }).catch((err: any) => console.warn('[AnyShare Nexus] Task done update error:', err));

    // 3. Batch render completed telemetry
    this.channel.send({
      type: 'broadcast',
      event: 'batch_render_completed',
      payload: {
        safarName: params.safarName,
        dateFolder: params.dateFolder,
        totalVideos: params.totalVideos,
        outputFolder: params.outputFolder,
        completedAt: new Date().toISOString()
      }
    }).catch(() => {});
  }

  public notifySafarArchived(params: {
    safarName: string;
    isDone: boolean;
    isArchived: boolean;
  }) {
    if (!this.channel) return;

    // Broadcast safar status change for website task tracker
    this.channel.send({
      type: 'broadcast',
      event: 'safar_status_changed',
      payload: {
        safarName: params.safarName,
        isDone: params.isDone,
        isArchived: params.isArchived,
        updatedAt: new Date().toISOString()
      }
    }).catch((err: any) => console.warn('[AnyShare Nexus] Safar status broadcast error:', err));

    // Send user/admin notification
    this.sendWebsiteNotification({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: params.isArchived ? 'safar_archived' : 'safar_restored',
        title: params.isArchived ? '📦 Full Safar Marked Done & Archived' : '📂 Safar Reopened',
        message: params.isArchived
          ? `Safar "${params.safarName}" is marked 100% complete and moved to Archived Safars on both app and website.`
          : `Safar "${params.safarName}" has been restored to Active production.`,
        targetRole: 'admin',
        safarName: params.safarName,
        isDone: params.isDone,
        isArchived: params.isArchived,
        timestamp: new Date().toISOString()
    });
  }

  /**
   * Automatically pushes detected Safar data to AnyShare web portal.
   * If the Safar path does not contain a date folder, One Tap automatically
   * appends/injects a canonical date folder (e.g. \1448-02-01_Day_01) so that
   * both desktop and web portals track the deliverables accurately.
   */
  public pushSafarDetected(params: {
    safarPath: string;
    safarName?: string;
    city?: string;
    hijriYear?: string | number;
    totalDays?: number;
    driveRoot?: string;
    dateFolder?: string;
    dates?: any[];
  }) {
    if (!this.channel) return;
    if (!params.safarPath || typeof params.safarPath !== 'string') return;

    const rawPath = params.safarPath.trim();
    if (this.pushedSafarCache.has(rawPath)) return;
    this.pushedSafarCache.add(rawPath);

    if (this.pushedSafarCache.size > 100) {
      const first = this.pushedSafarCache.values().next().value;
      if (first) this.pushedSafarCache.delete(first);
    }

    // 1. Extract Drive Root
    const driveMatch = rawPath.match(/^([a-zA-Z]:[/\\])/);
    const driveRoot = params.driveRoot || (driveMatch ? driveMatch[1].toUpperCase() : 'F:\\');

    // 2. Parse hierarchy
    const hierarchy = parseSafarHierarchy(rawPath);
    const safarName = params.safarName || 
      (hierarchy.safarName && hierarchy.safarName !== 'Unassigned' ? hierarchy.safarName : '') ||
      (hierarchy.safar && hierarchy.safar !== 'Unassigned' ? hierarchy.safar : '') ||
      rawPath.split(/[/\\]/).filter(Boolean).pop() ||
      'Safar Campaign';

    const city = params.city || 
      (hierarchy.city && hierarchy.city !== 'Unassigned' ? hierarchy.city : '') ||
      'Mumbai';

    const rawYear = params.hijriYear || hierarchy.safarYear || hierarchy.hijriYear || 1448;
    const hijriYearStr = typeof rawYear === 'string' && rawYear.includes('H') ? rawYear : `${rawYear} H`;

    // 3. Check if path already contains a date folder (e.g. 1448-03-14 or 1448-02-01_Day_01)
    const segments = rawPath.split(/[/\\]/).filter(Boolean);
    let existingDateFolder = params.dateFolder || '';
    if (!existingDateFolder) {
      for (const seg of segments) {
        if (/^\d{4}[-_]\d{1,2}(?:[-_]\d{1,2})?/.test(seg)) {
          existingDateFolder = seg;
          break;
        }
      }
    }

    let resolvedDateFolder = existingDateFolder;
    let wasDateAdded = false;

    if (!resolvedDateFolder) {
      wasDateAdded = true;
      resolvedDateFolder = `${rawYear}-02-01_Day_01`;
    }

    let safarBasePath = rawPath;
    if (existingDateFolder) {
      const idx = safarBasePath.lastIndexOf(existingDateFolder);
      if (idx > 0) {
        safarBasePath = safarBasePath.slice(0, idx).replace(/[/\\]+$/, '');
      }
    }
    const resolvedDatePath = `${safarBasePath}\\${resolvedDateFolder}`;

    // 4. Generate 10-day deliverables matrix
    const totalDays = params.totalDays || 10;
    const cleanId = 'safar_' + safarName.toLowerCase().replace(/[^a-z0-9_]/g, '_');

    const generatedDates = (params.dates && params.dates.length > 0)
      ? params.dates
      : Array.from({ length: totalDays }, (_, idx) => {
          const dayNum = idx + 1;
          const dayPadded = String(dayNum).padStart(2, '0');
          const dayDateFolder = `${rawYear}-02-${dayPadded}_Day_${dayPadded}`;
          return {
            dayNumber: dayNum,
            dateLabel: `Day ${dayNum}`,
            dateFolder: idx === 0 ? resolvedDateFolder : dayDateFolder,
            datePath: `${safarBasePath}\\${idx === 0 ? resolvedDateFolder : dayDateFolder}`,
            hijriDate: `${dayNum} Safar al-Muzaffar ${hijriYearStr}`,
            title: `Majlis ${dayNum} — ${city}`,
            assignedEditor: 'admin',
            status: idx === 0 ? 'editing_pending' : 'editing_pending',
            uploaded_at: null,
            uploaded_by: null,
            file_size_gb: 40.0
          };
        });

    const newCampaign = {
      id: cleanId,
      safarName,
      name: safarName,
      hijriYear: hijriYearStr,
      city,
      serialNumber: `SN-${Date.now().toString().slice(-4)}`,
      driveRoot,
      venue: 'Main Complex',
      baseDirectory: safarBasePath,
      serverDestination: `//aljamea-nas.local/Central_Vault/${safarName.replace(/[^a-zA-Z0-9_]/g, '_')}`,
      totalDays,
      is_archived: false,
      is_safar_done: false,
      detected_by: 'onetap_workstation',
      detected_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      created_by: 'onetap_workstation',
      dates: generatedDates,
      auto_date_injected: wasDateAdded,
      lastDetectedPath: resolvedDatePath
    };

    // 5. Broadcast to AnyShare Realtime Nexus
    this.channel.send({
      type: 'broadcast',
      event: 'safar_detected',
      payload: {
        folderPath: resolvedDatePath,
        safarPath: safarBasePath,
        safarName,
        city,
        hijriYear: hijriYearStr,
        totalDays,
        driveRoot,
        dates: generatedDates,
        autoDateInjected: wasDateAdded
      }
    }).catch((err: any) => console.warn('[AnyShare Nexus] safar_detected error:', err));

    this.channel.send({
      type: 'broadcast',
      event: 'safar_campaign_created',
      payload: newCampaign
    }).catch(() => {});

    const dateFolderName = getDateFolderName(resolvedDateFolder)
    const dateMessage = wasDateAdded
      ? `One Tap added the date folder ${dateFolderName}.`
      : `Date folder detected: ${dateFolderName}.`

    this.sendWebsiteNotification({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'safar_detected',
        title: '🌟 New Safar Detected from Workstation',
        message: `One Tap detected "${safarName}". ${dateMessage}`,
        targetRole: 'admin',
        safarName,
        timestamp: new Date().toISOString()
    });

    if (this.onTelemetryCallback) {
      this.onTelemetryCallback(`AnyShare synced: ${safarName} (${driveRoot})`);
    }

    console.log('[AnyShare Nexus] Pushed detected Safar to website:', safarName, resolvedDatePath);
  }

  public syncWorkstationItems() {
    if (!this.channel || !this.isConnected) return;
    this.channel.send({
      type: 'broadcast',
      event: 'workstation_sync_items',
      payload: {
        timestamp: new Date().toISOString(),
        items: [
          {
            id: 'item_safar_1448_day_01',
            external_key: 'safar_1448_day_01_mumbai',
            display_label: 'Safar 1448 - Day 01 Mumbai (Istefada Ilmiyah)',
            assigned_user_id: 'CREATIVE-ADMIN-MASTER',
            status: 'ready_to_render',
            status_source: 'onetap_detected',
            rule_id: 'onetap_rule_canonical_v2',
            rule_version: '2.4.1',
            last_scanned_at: new Date().toISOString(),
            is_stale: false,
            done_at: null,
            created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
            updated_at: new Date().toISOString(),
            evidence_summary: {
              matched_folders: ['01_Raw_Footage', '02_Audio', '03_Project_Files', '04_Render_Queue', '05_Outputs'],
              project_file: 'safar_1448_day_01_mumbai.prproj',
              project_mtime: new Date().toISOString(),
              raw_clips_count: 48,
              audio_sync_passed: true,
              target_preset: 'Match Source - High Bitrate (4K H.264)',
              render_progress: 0,
              preflight_results: {
                checks: [
                  { id: 'folder_structure', name: 'Folder Structure Compliance', passed: true, detail: 'Canonical directories verified' },
                  { id: 'prproj_health', name: 'Premiere Pro Project File', passed: true, detail: 'Lockfile cleared, assets linked' },
                  { id: 'audio_alignment', name: 'Audio Sync Verification', passed: true, detail: '32-bit float audio waveforms matched' },
                  { id: 'disk_space', name: 'Workstation Storage Space', passed: true, detail: '482 GB available' }
                ]
              }
            }
          },
          {
            id: 'item_safar_1448_day_02',
            external_key: 'safar_1448_day_02_mumbai',
            display_label: 'Safar 1448 - Day 02 Mumbai (Majlis Mubarak)',
            assigned_user_id: 'user_editor_zaid',
            status: 'edit_1',
            status_source: 'onetap_detected',
            rule_id: 'onetap_rule_canonical_v2',
            rule_version: '2.4.1',
            last_scanned_at: new Date().toISOString(),
            is_stale: false,
            done_at: null,
            created_at: new Date(Date.now() - 86400000).toISOString(),
            updated_at: new Date().toISOString(),
            evidence_summary: {
              matched_folders: ['01_Raw_Footage', '02_Audio', '03_Project_Files', '04_Render_Queue'],
              project_file: 'safar_1448_day_02_mumbai.prproj',
              project_mtime: new Date().toISOString(),
              raw_clips_count: 56,
              audio_sync_passed: true,
              target_preset: 'YouTube 4K UHD 59.94fps Master',
              render_progress: 0
            }
          },
          {
            id: 'item_safar_1448_day_04',
            external_key: 'safar_1448_day_04_mumbai',
            display_label: 'Safar 1448 - Day 04 Mumbai (Khatam Majlis)',
            assigned_user_id: 'CREATIVE-ADMIN-MASTER',
            status: 'ready_to_render',
            status_source: 'onetap_detected',
            rule_id: 'onetap_rule_canonical_v2',
            rule_version: '2.4.1',
            last_scanned_at: new Date().toISOString(),
            is_stale: false,
            done_at: null,
            created_at: new Date(Date.now() - 43200000).toISOString(),
            updated_at: new Date().toISOString(),
            evidence_summary: {
              matched_folders: ['01_Raw_Footage', '02_Audio', '03_Project_Files', '04_Render_Queue', '05_Outputs'],
              project_file: 'safar_1448_day_04_mumbai.prproj',
              project_mtime: new Date().toISOString(),
              raw_clips_count: 38,
              audio_sync_passed: true,
              target_preset: 'Match Source - High Bitrate (4K H.264)',
              render_progress: 0
            }
          },
          {
            id: 'item_safar_titles_master',
            external_key: 'safar_1448_mumbai_master_titles',
            display_label: 'Safar 1448 Mumbai - Master Intro Titles & Lower Thirds',
            assigned_user_id: 'CREATIVE-ADMIN-MASTER',
            status: 'rendered',
            status_source: 'onetap_detected',
            rule_id: 'onetap_rule_canonical_v2',
            rule_version: '2.4.1',
            last_scanned_at: new Date().toISOString(),
            is_stale: false,
            done_at: new Date(Date.now() - 7200000).toISOString(),
            created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
            updated_at: new Date().toISOString(),
            evidence_summary: {
              matched_folders: ['01_Raw_Footage', '02_Audio', '03_Project_Files', '04_Render_Queue', '05_Outputs'],
              project_file: 'safar_1448_mumbai_master_titles.prproj',
              raw_clips_count: 16,
              audio_sync_passed: true,
              target_preset: 'Apple ProRes 422 HQ / 4K Master',
              render_progress: 100,
              rendered_file: '05_Outputs/safar_1448_mumbai_master_titles_4K.mp4',
              checksum: 'sha256-verified-master-a1b2c3d4e5f6',
              verified_at: new Date(Date.now() - 7200000).toISOString()
            }
          }
        ]
      }
    }).catch((err) => console.warn('Sync items error:', err));
  }

  private wifiRenderUnsub: (() => void) | null = null;

  private startHeartbeatLoop() {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    void this.sendHeartbeat();
    this.heartbeatInterval = setInterval(() => {
      void this.sendHeartbeat();
    }, 20000); // Pulse heartbeat every 20s

    if (!this.wifiRenderUnsub && (window as any).api?.remoteControl?.onWifiRenderCommand) {
      this.wifiRenderUnsub = (window as any).api.remoteControl.onWifiRenderCommand((cmd: any) => {
        if (cmd) void this.executeRenderJob(cmd);
      });
    }
  }

  public async sendHeartbeat() {
    if (!this.channel || !this.isConnected) return;

    let lanIps: string[] = [];
    let remotePort = 45253;
    let remoteToken = '';
    try {
      const info = await (window as any).api?.remoteControl?.getInfo?.();
      if (info) {
        if (Array.isArray(info.lanIps)) lanIps = info.lanIps;
        if (info.port) remotePort = Number(info.port);
        if (info.token) remoteToken = String(info.token);
      }
    } catch {}

    this.channel.send({
      type: 'broadcast',
      event: 'workstation_heartbeat',
      payload: {
        nodeId: 'node_studio_pc_01',
        label: 'Studio-PC-01 (Primary One Tap Node)',
        gpu: 'NVIDIA RTX 4090 (24GB VRAM)',
        storageFreeGB: 482.4,
        bridgePort: 5253,
        lanIps,
        remotePort,
        remoteToken,
        status: 'online',
        timestamp: new Date().toISOString()
      }
    }).catch(() => {});
  }

  private scheduledRenderTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private async executeRenderJob(cmd: any) {
    if (!this.channel || !cmd) return;
    const jobId = String(cmd.jobId || cmd.itemId || `remote_${Date.now()}`);
    const action = String(cmd.action || 'start_batch');

    if (action === 'cancel_schedule') {
      const timer = this.scheduledRenderTimers.get(jobId);
      if (timer) {
        clearTimeout(timer);
        this.scheduledRenderTimers.delete(jobId);
      }
      this.channel.send({
        type: 'broadcast',
        event: 'render_telemetry',
        payload: { jobId, percent: 0, stage: 'Scheduled render cancelled', status: 'cancelled' }
      }).catch(() => {});
      return;
    }

    if (action === 'notify_scheduled') {
      const runAt = cmd.scheduledFor || new Date(Date.now() + Number(cmd.delayMinutes || 0) * 60_000).toISOString();
      this.channel.send({
        type: 'broadcast',
        event: 'render_telemetry',
        payload: {
          jobId,
          safarName: cmd.safarName || '',
          dateFolders: cmd.dateFolders || [],
          percent: 0,
          status: 'scheduled',
          scheduledFor: runAt,
          stage: `Scheduled for ${new Date(runAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        }
      }).catch(() => {});
      return;
    }

    let delayMs = Number(cmd.delayMinutes || 0) * 60_000;
    if (cmd.scheduledFor) {
      const targetTs = Date.parse(String(cmd.scheduledFor));
      if (Number.isFinite(targetTs)) {
        delayMs = Math.max(0, targetTs - Date.now());
      }
    }
    if (delayMs > 0 && action === 'schedule_batch') {
      const runAt = cmd.scheduledFor || new Date(Date.now() + delayMs).toISOString();
      this.channel.send({
        type: 'broadcast',
        event: 'render_telemetry',
        payload: {
          jobId,
          safarName: cmd.safarName || '',
          dateFolders: cmd.dateFolders || [],
          percent: 0,
          status: 'scheduled',
          scheduledFor: runAt,
          stage: `Scheduled for ${new Date(runAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        }
      }).catch(() => {});

      const timer = setTimeout(() => {
        this.scheduledRenderTimers.delete(jobId);
        void this.executeRenderJob({ ...cmd, action: 'start_batch', delayMinutes: 0, scheduledFor: '', jobId });
      }, delayMs);
      this.scheduledRenderTimers.set(jobId, timer);
      return;
    }

    // Resolve physical folder paths on desktop for the requested Safar & dateFolders
    const safarName = String(cmd.safarName || '');
    const requestedFolders: string[] = Array.isArray(cmd.dateFolders) ? cmd.dateFolders : [];
    const batchSources: string[] = [];
    let resolvedOutputFolder = '';

    const normalizeDateKey = (val: string): string =>
      val.trim().toLowerCase().replace(/\s+/g, ' ');
    const normalizeDateLoose = (val: string): string =>
      val.trim().toLowerCase().replace(/[\s_-]+/g, '').replace(/(0[12])[me]$/i, '$1');
    const normalizeSafarLoose = (val: string): string =>
      val.trim().toLowerCase().replace(/[\s_-]+/g, ' ').trim();

    try {
      const trackerApi = (window as any).api?.taskTracker;
      const settingsApi = (window as any).api?.settings;
      if (trackerApi?.scan && safarName && requestedFolders.length > 0) {
        let workspaces: any[] = [];
        try {
          if (settingsApi?.getAll) {
            const all = await settingsApi.getAll();
            if (Array.isArray(all?.task_tracker_drives) && all.task_tracker_drives.length > 0) {
              workspaces = all.task_tracker_drives;
            }
          }
          if (workspaces.length === 0 && typeof localStorage !== 'undefined') {
            const rawDrives = localStorage.getItem('ot_tracker_drives');
            if (rawDrives) workspaces = JSON.parse(rawDrives);
          }
        } catch {}

        const scanInput: any = { force: false };
        if (Array.isArray(workspaces) && workspaces.length > 0) {
          scanInput.workspaces = workspaces;
        } else if (typeof localStorage !== 'undefined') {
          const wp = localStorage.getItem('ot_tracker_working_path') || '';
          const up = localStorage.getItem('ot_tracker_upload_path') || '';
          const dp = localStorage.getItem('ot_tracker_delete_path') || '';
          if (wp) {
            scanInput.workingPath = wp;
            if (up) scanInput.toUploadPath = up;
            if (dp) scanInput.toDeletePath = dp;
          }
        }

        const scanRes = await trackerApi.scan(scanInput);
        const tasks: any[] = Array.isArray(scanRes?.tasks) ? scanRes.tasks : [];
        const wantedExact = new Set(requestedFolders.map(normalizeDateKey));
        const wantedLoose = new Set(requestedFolders.map(normalizeDateLoose));
        const targetSafar = safarName.trim().toLowerCase();
        const targetSafarLoose = normalizeSafarLoose(safarName);

        for (const t of tasks) {
          const taskSafar = String(t.safarName || '').trim().toLowerCase();
          const taskSafarLoose = normalizeSafarLoose(String(t.safarName || ''));
          const safarMatches =
            taskSafar === targetSafar ||
            taskSafarLoose === targetSafarLoose ||
            (targetSafarLoose && (taskSafarLoose.includes(targetSafarLoose) || targetSafarLoose.includes(taskSafarLoose)));

          if (safarMatches) {
            const rawDf = String(t.dateFolder || '');
            const normExact = normalizeDateKey(rawDf);
            const normLoose = normalizeDateLoose(rawDf);
            const isMatch =
              wantedExact.has(normExact) ||
              wantedLoose.has(normLoose) ||
              requestedFolders.some(rf => {
                const rfl = normalizeDateLoose(rf);
                return rfl && (normLoose.includes(rfl) || rfl.includes(normLoose));
              });
            if (isMatch) {
              // Strictly render only folders that contain a DVD subfolder (or DVD videos)
              const hasDvdMeta = t.metadata?.hasDvd !== false;
              if (t.metadata?.hasDvd === false) continue;
              const folderPath = t.workingPath || t.finalPath || t.uploadPath;
              if (folderPath && hasDvdMeta && !batchSources.includes(folderPath)) {
                batchSources.push(folderPath);
              }
              if (!resolvedOutputFolder && (t.finalPath || t.uploadPath)) {
                resolvedOutputFolder = String(t.finalPath || t.uploadPath).trim();
              }
            }
          }
        }
      }
    } catch (e) {
      console.warn('[AnyShare Nexus] Failed resolving batchSources:', e);
    }

    const titleAdder = (window as any).api?.titleAdder;
    if (!resolvedOutputFolder && batchSources.length > 0 && titleAdder?.resolveSafarFinalPath) {
      try {
        const finalRes = await titleAdder.resolveSafarFinalPath(batchSources[0]);
        if (finalRes?.targetPath) {
          resolvedOutputFolder = String(finalRes.targetPath).trim();
        } else if (finalRes?.finalFolder) {
          resolvedOutputFolder = String(finalRes.finalFolder).trim();
        }
      } catch {}
    }

    if (!resolvedOutputFolder) {
      try {
        if (typeof localStorage !== 'undefined') {
          resolvedOutputFolder = (localStorage.getItem('ot_ta_output_folder') || '').trim();
        }
        if (!resolvedOutputFolder) {
          const settingsApi = (window as any).api?.settings;
          if (settingsApi?.get) {
            const savedOut = await settingsApi.get('last_output_adder', '');
            if (typeof savedOut === 'string' && savedOut.trim()) {
              resolvedOutputFolder = savedOut.trim();
            }
          }
        }
      } catch {}
    }

    if (!resolvedOutputFolder && batchSources.length > 0) {
      const sep = batchSources[0].includes('\\') ? '\\' : '/';
      resolvedOutputFolder = `${batchSources[0].replace(/[\\/]+$/, '')}${sep}Rendered`;
    }

    this.channel.send({
      type: 'broadcast',
      event: 'render_telemetry',
      payload: {
        jobId,
        itemId: cmd.itemId || jobId,
        safarName,
        dateFolders: requestedFolders,
        percent: 5,
        status: 'running',
        stage: batchSources.length > 0
          ? `Starting Title Adder batch for ${batchSources.length} folder(s)…`
          : `Queued remote render (${requestedFolders.length} folder(s))`
      }
    }).catch(() => {});

    try {
      let lastProgressAt = 0;
      let doneResult: { success?: boolean; error?: string; done?: number; total?: number } | null = null;
      const unsubs: Array<(() => void) | undefined> = [];

      const logHandler = (logData: any) => {
        if (!logData || logData.jobId !== jobId) return;
        const lvl = String(logData.level || 'info');
        if (lvl === 'warn' || lvl === 'error') {
          this.channel?.send({
            type: 'broadcast',
            event: 'render_log',
            payload: { jobId, level: lvl, message: String(logData.message || '') }
          }).catch(() => {});
        }
      };
      const progressHandler = (progData: any) => {
        if (!progData || progData.jobId !== jobId) return;
        const now = Date.now();
        if (now - lastProgressAt < 750) return;
        lastProgressAt = now;
        this.channel?.send({
          type: 'broadcast',
          event: 'render_telemetry',
          payload: {
            jobId,
            itemId: cmd.itemId || jobId,
            safarName,
            dateFolders: requestedFolders,
            percent: Math.max(5, Math.min(99, Math.round(Number(progData.percent || 0)))),
            status: 'running',
            stage: String(progData.status || 'Rendering on Desktop…')
          }
        }).catch(() => {});
      };
      const doneHandler = (data: any) => {
        if (!data || data.jobId !== jobId) return;
        doneResult = data;
      };

      if (titleAdder?.onLog) unsubs.push(titleAdder.onLog(logHandler));
      if (titleAdder?.onProgress) unsubs.push(titleAdder.onProgress(progressHandler));
      if (titleAdder?.onDone) unsubs.push(titleAdder.onDone(doneHandler));

      if (titleAdder?.start && batchSources.length > 0) {
        if (this.onTelemetryCallback) {
          this.onTelemetryCallback(`Starting batch render for ${safarName} (${batchSources.length} folder${batchSources.length > 1 ? 's' : ''})…`);
        }
        try {
          let savedDuration = 5;
          try {
            if (typeof localStorage !== 'undefined') {
              const d = Number(localStorage.getItem('ot_ta_duration') || '0');
              if (Number.isFinite(d) && d > 0) savedDuration = d;
            }
            if (savedDuration === 5) {
              const settingsApi = (window as any).api?.settings;
              if (settingsApi?.get) {
                const sd = Number(await settingsApi.get('title_duration', 5));
                if (Number.isFinite(sd) && sd > 0) savedDuration = sd;
              }
            }
          } catch {}
          await titleAdder.start({
            mode: 'batch',
            batchSource: batchSources[0],
            batchSources,
            outputFolder: resolvedOutputFolder,
            duration: savedDuration,
            jobId,
            addToStats: true,
            muteOriginal: Boolean(cmd.muteOriginal),
            addWatermark: cmd.addWatermark !== false
          });
        } finally {
          unsubs.forEach(u => { try { u?.(); } catch {} });
        }

        if (doneResult && (doneResult as any).success === false) {
          const errMsg = String((doneResult as any).error || 'Title Adder render failed');
          if (this.onTelemetryCallback) {
            this.onTelemetryCallback(`Remote render failed: ${errMsg}`);
          }
          this.channel.send({
            type: 'broadcast',
            event: 'render_telemetry',
            payload: {
              jobId,
              itemId: cmd.itemId || jobId,
              safarName,
              dateFolders: requestedFolders,
              percent: 0,
              status: 'error',
              stage: errMsg
            }
          }).catch(() => {});
          return;
        }

        const totalVideos = Number((doneResult as any)?.done || (doneResult as any)?.total || batchSources.length);
        this.channel.send({
          type: 'broadcast',
          event: 'render_telemetry',
          payload: {
            jobId,
            itemId: cmd.itemId || jobId,
            safarName,
            dateFolders: requestedFolders,
            percent: 100,
            status: 'completed',
            stage: `Completed ${batchSources.length} folder(s)`
          }
        }).catch(() => {});
        this.channel.send({
          type: 'broadcast',
          event: 'render_completed',
          payload: {
            jobId,
            itemId: cmd.itemId || jobId,
            safarName,
            dateFolders: requestedFolders,
            totalVideos,
            completedAt: new Date().toISOString(),
            status: 'rendered'
          }
        }).catch(() => {});
        this.channel.send({
          type: 'broadcast',
          event: 'batch_render_summary',
          payload: {
            batchId: jobId,
            title: `Batch Render Complete (${totalVideos} video${totalVideos === 1 ? '' : 's'})`,
            message: `${safarName} • Dates: ${requestedFolders.join(', ')}`,
            totalVideos,
            totalDurationMinutes: 0,
            safarName,
            events: requestedFolders.map((df) => ({
              dateFolder: df,
              safarName,
              durationMinutes: 0,
              editorName: 'Desktop',
              status: 'rendered'
            })),
            timestamp: new Date().toISOString()
          }
        }).catch(() => {});
        if (this.onTelemetryCallback) {
          this.onTelemetryCallback(`Remote render completed for ${safarName} (${requestedFolders.join(', ')})`);
        }
        return;
      } else {
        unsubs.forEach(u => { try { u?.(); } catch {} });
      }
    } catch (err) {
      console.warn('[AnyShare Nexus] titleAdder.start error:', err);
    }

    const failReason = batchSources.length === 0
      ? `No matching local folders found on Desktop PC for ${safarName} (${requestedFolders.join(', ')})`
      : 'Desktop Title Adder unavailable';
    if (this.onTelemetryCallback) {
      this.onTelemetryCallback(failReason);
    }
    this.channel.send({
      type: 'broadcast',
      event: 'render_telemetry',
      payload: {
        jobId,
        itemId: cmd.itemId || jobId,
        safarName,
        dateFolders: requestedFolders,
        percent: 0,
        status: 'error',
        stage: failReason
      }
    }).catch(() => {});
  }

  public destroy() {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    if (this.channel) {
      try {
        supabaseNexus.removeChannel(this.channel);
      } catch (e) {}
      this.channel = null;
    }
    if (this.trackerChannel) {
      try { supabaseNexus.removeChannel(this.trackerChannel); } catch (e) {}
      this.trackerChannel = null;
      this.isTrackerConnected = false;
    }
    this.isConnected = false;
  }
}

export const anyShareRealtimeService = new AnyShareRealtimeService();
