/**
 * ====================================================================
 * STATS & TELEMETRY CLOUD SYNC DAEMON (One Tap Workstation)
 * ====================================================================
 * 
 * Synchronizes workstation production stats and Safar tracker snapshots
 * with the cloud (safar-tracker-web / Supabase) with:
 * 1. Zero Database Overload: Single-row UPSERT on 'primary' key (Fixed 1-row table)
 * 2. Nightly Sync: Runs automatically at night (between 22:00 and 02:00)
 * 3. Pre-Shutdown Flush: Flushes today's stats on app close/shutdown before laptop is turned off
 * 4. Next-Boot Catchup: If the client laptop was turned off at night, catches up immediately on launch
 * ====================================================================
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { getLatestTrackerData, scanTrackerDataAsync } from '../ipc/taskTracker.ipc'
import { getSettingsFolder } from './settingsManager'
import fs from 'fs'
import path from 'path'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://dubscvthmkgkeiqdladp.supabase.co'
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_kYApNvq2_6HAfNwJb8hW1g_7iLMSVyk'

let supabase: SupabaseClient | null = null
let syncTimer: NodeJS.Timeout | null = null
let isSyncInProgress = false

function getSupabaseClient(): SupabaseClient | null {
  if (supabase) return supabase
  try {
    // Provide a no-op WebSocket transport so @supabase/supabase-js doesn't throw on Node <22
    // when only REST (.from().upsert()) is used and Realtime WebSockets are unused.
    class NoopWebSocket {
      close(): void {}
      send(): void {}
    }
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
      realtime: { transport: NoopWebSocket as any }
    })
    return supabase
  } catch (err) {
    console.warn('[StatsSyncDaemon] Could not initialize Supabase client:', err)
    return null
  }
}

function getSyncStampFile(): string {
  return path.join(getSettingsFolder(), 'last_cloud_sync.json')
}

export function getLastSyncInfo(): { lastDate: string; lastTime: string } {
  try {
    const p = getSyncStampFile()
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf-8'))
    }
  } catch {}
  return { lastDate: '', lastTime: '' }
}

function saveSyncStamp(): void {
  try {
    const now = new Date()
    const info = {
      lastDate: now.toISOString().slice(0, 10),
      lastTime: now.toISOString()
    }
    fs.writeFileSync(getSyncStampFile(), JSON.stringify(info, null, 2), 'utf-8')
  } catch (err) {
    console.warn('[StatsSyncDaemon] Failed to write sync stamp:', err)
  }
}

/**
 * Pushes a compact snapshot to Supabase safar_tracker_snapshots table.
 * Exactly 1 row is touched (id = 'primary') with zero DB connection pool overhead.
 */
export async function syncStatsToCloud(reason: string): Promise<boolean> {
  if (isSyncInProgress) return false
  isSyncInProgress = true

  const client = getSupabaseClient()
  if (!client) {
    isSyncInProgress = false
    return false
  }

  try {
    console.log(`[StatsSyncDaemon] Initiating cloud sync (reason: ${reason})…`)

    // Ensure we have fresh tracker records
    let data = getLatestTrackerData()
    if (!data || (!data.safars.length && !data.tasks.length)) {
      try {
        data = await scanTrackerDataAsync({ force: false })
      } catch {}
    }

    const tasks = data?.tasks || []
    const safars = data?.safars || []

    // Guard: Never overwrite the shared cloud snapshot with an empty local scan
    // (e.g., when external Safar drives are disconnected or unconfigured).
    if (tasks.length === 0 && safars.length === 0) {
      console.warn('[StatsSyncDaemon] Empty Safar scan skipped; retaining existing cloud snapshot.')
      return false
    }

    // Fetch existing cloud snapshot so we merge instead of wiping out other workstations,
    // mobile stage progress, stageOverrides, or deleted lists.
    let priorTasksMap = new Map<string, any>()
    let priorSafarsMap = new Map<string, any>()
    let priorOverrides: Record<string, any> = {}
    let priorDeletedSafars = new Set<string>()
    let priorDeletedTasks = new Set<string>()
    let priorActiveSafar: string | null = null

    try {
      const { data: existingRow } = await client
        .from('safar_tracker_snapshots')
        .select('snapshot')
        .eq('id', 'primary')
        .maybeSingle()

      const existingSnap = (existingRow as any)?.snapshot
      if (existingSnap && typeof existingSnap === 'object') {
        if (Array.isArray(existingSnap.tasks)) {
          for (const row of existingSnap.tasks) {
            const key = row.id || `${row.safarName}::${row.dateFolder}`
            priorTasksMap.set(key, row)
          }
        }
        if (Array.isArray(existingSnap.safars)) {
          for (const s of existingSnap.safars) {
            if (s?.safarName) priorSafarsMap.set(s.safarName, s)
          }
        }
        if (existingSnap.stageOverrides && typeof existingSnap.stageOverrides === 'object') {
          priorOverrides = existingSnap.stageOverrides
        }
        if (Array.isArray(existingSnap.deletedSafars)) {
          priorDeletedSafars = new Set(existingSnap.deletedSafars.map((s: any) => String(s).trim().toLowerCase()))
        }
        if (Array.isArray(existingSnap.deletedTasks)) {
          priorDeletedTasks = new Set(existingSnap.deletedTasks.map((t: any) => String(t).trim().toLowerCase()))
        }
        if (typeof existingSnap.activeSafar === 'string' && existingSnap.activeSafar.trim()) {
          priorActiveSafar = existingSnap.activeSafar
        }
      }
    } catch (fetchErr: any) {
      console.warn('[StatsSyncDaemon] Could not fetch prior cloud snapshot; aborting upsert to avoid data loss:', fetchErr?.message || fetchErr)
      return false
    }

    const nowIso = new Date().toISOString()
    const scannedSafarNames = new Set(safars.map((s) => String(s.name || '').trim()).filter(Boolean))

    const cleanSafars = safars
      .filter((s) => s.name && !priorDeletedSafars.has(String(s.name).trim().toLowerCase()))
      .map((s) => {
        const prev = priorSafarsMap.get(s.name)
        return {
          ...(prev || {}),
          safarName: s.name,
          safarYear: s.year,
          totalDays: s.totalDays,
          isArchived: typeof prev?.isArchived === 'boolean' ? prev.isArchived : Boolean(s.isArchived),
          isDone: typeof prev?.isDone === 'boolean' ? prev.isDone : Boolean(s.isDone),
          updatedAt: nowIso
        }
      })

    // Retain prior safars from other workstations/drives not present in this local scan
    for (const [sName, prevSafar] of priorSafarsMap.entries()) {
      if (!scannedSafarNames.has(sName) && !priorDeletedSafars.has(sName.trim().toLowerCase())) {
        cleanSafars.push(prevSafar)
      }
    }

    const cleanTasks = tasks
      .filter((t: any) => {
        const sLower = String(t.safarName || '').trim().toLowerCase()
        const taskKey = `${sLower}::${String(t.dateFolder || '').trim().toLowerCase()}`
        return t.safarName && t.dateFolder && !priorDeletedSafars.has(sLower) && !priorDeletedTasks.has(taskKey)
      })
      .map((t: any) => {
        const id = `${t.safarName}_${t.dateFolder}`.replace(/[^\w-]/g, '_')
        const altId = `${t.safarName}::${t.dateFolder}`
        const prev = priorTasksMap.get(id) || priorTasksMap.get(altId)
        const overrideKey = `${t.safarName}::${t.dateFolder}`
        const ov = priorOverrides[overrideKey]
        const resolvedStage = ov?.stage || ov?.status || prev?.stage || t.status || 'editing_pending'
        const resolvedPhotoStage = ov?.photoStage || prev?.photoStage || t.photoStage || undefined

        return {
          ...(prev || {}),
          id,
          safarName: t.safarName,
          dateFolder: t.dateFolder,
          hijriDate: t.hijriDate || prev?.hijriDate || '',
          stage: resolvedStage,
          dueDate: ov?.dueDate || prev?.dueDate || t.dueDate || '',
          editorName: ov?.editorName || prev?.editorName || t.editorName || '',
          photoStage: resolvedPhotoStage,
          photoEditorName: ov?.photoEditorName || prev?.photoEditorName || t.photoEditorName || undefined,
          photoUploaded: Boolean(prev?.photoUploaded || t.photoUploaded || resolvedPhotoStage === 'uploaded'),
          renderDuration: typeof t.renderDuration === 'number' ? t.renderDuration : prev?.renderDuration,
          renderVideoCount: typeof t.renderVideoCount === 'number' ? t.renderVideoCount : prev?.renderVideoCount,
          renderSizeBytes: typeof t.renderSizeBytes === 'number' ? t.renderSizeBytes : prev?.renderSizeBytes,
          prprojModifiedAt: typeof t.prprojModifiedAt === 'number' ? t.prprojModifiedAt : prev?.prprojModifiedAt,
          renderedAt: typeof t.renderedAt === 'number' ? t.renderedAt : prev?.renderedAt,
          updatedAt: nowIso
        }
      })

    // Retain prior tasks from other safars not present in this local scan
    for (const [, prevTask] of priorTasksMap.entries()) {
      const sName = String(prevTask?.safarName || '').trim()
      const dFolder = String(prevTask?.dateFolder || '').trim()
      if (!sName || !dFolder) continue
      if (!scannedSafarNames.has(sName)) {
        const sLower = sName.toLowerCase()
        const taskKey = `${sLower}::${dFolder.toLowerCase()}`
        if (!priorDeletedSafars.has(sLower) && !priorDeletedTasks.has(taskKey)) {
          cleanTasks.push(prevTask)
        }
      }
    }

    if (cleanTasks.length === 0 && cleanSafars.length === 0) {
      console.warn('[StatsSyncDaemon] Merged snapshot is empty; skipping cloud upsert.')
      return false
    }

    const payload = {
      tasks: cleanTasks,
      folders: Array.from(new Set(cleanTasks.map((t) => t.dateFolder))),
      safars: cleanSafars,
      stageOverrides: priorOverrides,
      deletedSafars: Array.from(priorDeletedSafars),
      deletedTasks: Array.from(priorDeletedTasks),
      activeSafar: priorActiveSafar || cleanSafars.find((s) => !s.isArchived)?.safarName || null,
      updatedAt: nowIso,
      source: 'onetap-desktop'
    }

    // Zero-Overload Single-Row UPSERT
    const { error } = await client
      .from('safar_tracker_snapshots')
      .upsert({
        id: 'primary',
        snapshot: payload,
        updated_at: payload.updatedAt
      })

    if (error) {
      console.warn('[StatsSyncDaemon] Cloud sync returned error:', error.message)
      return false
    }

    saveSyncStamp()
    console.log(`[StatsSyncDaemon] Cloud sync completed successfully (${cleanTasks.length} tasks, ${cleanSafars.length} safars).`)
    return true
  } catch (err: any) {
    console.warn('[StatsSyncDaemon] Cloud sync error:', err?.message || err)
    return false
  } finally {
    isSyncInProgress = false
  }
}

/**
 * Starts the background sync watchdog:
 * 1. Checks every 15 minutes for the scheduled nightly window (22:00 - 02:00).
 * 2. Runs startup catch-up if yesterday's sync was missed because laptop was off.
 */
export function initStatsSyncDaemon(): void {
  if (syncTimer) return

  // Run startup catch-up after 12s so it never interferes with initial UI launch
  setTimeout(() => {
    try {
      const now = new Date()
      const todayStr = now.toISOString().slice(0, 10)
      const last = getLastSyncInfo()

      if (last.lastDate !== todayStr) {
        console.log('[StatsSyncDaemon] Nightly sync was missed (laptop was off). Running catch-up sync…')
        void syncStatsToCloud('startup_catchup')
      }
    } catch {}
  }, 12000)

  // Every 15 minutes, check if it's the nightly sync window
  syncTimer = setInterval(() => {
    try {
      const now = new Date()
      const hour = now.getHours()
      const todayStr = now.toISOString().slice(0, 10)
      const last = getLastSyncInfo()

      // Night sync window: 22:00 (10 PM) to 02:00 (2 AM)
      const isNightTime = hour >= 22 || hour < 2
      if (isNightTime && last.lastDate !== todayStr) {
        console.log(`[StatsSyncDaemon] Triggering scheduled nightly sync at hour ${hour}:00…`)
        void syncStatsToCloud('nightly_schedule')
      }
    } catch (err) {
      console.warn('[StatsSyncDaemon] Interval tick error:', err)
    }
  }, 15 * 60 * 1000)
}

/**
 * Synchronous/quick flush called before app quits so all today's stats are
 * safely uploaded to the cloud before the client laptop powers down.
 */
export async function flushStatsOnQuit(): Promise<void> {
  console.log('[StatsSyncDaemon] Pre-shutdown flush triggered before app exit…')
  try {
    // Timeout guarantee: Never hold process exit for more than 2.5 seconds
    const timeoutPromise = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2500))
    await Promise.race([syncStatsToCloud('app_exit_shutdown'), timeoutPromise])
  } catch {}
}
