import React, { useState, useEffect, useMemo, useRef } from 'react'
import { useToast } from '../../components/Toast'
import { useSound } from '../../components/SoundProvider'
import Modal from '../../components/Modal'
import SafarBriefingModal, {
  aggregateEventCounts,
  formatExecutiveSafarText,
  getEventDisplayName,
  loadSentDatesForSafar,
  saveSentDatesForSafar
} from './SafarBriefingModal'
import { PageIcon } from '../../components/PageIcon'
import { anyShareRealtimeService } from '../../services/anyshareRealtimeService'
import {
  SafarGroupItem,
  TrackerTaskItem,
  TaskStatus,
  TrackerAuditLog,
  DriveWorkspaceConfig,
  DriveSpaceInfo
} from '../../types'
import './TaskTracker.css'

const api = (window as any).api
const archivedSafarStorageKey = 'ot_tracker_archived_safar_names'
const removedSafarStorageKey = 'ot_tracker_removed_safar_names'

function isJunkOrContainerSafar(name: string): boolean {
  if (!name) return true
  const clean = name.trim().toLowerCase()
  if (/^(?:in[\s_-]?process|pending|to[\s_-]?delete|to[\s_-]?upload|uploaded[\s_-]?data|uploaded|upload|client|clients|safars?|working[\s_-]?safar|working|final|output|exports?|dvd|intel|intelvga|dptf|mei|realtek|nvidia|amd|driver|drivers|windows|system|\$recycle\.bin)$/i.test(clean)) return true
  if (clean.includes('intel') || clean.includes('dptf') || clean.includes('mei') || clean.includes('driver')) return true
  return false
}

function readSafarNameList(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []
  } catch {
    return []
  }
}

export function analyzeSafarGaps(tasks: TrackerTaskItem[]): string[] {
  if (!tasks || tasks.length === 0) return []
  const gaps: string[] = []
  const dateMap = new Map<string, Set<string>>()

  tasks.forEach((t) => {
    const raw = (t.dateFolder || '').trim()
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/)
    if (match) {
      const d = match[1]
      if (!dateMap.has(d)) dateMap.set(d, new Set())
      const isMorning = /_01M\b/i.test(raw) || /morning/i.test(raw)
      const isEvening = /_02E\b/i.test(raw) || /evening/i.test(raw)
      if (isMorning) dateMap.get(d)!.add('morning')
      if (isEvening) dateMap.get(d)!.add('evening')
    }
  })

  // Detect missing morning or evening in recorded dates
  dateMap.forEach((sessions, dateStr) => {
    if (sessions.has('morning') && !sessions.has('evening')) {
      gaps.push(`${dateStr}: Missing Evening Session (_02E)`)
    } else if (sessions.has('evening') && !sessions.has('morning')) {
      gaps.push(`${dateStr}: Missing Morning Session (_01M)`)
    }
  })

  // Detect missing calendar dates between sequential days
  const sortedDates = Array.from(dateMap.keys()).sort()
  for (let i = 0; i < sortedDates.length - 1; i++) {
    const currParts = sortedDates[i].split('-').map(Number)
    const nextParts = sortedDates[i + 1].split('-').map(Number)
    if (currParts[0] === nextParts[0] && currParts[1] === nextParts[1]) {
      const diff = nextParts[2] - currParts[2]
      if (diff === 2) {
        const missingDay = String(currParts[2] + 1).padStart(2, '0')
        gaps.push(`Date Gap: Day ${currParts[0]}-${String(currParts[1]).padStart(2, '0')}-${missingDay} is missing between Day ${currParts[2]} and ${nextParts[2]}`)
      } else if (diff > 2 && diff <= 4) {
        gaps.push(`Date Gap: ${diff - 1} consecutive days missing between ${sortedDates[i]} and ${sortedDates[i + 1]}`)
      }
    }
  }

  return gaps
}

const STATUS_ORDER: TaskStatus[] = [
  'editing_pending',
  'editing',
  'review',
  'upload_pending',
  'uploaded',
  'submitted'
]

const STATUS_CONFIG: Record<TaskStatus, { label: string; color: string; bg: string; icon: string; stepIndex: number }> = {
  editing_pending: {
    label: 'Editing Pending',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.15)',
    icon: 'clock',
    stepIndex: 1
  },
  editing: {
    label: 'Editing In Progress',
    color: '#60A5FA',
    bg: 'rgba(59, 130, 246, 0.15)',
    icon: 'videotransfer',
    stepIndex: 2
  },
  review: {
    label: 'Review / Review Editing',
    color: '#A78BFA',
    bg: 'rgba(139, 92, 246, 0.15)',
    icon: 'eye',
    stepIndex: 3
  },
  upload_pending: {
    label: 'Stage 2: Rendered (In Final)',
    color: '#22D3EE',
    bg: 'rgba(6, 182, 212, 0.15)',
    icon: 'globe',
    stepIndex: 4
  },
  uploaded: {
    label: 'Stage 3: Uploaded (In To Upload)',
    color: '#34D399',
    bg: 'rgba(16, 185, 129, 0.15)',
    icon: 'check_circle',
    stepIndex: 5
  },
  submitted: {
    label: 'Submitted to AlJamea',
    color: '#10B981',
    bg: 'rgba(5, 150, 105, 0.25)',
    icon: 'landmark',
    stepIndex: 6
  }
}

export function normalizeDrive(d?: string): string {
  if (!d) return ''
  const trimmed = d.trim()
  const m = trimmed.match(/^([A-Za-z]:)/)
  if (m) return m[1].toUpperCase() + '\\'
  return trimmed.toLowerCase().replace(/[\\/]+$/, '')
}

export default function TaskTracker(): JSX.Element {
  const { showToast } = useToast()
  const { playSuccess, playTick } = useSound()

  // ── Multi-Drive Workspaces State ──
  const [drives, setDrives] = useState<DriveWorkspaceConfig[]>([])
  const [selectedDrive, setSelectedDrive] = useState<string>('all')
  const [driveSpaces, setDriveSpaces] = useState<Record<string, DriveSpaceInfo>>({})

  // Legacy paths fallback for backwards compatibility
  const [workingPath, setWorkingPath] = useState<string>(() => localStorage.getItem('ot_tracker_working_path') || '')
  const [toUploadPath, setToUploadPath] = useState<string>(() => localStorage.getItem('ot_tracker_upload_path') || '')
  const [toDeletePath, setToDeletePath] = useState<string>(() => localStorage.getItem('ot_tracker_delete_path') || '')

  // ── Core Data & UI State ──
  const [safars, setSafars] = useState<SafarGroupItem[]>([])
  const [tasks, setTasks] = useState<TrackerTaskItem[]>([])
  const [archivedSafarNames, setArchivedSafarNames] = useState<string[]>(() => readSafarNameList(archivedSafarStorageKey))
  const [removedSafarNames, setRemovedSafarNames] = useState<string[]>(() => readSafarNameList(removedSafarStorageKey))
  const [loading, setLoading] = useState<boolean>(false)
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [safarStatusFilter, setSafarStatusFilter] = useState<'all' | 'safar_pending' | 'in_process' | 'to_delete' | 'to_upload' | 'archived'>('all')
  const [viewMode, setViewMode] = useState<'safar' | 'pipeline' | 'table'>('safar')
  const [collapsedSafars, setCollapsedSafars] = useState<Record<string, boolean>>({})
  const [selectedSafars, setSelectedSafars] = useState<string[]>([])
  const [selectedTasks, setSelectedTasks] = useState<Record<string, boolean>>({})
  const [quickFilter, setQuickFilter] = useState<'all' | 'missing_prproj' | 'in_process' | 'to_upload' | 'offline_drives'>('all')
  const [focusedSafarIndex, setFocusedSafarIndex] = useState<number>(-1)
  const [briefingSafar, setBriefingSafar] = useState<SafarGroupItem | null>(null)
  const [eventViewMode, setEventViewMode] = useState<Record<string, 'total' | 'datewise'>>({})
  const searchInputRef = useRef<HTMLInputElement>(null)
  const safarCardRefs = useRef<Record<string, HTMLDivElement | null>>({})

  // ── Inspect Modal State ──
  const [inspectTask, setInspectTask] = useState<TrackerTaskItem | null>(null)
  const [inspectTaskComment, setInspectTaskComment] = useState('')
  const [historyLogs, setHistoryLogs] = useState<TrackerAuditLog[]>([])
  const [generatingTasks, setGeneratingTasks] = useState<Record<string, boolean>>({})
  const [generatingSafars, setGeneratingSafars] = useState<Record<string, boolean>>({})
  const [moveModalSafar, setMoveModalSafar] = useState<any | null>(null)
  const [deleteSafarConfirm, setDeleteSafarConfirm] = useState<SafarGroupItem | null>(null)
  const [isMoving, setIsMoving] = useState<boolean>(false)
  const [isDeletingSafar, setIsDeletingSafar] = useState(false)

  const [autoSyncMinutes, setAutoSyncMinutes] = useState<number>(() => {
    return Number(localStorage.getItem('ot_tracker_autosync_mins') || '15')
  })
  const [lastSyncedTime, setLastSyncedTime] = useState<number>(Date.now())
  const lastSelectedTaskRef = useRef<string | null>(null)

  // ── Load Drive Configurations from Settings ──
  const loadDrives = async (): Promise<DriveWorkspaceConfig[]> => {
    let list: DriveWorkspaceConfig[] = []
    if (api?.settings?.getAll) {
      try {
        const all = await api.settings.getAll()
        if (Array.isArray(all.task_tracker_drives) && all.task_tracker_drives.length > 0) {
          list = all.task_tracker_drives
        }
      } catch { }
    }

    if (list.length === 0) {
      const local = localStorage.getItem('ot_tracker_drives')
      if (local) {
        try { list = JSON.parse(local) } catch { }
      }
    }

    let removedDrives = new Set<string>(); try { const remRaw = localStorage.getItem('ot_removed_tracker_drives'); if (remRaw) (JSON.parse(remRaw) || []).forEach((d: string) => removedDrives.add(d.toUpperCase().replace(/[\\/]/g, ''))) } catch {}
    list = list.filter(d => !removedDrives.has(normalizeDrive(d.driveRoot).toUpperCase().replace(/[\\/]/g, '')))
    // Auto-discover connected drives only if no workspaces configured
    if (list.length === 0 && api?.taskTracker?.autoDetectDriveFolders) {
      try {
        let removedDrives = new Set<string>()
        try {
          const remRaw = localStorage.getItem('ot_removed_tracker_drives')
          if (remRaw) removedDrives = new Set(JSON.parse(remRaw).map((d: string) => d.toUpperCase().replace(/[\\/]/g, '')))
        } catch {}
        const sysDrives: string[] = (await api?.system?.getDrives?.()) || []
        const prioritized = sysDrives
        let changed = false
        for (const drv of prioritized) {
          const normDrv = normalizeDrive(drv)
          if (removedDrives.has(normDrv.toUpperCase().replace(/[\\/]/g, ''))) continue
          const existingIdx = list.findIndex(d => normalizeDrive(d.driveRoot) === normDrv)
          const auto = await api.taskTracker.autoDetectDriveFolders(drv)
          if (auto && (auto.inProcessExists || auto.toDeleteExists || auto.pendingExists || auto.safarCount > 0)) {
            if (existingIdx >= 0) {
              list[existingIdx] = {
                ...list[existingIdx],
                inProcessPath: list[existingIdx].inProcessPath || auto.inProcessPath,
                toUploadPath: list[existingIdx].toUploadPath || auto.toUploadPath,
                toDeletePath: list[existingIdx].toDeletePath || auto.toDeletePath,
                pendingPath: list[existingIdx].pendingPath || auto.pendingPath
              }
              changed = true
            } else {
              list.push({
                id: `drive-${drv.toUpperCase().replace(/[\\/:]/g, '')}`,
                driveRoot: auto.driveRoot,
                enabled: true,
                inProcessPath: auto.inProcessPath,
                toUploadPath: auto.toUploadPath,
                toDeletePath: auto.toDeletePath,
                pendingPath: auto.pendingPath,
                label: `Drive ${auto.driveRoot.replace(/[\\/]/g, '')}`
              })
              changed = true
            }
          }

          if (false) {
            const auto = await api.taskTracker.autoDetectDriveFolders(drv)
            if (auto && auto.inProcessExists) {
              const inPath = auto.inProcessPath
              list.push({
                id: `drive-${drv.toUpperCase().replace(/[\\/:]/g, '')}`,
                driveRoot: auto.driveRoot,
                enabled: true,
                inProcessPath: inPath,
                toUploadPath: auto.toUploadPath,
                toDeletePath: auto.toDeletePath,
                label: `Drive ${auto.driveRoot.replace(/[\\/]/g, '')}`
              })
              changed = true
            }
          }
        }
        if (changed) {
          localStorage.setItem('ot_tracker_drives', JSON.stringify(list))
          if (api?.settings?.setAndSave) {
            await api.settings.setAndSave('task_tracker_drives', list)
          }
        }
      } catch (err) {
        console.error('[taskTracker] Auto drive probe error:', err)
      }
    }

    // Migrate from legacy single paths if still empty
    if (list.length === 0 && workingPath) {
      const rootMatch = workingPath.match(/^[A-Za-z]:[\\/]/)
      const root = rootMatch ? rootMatch[0] : (workingPath.includes(':') ? workingPath.slice(0, 3) : 'C:\\')
      list = [{
        id: 'drive-legacy',
        driveRoot: root,
        enabled: true,
        inProcessPath: workingPath,
        toUploadPath: toUploadPath || (root + 'To Upload'),
        toDeletePath: toDeletePath || (root + 'To Delete'),
        label: `Drive ${root.replace(/[\\/]/g, '')}`
      }]
    }

    setDrives(list)
    refreshDriveSpaces(list)
    return list
  }

  // ── Drive Space & Health Refresh ──
  const refreshDriveSpaces = async (targetDrives?: DriveWorkspaceConfig[]) => {
    const list = targetDrives || drives
    if (!list || list.length === 0 || !api?.system?.getDriveSpace) return
    const map: Record<string, DriveSpaceInfo> = {}
    await Promise.all(
      list.map(async (d) => {
        try {
          const norm = normalizeDrive(d.driveRoot)
          const info = await api.system.getDriveSpace(d.driveRoot)
          if (info) {
            map[norm] = info
          }
        } catch (err) {
          console.error('[taskTracker] Drive space check failed for', d.driveRoot, err)
        }
      })
    )
    setDriveSpaces(prev => ({ ...prev, ...map }))
  }

  // ── Scanning Engine ──
  const isScanningRef = useRef(false)
  const lastScanTimeRef = useRef<number>(0)

  const doScan = async (showNotice = false) => {
    if (!api?.taskTracker || isScanningRef.current) return
    if (!showNotice && Date.now() - lastScanTimeRef.current < 3500) return

    isScanningRef.current = true
    lastScanTimeRef.current = Date.now()
    setLoading(true)

    try {
      const currentDrives = drives.length > 0 ? drives : await loadDrives()
      let res: any = null

      if (currentDrives.length > 0) {
        res = await api.taskTracker.scan({ workspaces: currentDrives })
      } else if (workingPath) {
        res = await api.taskTracker.scan({
          workingPath: workingPath.trim(),
          toUploadPath: toUploadPath.trim(),
          toDeletePath: toDeletePath.trim()
        })
      } else {
        res = await api.taskTracker.scan({})
      }

      if (res) {
        setSafars(res.safars || [])
        setTasks(res.tasks || [])

        // Keep the remote PWA current with Safar and date folder names only.
        const websiteSafars = (res.websiteSafars || res.safars || [])
          .filter((s: SafarGroupItem) => !removedSafarNames.includes(s.safarName) && !isJunkOrContainerSafar(s.safarName))
          .map((s: SafarGroupItem) => ({ ...s, isArchived: archivedSafarNames.includes(s.safarName) }))
        const websiteTasks = (res.websiteTasks || res.tasks || []).filter((task: TrackerTaskItem) => !removedSafarNames.includes(task.safarName) && !isJunkOrContainerSafar(task.safarName))
        anyShareRealtimeService.syncSafarTrackerSnapshot(websiteSafars, websiteTasks, Boolean(res.websiteScanComplete))

        const activeSafarsList = (res.safars || []).filter((s: SafarGroupItem) => !archivedSafarNames.includes(s.safarName) && !removedSafarNames.includes(s.safarName))
        localStorage.setItem('ot_active_safars', JSON.stringify(activeSafarsList))
        window.dispatchEvent(new CustomEvent('ot-safars-updated', { detail: activeSafarsList }))

        // Automatically push detected Safar campaigns to AnyShare Web Portal
        if (res.safars && res.safars.length > 0) {
          for (const s of res.safars.filter((item: SafarGroupItem) => !archivedSafarNames.includes(item.safarName) && !removedSafarNames.includes(item.safarName))) {
            try {
              anyShareRealtimeService.pushSafarDetected({
                safarPath: s.workingDirectory || (s.currentDrive ? `${s.currentDrive}\\${s.safarName}` : s.safarName),
                safarName: s.safarName,
                city: s.city,
                driveRoot: s.currentDrive,
                totalDays: s.totalDays || 10
              });
            } catch (err) {
              console.warn('[TaskTracker] Could not push Safar to AnyShare:', s.safarName, err);
            }
          }
        }

        if (showNotice) {
          playSuccess()
          showToast({
            title: 'Tracker Auto-Synced',
            message: `Synchronized ${res.safars?.length || 0} Safars across ${currentDrives.length > 0 ? `${currentDrives.filter(d => d.enabled).length} drive(s)` : 'workspace'}.`,
            type: 'success'
          })
        }
      }
    } catch (err: any) {
      console.error('[taskTracker] Scan error:', err)
      if (showNotice) {
        showToast({ title: 'Scan Error', message: err.message || String(err), type: 'warning' })
      }
    } finally {
      setLoading(false)
      isScanningRef.current = false
    }
  }

  // ── Auto-Watcher & Drive Sentinel Hook ──
  useEffect(() => {

    try {
      anyShareRealtimeService.init((msg) => {
        showToast({ title: 'AnyShare Nexus', message: msg, type: 'info' })
      })
      anyShareRealtimeService.setScanRequestedCallback(() => {
        console.log('[TaskTracker] AnyShare requested fresh scan')
        doScan(false)
      })
    } catch (e) {
      console.warn('[TaskTracker] anyShareRealtimeService init error:', e)
    }

    loadDrives().then(loaded => {
      refreshDriveSpaces(loaded)
      doScan()
      if (api?.taskTracker && loaded.length > 0) {
        api.taskTracker.startWatch({ workspaces: loaded })
      } else if (api?.taskTracker && workingPath) {
        api.taskTracker.startWatch({
          workingPath: workingPath.trim(),
          toUploadPath: toUploadPath.trim(),
          toDeletePath: toDeletePath.trim()
        })
      }
    })

    if (api?.taskTracker) {
      const unsub = api.taskTracker.onChanged(() => {
        doScan()
      })

      // Drive Sentinel: Auto-detect drive connection/disconnection
      const unsubDrives = api.taskTracker.onDrivesChanged?.((data: any) => {
        if (data?.driveDetails && data.driveDetails.length > 0) {
          playSuccess()
          for (const d of data.driveDetails) {
            const rootLabel = d.driveRoot ? d.driveRoot.replace(/[\\/]/g, '') : 'External Drive'
            const sCount = d.safarCount || 0
            showToast({
              title: `Drive ${rootLabel} Connected`,
              message: sCount > 0 
                ? `Drive ${rootLabel} connected — ${sCount} Safar${sCount > 1 ? 's' : ''} found.`
                : `Drive ${rootLabel} connected. Synchronizing workspace...`,
              type: 'info'
            })
          }
        } else if (data?.newlyConnected && data.newlyConnected.length > 0) {
          playSuccess()
          showToast({
            title: 'Drive Connected',
            message: `External drive detected (${data.newlyConnected.join(', ')}). Synchronizing automatically...`,
            type: 'info'
          })
        }
        if (data?.disconnected && data.disconnected.length > 0) {
          showToast({
            title: 'Drive Disconnected',
            message: `Drive ${data.disconnected.join(', ').replace(/[\\/]/g, '')} disconnected.`,
            type: 'warn'
          })
        }
        // Background silent refresh and scan
        loadDrives().then(loaded => {
          refreshDriveSpaces(loaded)
          doScan(false)
        })
      })

      return () => {
        if (unsub) unsub()
        if (unsubDrives) unsubDrives()
        api.taskTracker?.stopWatch?.()
      }
    }
    return undefined
  }, [])

  // ── Navigate to Settings ──
  const handleOpenSettings = () => {
    localStorage.setItem('ot_settings_open_tab', 'trackerDrives')
    if ((window as any).navigateToPage) {
      (window as any).navigateToPage('settings')
    } else {
      window.dispatchEvent(new CustomEvent('navigate-to-page', { detail: 'settings' }))
    }
  }

  // ── Browse Directory Pickers ──
  const handleSelectWorkingFolder = async () => {
    if (!api?.dialog?.openFolder) return
    playTick()
    const folder = await api.dialog.openFolder({ title: 'Select Working / Safar Directory' })
    if (!folder) return

    setWorkingPath(folder)
    localStorage.setItem('ot_tracker_working_path', folder)

    const rootMatch = folder.match(/^[A-Za-z]:[\\/]/)
    const root = rootMatch ? rootMatch[0].toUpperCase() : (folder.includes(':') ? folder.slice(0, 3) : 'C:\\')
    const folderName = folder.split(/[\\/]/).filter(Boolean).pop() || folder
    const parentDir = folder.replace(/[\\/][^\\/]+$/, '') || root

    const newWs: DriveWorkspaceConfig = {
      id: `drive-manual-${Date.now()}`,
      driveRoot: root,
      enabled: true,
      inProcessPath: folder,
      toUploadPath: `${parentDir}\\To Upload`,
      toDeletePath: `${parentDir}\\To Delete`,
      pendingPath: `${parentDir}\\Pending`,
      label: folderName
    }

    const updated = [newWs, ...drives.filter(d => d.inProcessPath !== folder)]
    setDrives(updated)
    localStorage.setItem('ot_tracker_drives', JSON.stringify(updated))
    try {
      const norm = root.toUpperCase().replace(/[\\/]/g, '')
      const remRaw = localStorage.getItem('ot_removed_tracker_drives')
      if (remRaw) {
        const remList: string[] = JSON.parse(remRaw).filter((d: string) => d.toUpperCase().replace(/[\\/]/g, '') !== norm)
        localStorage.setItem('ot_removed_tracker_drives', JSON.stringify(remList))
      }
    } catch {}
    if (api?.settings?.setAndSave) {
      await api.settings.setAndSave('task_tracker_drives', updated)
    }

    playSuccess()
    showToast({
      title: 'Working Directory Added',
      message: `Tracking ${folderName}. Synchronizing Safars...`,
      type: 'success'
    })

    await doScan(true)
  }

  const handleRemoveDriveWorkspace = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    const target = drives.find(d => d.id === id)
    if (!target) return
    if (!window.confirm(`Remove workspace ${target.label || target.driveRoot} from tracking?`)) return
    const updated = drives.filter(d => d.id !== id)
    setDrives(updated)
    localStorage.setItem('ot_tracker_drives', JSON.stringify(updated))
    if (api?.settings?.setAndSave) {
      await api.settings.setAndSave('task_tracker_drives', updated)
    }
    if (target.driveRoot) {
      try {
        const norm = target.driveRoot.toUpperCase().replace(/[\\/]/g, '')
        const remRaw = localStorage.getItem('ot_removed_tracker_drives')
        const remList: string[] = remRaw ? JSON.parse(remRaw) : []
        if (!remList.includes(norm)) {
          remList.push(norm)
          localStorage.setItem('ot_removed_tracker_drives', JSON.stringify(remList))
        }
        if (api?.taskTracker?.removeDriveRecords) {
          await api.taskTracker.removeDriveRecords(target.driveRoot)
        }
      } catch {}
    }
    if (selectedDrive === target.driveRoot) {
      setSelectedDrive('all')
    }
    playTick()
    showToast({ title: 'Workspace Removed', message: `Removed ${target.label || target.driveRoot}`, type: 'info' })
    await doScan(true)
  }

  const handleBrowse = async (target: 'working' | 'upload' | 'delete') => {
    if (!api?.dialog?.openFolder) return
    const p = await api.dialog.openFolder()
    if (!p) return
    if (target === 'working') setWorkingPath(p)
    else if (target === 'upload') setToUploadPath(p)
    else if (target === 'delete') setToDeletePath(p)
  }

  const handleOpenFolder = async (folderPath?: string, isConnected = true) => {
    if (!folderPath || !api?.taskTracker) return
    playTick()
    if (!isConnected) {
      showToast({ message: 'Drive is currently offline or disconnected. Task history remains saved.', type: 'warning' })
      return
    }
    const res = await api.taskTracker.openPath(folderPath)
    if (res && res.error) {
      showToast({ message: res.error, type: 'error' })
    }
  }

  const handleOpenPrproj = async (prprojPath?: string, isConnected = true) => {
    if (!prprojPath || !api?.taskTracker) return
    playTick()
    if (!isConnected) {
      showToast({ message: 'Project is on an offline drive. Task details remain saved in DB.', type: 'warning' })
      return
    }
    const res = await api.taskTracker.openPath(prprojPath)
    if (res && res.error) {
      showToast({ message: res.error, type: 'error' })
    }
  }

  // ── 1-Click Premiere Project Generator (Single Mode for Date Folder) ──
  const handleGenerateSingleProject = async (task: TrackerTaskItem, safarCurrentPath?: string) => {
    const taskKey = `${task.safarName}-${task.dateFolder}`
    if (generatingTasks[taskKey]) return

    let targetFolder = task.workingPath
    if (!targetFolder && safarCurrentPath) {
      targetFolder = `${safarCurrentPath}\\${task.dateFolder}`
    }
    if (!targetFolder) {
      showToast({
        title: 'Working Folder Missing',
        message: `Could not locate working folder path for ${task.dateFolder}.`,
        type: 'warning'
      })
      return
    }

    if (!api?.prproj?.generate) {
      showToast({
        title: 'Generator Unavailable',
        message: 'Premiere Pro project generator service is not available.',
        type: 'error'
      })
      return
    }

    playTick()
    setGeneratingTasks(prev => ({ ...prev, [taskKey]: true }))
    showToast({
      title: 'Creating Premiere Project',
      message: `Generating .prproj & .xml sequence for ${task.dateFolder} (Single Mode)...`,
      type: 'info'
    })

    try {
      const res = await api.prproj.generate({
        parentFolder: targetFolder,
        mode: 'single',
        includeSubSubfolders: true,
        ignoreOutputFolders: true,
        overwrite: false
      })

      if (res && res.success) {
        playSuccess()
        showToast({
          title: 'Project Ready!',
          message: `Generated Premiere Pro project and timeline sequence for ${task.dateFolder}.`,
          type: 'success'
        })
        setSelectedTasks({})
        setSelectedSafars([])
        await doScan()
      } else {
        showToast({
          title: 'Project Creation Failed',
          message: res?.error || 'Unknown generation error.',
          type: 'error'
        })
      }
    } catch (err: any) {
      showToast({
        title: 'Project Generation Error',
        message: err.message || String(err),
        type: 'error'
      })
    } finally {
      setGeneratingTasks(prev => {
        const next = { ...prev }
        delete next[taskKey]
        return next
      })
    }
  }

  // ── 1-Click Safar Batch Project Generator (Master Data Mode) ──
  const handleGenerateSafarProjects = async (safar: SafarGroupItem) => {
    if (generatingSafars[safar.safarName]) return
    if (!safar.currentPath) {
      showToast({
        title: 'Safar Folder Missing',
        message: `Could not find base folder path for ${safar.safarName}.`,
        type: 'warning'
      })
      return
    }

    if (!api?.prproj?.generate) {
      showToast({
        title: 'Generator Unavailable',
        message: 'Premiere Pro project generator service is not available.',
        type: 'error'
      })
      return
    }

    playTick()
    setGeneratingSafars(prev => ({ ...prev, [safar.safarName]: true }))
    showToast({
      title: 'Generating Safar Projects',
      message: `Batch generating project files for all date subfolders in ${safar.safarName} (Master Data Mode)...`,
      type: 'info'
    })

    try {
      const res = await api.prproj.generate({
        parentFolder: safar.currentPath,
        mode: 'master',
        includeSubSubfolders: true,
        ignoreOutputFolders: true,
        overwrite: false
      })

      if (res && res.success) {
        playSuccess()
        const count = res.createdCount || res.created?.length || 0
        const skipped = res.skippedCount || res.skipped?.length || 0
        showToast({
          title: 'Safar Projects Ready!',
          message: `Created ${count} project file(s) across ${safar.safarName}${skipped > 0 ? ` (${skipped} already existed)` : ''}.`,
          type: 'success'
        })
        setSelectedTasks({})
        setSelectedSafars([])
        await doScan()
      } else {
        showToast({
          title: 'Batch Generation Failed',
          message: res?.error || 'Unknown error occurred.',
          type: 'error'
        })
      }
    } catch (err: any) {
      showToast({
        title: 'Batch Generation Error',
        message: err.message || String(err),
        type: 'error'
      })
    } finally {
      setGeneratingSafars(prev => {
        const next = { ...prev }
        delete next[safar.safarName]
        return next
      })
    }
  }

  // ── Navigate to PrprojGenerator with safar folder pre-loaded ──
  const handleNavigateToPrproj = (safar: SafarGroupItem) => {
    if (!safar.currentPath) {
      showToast({
        title: 'Safar Folder Missing',
        message: `No folder path found for ${safar.safarName}.`,
        type: 'warning'
      })
      return
    }
    playTick()
    // Store the folder path so PrprojGenerator can pick it up
    localStorage.setItem('ot_prproj_preload_folder', safar.currentPath)
    // Navigate to PrprojGenerator page
    if ((window as any).navigateToPage) {
      ;(window as any).navigateToPage('prprojGenerator')
    } else {
      window.dispatchEvent(new CustomEvent('navigate-to-page', { detail: 'prprojGenerator' }))
    }
    // Also fire the preload event in case the page is already mounted
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('prproj-preload-folder', { detail: safar.currentPath }))
    }, 150)
    showToast({
      title: 'Opening Premiere Generator',
      message: `Loading ${safar.safarName} into the project generator...`,
      type: 'info'
    })
  }

  // ── Date Click Handler: Open if exists, else Generate Single Project ──
  const handleDateClick = (task: TrackerTaskItem, safarCurrentPath?: string) => {
    if (task.prprojPath) {
      handleOpenPrproj(task.prprojPath, task.isDriveConnected !== false)
    } else {
      handleGenerateSingleProject(task, safarCurrentPath)
    }
  }

  const handleOpenInspect = async (task: TrackerTaskItem) => {
    playTick()
    setInspectTask(task)
    let initialComment = task.notes || ''
    try {
      const storedNotes = JSON.parse(localStorage.getItem('ot_task_notes') || '{}')
      const key = `${task.safarName}::${task.dateFolder}`
      if (storedNotes[key]) initialComment = storedNotes[key]
    } catch {}
    setInspectTaskComment(initialComment)
    if (api?.taskTracker) {
      try {
        const logs = await api.taskTracker.getHistory({
          safarName: task.safarName,
          dateFolder: task.dateFolder
        })
        setHistoryLogs(logs || [])
      } catch {
        setHistoryLogs([])
      }
    }
  }

  const handleSaveTaskComment = () => {
    if (!inspectTask) return
    const key = `${inspectTask.safarName}::${inspectTask.dateFolder}`
    const cleanComment = inspectTaskComment.trim()
    try {
      const stored = JSON.parse(localStorage.getItem('ot_task_notes') || '{}')
      if (cleanComment) {
        stored[key] = cleanComment
      } else {
        delete stored[key]
      }
      localStorage.setItem('ot_task_notes', JSON.stringify(stored))
    } catch {}

    setInspectTask(prev => prev ? { ...prev, notes: cleanComment } : null)
    setSafars(prevSafars => {
      return prevSafars.map(s => {
        if (s.safarName !== inspectTask.safarName) return s
        return {
          ...s,
          tasks: (s.tasks || []).map(t => {
            if (t.dateFolder !== inspectTask.dateFolder) return t
            return { ...t, notes: cleanComment }
          })
        }
      })
    })

    playSuccess()
    showToast({
      title: 'Comment Saved',
      message: `Comment updated for ${inspectTask.dateFolder}.`,
      type: 'success'
    })
  }

  // ── 1-Click Executive WhatsApp Formatter ──
  const handleCopyWhatsApp = (safar: SafarGroupItem) => {
    playSuccess()
    const sentSet = new Set(loadSentDatesForSafar(safar.safarName))
    const includedTasks = (safar.tasks || []).filter(t => {
      const isUp = t.status === 'uploaded' || t.status === 'submitted'
      return !(isUp && sentSet.has(t.dateFolder))
    })
    const excludedTasks = (safar.tasks || []).filter(t => {
      const isUp = t.status === 'uploaded' || t.status === 'submitted'
      return isUp && sentSet.has(t.dateFolder)
    })

    const mode = eventViewMode[safar.safarName] || 'total'
    const text = formatExecutiveSafarText({
      safar: safar as any,
      includedTasks: includedTasks as any,
      excludedTasks: excludedTasks as any,
      countMode: mode
    })

    navigator.clipboard.writeText(text)
    const newlySent = includedTasks
      .filter(t => t.status === 'uploaded' || t.status === 'submitted')
      .map(t => t.dateFolder)
    if (newlySent.length > 0) {
      saveSentDatesForSafar(safar.safarName, [...sentSet, ...newlySent])
    }

    showToast({
      title: 'Executive Briefing Copied!',
      message: `Formatted ${mode === 'total' ? 'Total' : 'Date-Wise'} briefing for "${safar.safarName}" copied (${includedTasks.length} included${excludedTasks.length > 0 ? `, ${excludedTasks.length} old sent omitted` : ''}).`,
      type: 'success'
    })
  }

  // ── Remove Date Folder from Task Tracker and AnyShare ──
  const handleRemoveTask = async (safarName: string, dateFolder: string) => {
    if (!window.confirm(`Exclude date folder "${dateFolder}" from ${safarName}?\nIt will be removed from local tracking and excluded from the AnyShare website companion.`)) {
      return
    }
    try {
      const res = await api?.taskTracker?.removeTask?.(safarName, dateFolder)
      if (res?.success) {
        playSuccess()
        showToast({
          title: 'Folder Removed',
          message: `Excluded "${dateFolder}" from task tracker and website companion.`,
          type: 'success'
        })
        doScan(true)
      } else {
        showToast({ title: 'Error', message: res?.error || 'Failed to remove', type: 'error' })
      }
    } catch (err: any) {
      showToast({ title: 'Error', message: err.message, type: 'error' })
    }
  }

  // ── Reset Non-Submitted Items and Clean Rescan ──
  const handleResetAndCleanRescan = async () => {
    if (!window.confirm('Reset tracker state and perform a clean rescan?\nStale non-submitted records will be purged so only folders currently on disk are shown.')) {
      return
    }
    setLoading(true)
    try {
      const currentDrives = drives.length > 0 ? drives : await loadDrives()
      const res = await api?.taskTracker?.resetAndRescan?.({ workspaces: currentDrives })
      if (res?.success) {
        playSuccess()
        showToast({
          title: 'Clean Rescan Complete',
          message: 'Stale records purged. Only physically present folders and submitted deliverables are loaded.',
          type: 'success'
        })
        if (res.data) {
          const freshSafars = (res.data.safars || []).filter((s: SafarGroupItem) => !isJunkOrContainerSafar(s.safarName))
          const freshTasks = (res.data.tasks || []).filter((t: TrackerTaskItem) => !isJunkOrContainerSafar(t.safarName))
          setSafars(freshSafars)
          setTasks(freshTasks)
          const websiteSafars = (res.data.websiteSafars || freshSafars)
            .filter((s: SafarGroupItem) => !removedSafarNames.includes(s.safarName) && !isJunkOrContainerSafar(s.safarName))
            .map((s: SafarGroupItem) => ({ ...s, isArchived: archivedSafarNames.includes(s.safarName) }))
          const websiteTasks = (res.data.websiteTasks || freshTasks)
            .filter((task: TrackerTaskItem) => !removedSafarNames.includes(task.safarName) && !isJunkOrContainerSafar(task.safarName))
          anyShareRealtimeService.syncSafarTrackerSnapshot(websiteSafars, websiteTasks, true)

        } else {
          doScan(true)
        }
      } else {
        showToast({ title: 'Error', message: res?.error || 'Reset failed', type: 'error' })
      }
    } catch (err: any) {
      showToast({ title: 'Error', message: err.message, type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  // ── Manually Add Date Folder ──
  const handleAddDateFolder = async (safarName: string) => {
    const dateFolder = window.prompt(`Enter Date / Session folder name to track for "${safarName}" (e.g. 1448-03-14 _01M):`)
    if (!dateFolder || !dateFolder.trim()) return
    const cleanFolder = dateFolder.trim()
    const comment = window.prompt(`Optional: Enter comment or notes for "${cleanFolder}" (or leave blank):`)
    try {
      const res = await api?.taskTracker?.addDateFolder?.({ safarName, dateFolder: cleanFolder })
      if (res?.success) {
        if (comment && comment.trim()) {
          try {
            const stored = JSON.parse(localStorage.getItem('ot_task_notes') || '{}')
            stored[`${safarName}::${cleanFolder}`] = comment.trim()
            localStorage.setItem('ot_task_notes', JSON.stringify(stored))
          } catch {}
        }
        playSuccess()
        showToast({
          title: 'Folder Added',
          message: `Added "${cleanFolder}" to ${safarName}.`,
          type: 'success'
        })
        doScan(true)
      } else {
        showToast({ title: 'Error', message: res?.error || 'Failed to add', type: 'error' })
      }
    } catch (err: any) {
      showToast({ title: 'Error', message: err.message, type: 'error' })
    }
  }

  // ── Safar Directory Mover Handler ──
  const handleMoveSafar = async (targetFolder: 'in_process' | 'to_upload' | 'to_delete' | 'pending') => {
    if (!moveModalSafar) return
    setIsMoving(true)
    try {
      const res = await api?.taskTracker?.moveSafar({
        safarName: moveModalSafar.safarName,
        currentPath: moveModalSafar.currentPath,
        targetFolder,
        workspaces: drives
      })
      if (res && res.success) {
        playSuccess()
        showToast({
          title: 'Safar Moved Successfully',
          message: `Moved "${moveModalSafar.safarName}" to ${targetFolder.replace('_', ' ').toUpperCase()}`,
          type: 'success'
        })
        setMoveModalSafar(null)
        await doScan(false)
      } else {
        playTick()
        showToast({
          title: 'Move Failed',
          message: res?.error || 'Could not move folder.',
          type: 'error'
        })
      }
    } catch (err: any) {
      showToast({
        title: 'Error Moving Safar',
        message: err.message,
        type: 'error'
      })
    } finally {
      setIsMoving(false)
    }
  }

  const publishSafarChanges = (archivedNames: string[], removedNames: string[]) => {
    const removed = new Set(removedNames)
    anyShareRealtimeService.syncSafarTrackerSnapshot(
      safars.filter(safar => !removed.has(safar.safarName)).map(safar => ({
        ...safar,
        isArchived: archivedNames.includes(safar.safarName)
      })),
      tasks.filter(task => !removed.has(task.safarName)),
      true
    )
  }

  const handleToggleSafarArchive = (safar: SafarGroupItem) => {
    const isArchived = archivedSafarNames.includes(safar.safarName)
    const next = isArchived
      ? archivedSafarNames.filter(name => name !== safar.safarName)
      : [...archivedSafarNames, safar.safarName]
    setArchivedSafarNames(next)
    localStorage.setItem(archivedSafarStorageKey, JSON.stringify(next))
    setSafarStatusFilter(isArchived ? 'all' : 'archived')
    publishSafarChanges(next, removedSafarNames)
    showToast({
      title: isArchived ? 'Safar Restored' : 'Safar Archived',
      message: isArchived ? `Restored ${safar.safarName} to active Safars.` : `${safar.safarName} is now in the Archived Safars view. Its folder and task history are unchanged.`,
      type: 'success'
    })
  }

  const handleRemoveSafar = async (safar: SafarGroupItem, deleteFolder: boolean) => {
    setIsDeletingSafar(true)
    try {
      const result = deleteFolder
        ? await api?.taskTracker?.deleteSafarDirectory({ safarName: safar.safarName, currentPath: safar.currentPath, workspaces: drives })
        : await api?.taskTracker?.removeSafarRecords(safar.safarName)
      if (!result?.success) {
        showToast({ title: deleteFolder ? 'Safar Delete Failed' : 'Could Not Remove Safar', message: result?.error || 'The requested action could not be completed.', type: 'error' })
        return
      }
      const nextRemoved = [...new Set([...removedSafarNames, safar.safarName])]
      const nextArchived = archivedSafarNames.filter(name => name !== safar.safarName)
      setRemovedSafarNames(nextRemoved)
      setArchivedSafarNames(nextArchived)
      localStorage.setItem(removedSafarStorageKey, JSON.stringify(nextRemoved))
      localStorage.setItem(archivedSafarStorageKey, JSON.stringify(nextArchived))
      setSelectedSafars(selected => selected.filter(name => name !== safar.safarName))
      setDeleteSafarConfirm(null)
      setSafarStatusFilter('all')
      publishSafarChanges(nextArchived, nextRemoved)
      void doScan(true)
      showToast({
        title: deleteFolder ? 'Safar Folder Deleted' : 'Safar Removed from Task Manager',
        message: deleteFolder ? `${safar.safarName} and its tracker records were permanently deleted.` : `${safar.safarName} and its saved tracker records were removed. The Safar folder and its files remain on disk.`,
        type: 'success'
      })
    } catch (error: any) {
      showToast({ title: 'Safar Action Failed', message: error?.message || String(error), type: 'error' })
    } finally {
      setIsDeletingSafar(false)
    }
  }

  const handleRestoreRemovedSafar = (safarName: string) => {
    const next = removedSafarNames.filter(name => name !== safarName)
    setRemovedSafarNames(next)
    localStorage.setItem(removedSafarStorageKey, JSON.stringify(next))
    setSafarStatusFilter('all')
    void doScan(true)
  }

  // ── 1-Click Excel Export ──
  const handleExportExcel = async () => {
    if (!api?.taskTracker) return
    playTick()
    try {
      const res = await api.taskTracker.exportExcel({ safars, tasks })
      if (res?.success && res.filePath) {
        playSuccess()
        showToast({
          title: 'Excel Manifest Exported!',
          message: `Saved to: ${res.filePath}`,
          type: 'success'
        })
      }
    } catch (err: any) {
      showToast({ title: 'Export Failed', message: err.message || String(err), type: 'warning' })
    }
  }

  // ── Multi-Safar Selection & Manual / Auto Status Overrides ──
  const toggleSelectSafar = (name: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setSelectedSafars(prev =>
      prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]
    )
  }

  const selectedTaskKeysList = useMemo(() => {
    return Object.entries(selectedTasks)
      .filter(([_, sel]) => Boolean(sel))
      .map(([key]) => {
        const [safarName, dateFolder] = key.split('::')
        return { safarName, dateFolder }
      })
  }, [selectedTasks])

  const toggleTaskSelection = (safarName: string, dateFolder: string, e?: React.MouseEvent | React.ChangeEvent) => {
    if (e && 'stopPropagation' in e) e.stopPropagation()
    const key = `${safarName}::${dateFolder}`
    const isShift = (e as React.MouseEvent)?.shiftKey

    if (isShift && lastSelectedTaskRef.current && lastSelectedTaskRef.current.startsWith(`${safarName}::`)) {
      const safar = safars.find(s => s.safarName === safarName)
      if (safar) {
        const taskList = safar.filteredTasks || safar.tasks || []
        const keys = taskList.map(t => `${safarName}::${t.dateFolder}`)
        const idxA = keys.indexOf(lastSelectedTaskRef.current)
        const idxB = keys.indexOf(key)
        if (idxA !== -1 && idxB !== -1) {
          const start = Math.min(idxA, idxB)
          const end = Math.max(idxA, idxB)
          setSelectedTasks(prev => {
            const next = { ...prev }
            for (let i = start; i <= end; i++) {
              next[keys[i]] = true
            }
            return next
          })
          lastSelectedTaskRef.current = key
          return
        }
      }
    }

    lastSelectedTaskRef.current = key
    setSelectedTasks(prev => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  const toggleAllTasksInSafar = (safar: SafarGroupItem, e?: React.MouseEvent | React.ChangeEvent) => {
    if (e && 'stopPropagation' in e) e.stopPropagation()
    const tasks = safar.filteredTasks || safar.tasks || []
    const allSelected = tasks.length > 0 && tasks.every(t => Boolean(selectedTasks[`${safar.safarName}::${t.dateFolder}`]))
    setSelectedTasks(prev => {
      const next = { ...prev }
      for (const t of tasks) {
        const key = `${safar.safarName}::${t.dateFolder}`
        if (allSelected) {
          delete next[key]
        } else {
          next[key] = true
        }
      }
      return next
    })
  }

  const isSafarAllTasksSelected = (safar: SafarGroupItem) => {
    const tasks = safar.filteredTasks || safar.tasks || []
    return tasks.length > 0 && tasks.every(t => Boolean(selectedTasks[`${safar.safarName}::${t.dateFolder}`]))
  }

  const isSafarSomeTasksSelected = (safar: SafarGroupItem) => {
    const tasks = safar.filteredTasks || safar.tasks || []
    return tasks.some(t => Boolean(selectedTasks[`${safar.safarName}::${t.dateFolder}`]))
  }

  const handleClearSelection = () => {
    setSelectedSafars([])
    setSelectedTasks({})
  }

  const handleSetManualStatus = async (
    target: { safarNames?: string[]; taskKeys?: { safarName: string; dateFolder: string }[] },
    status: 'uploaded' | 'submitted' | 'auto'
  ) => {
    if (!api?.taskTracker?.setManualStatus) return
    playTick()
    setLoading(true)
    try {
      const res = await api.taskTracker.setManualStatus({
        ...target,
        status
      })
      if (res?.success !== false) {
        playSuccess()
        const statusLabels: Record<string, string> = {
          uploaded: 'Uploaded',
          submitted: 'Submitted to AlJamea',
          auto: 'Auto file tracking'
        }
        const targetLabel = target.safarNames?.length
          ? `${target.safarNames.length} Safar${target.safarNames.length > 1 ? 's' : ''}`
          : target.taskKeys?.length
          ? `${target.taskKeys.length} deliverable${target.taskKeys.length > 1 ? 's' : ''}`
          : 'Deliverables'

        showToast({
          title: status === 'auto' ? 'Reset to Auto Tracking' : 'Status Updated',
          message: `Marked ${targetLabel} as ${statusLabels[status] || status}.`,
          type: 'success'
        })
        setSelectedTasks({})
        setSelectedSafars([])
        await doScan()
      } else {
        showToast({ title: 'Update Failed', message: res?.error || 'Could not update status', type: 'error' })
      }
    } catch (err: any) {
      showToast({ title: 'Error', message: err.message || String(err), type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  // ── Drive-Filtered Scope ──
  const driveFilteredSafars = useMemo(() => {
    if (selectedDrive === 'all') return safars
    const normSelected = normalizeDrive(selectedDrive)
    return safars.filter(s => normalizeDrive(s.currentDrive) === normSelected)
  }, [safars, selectedDrive])

  const driveFilteredTasks = useMemo(() => {
    if (selectedDrive === 'all') return tasks
    const normSelected = normalizeDrive(selectedDrive)
    return tasks.filter(t => normalizeDrive(t.currentDrive) === normSelected)
  }, [tasks, selectedDrive])

  // ── Global KPI Counts ──
  const kpis = useMemo(() => {
    let pending = 0
    let editing = 0
    let review = 0
    let uploadPending = 0
    let uploaded = 0
    let submitted = 0

    for (const t of driveFilteredTasks) {
      if (t.status === 'editing_pending') pending++
      else if (t.status === 'editing') editing++
      else if (t.status === 'review') review++
      else if (t.status === 'upload_pending') uploadPending++
      else if (t.status === 'uploaded') uploaded++
      else if (t.status === 'submitted') submitted++
    }

    const safarsDone = driveFilteredSafars.filter(s => s.isSafarDone).length
    const deliveredCount = uploaded + submitted
    const deliveryPct = driveFilteredTasks.length > 0 ? Math.min(100, Math.round((deliveredCount / driveFilteredTasks.length) * 100)) : 0
    const inProductionCount = pending + editing + review

    return {
      totalSafars: driveFilteredSafars.length,
      totalDays: driveFilteredTasks.length,
      pending,
      editing,
      review,
      uploadPending,
      uploaded,
      submitted,
      safarsDone,
      deliveredCount,
      deliveryPct,
      inProductionCount
    }
  }, [driveFilteredSafars, driveFilteredTasks])

  // ── Safar-Level Status Buckets (Issue 3) ──
  const safarStatusBuckets = useMemo(() => {
    let safarPending = 0    // ALL tasks are editing_pending
    let inProcess = 0       // At least one task is editing or review
    let toDelete = 0        // ALL tasks are submitted (given to Jamea)
    let toUpload = 0        // ALL tasks are upload_pending or uploaded

    for (const s of driveFilteredSafars) {
      const statuses = (s.tasks || []).map(t => t.status)
      if (statuses.length === 0) continue

      const allPending = statuses.every(st => st === 'editing_pending')
      const anyEditing = statuses.some(st => st === 'editing' || st === 'review')
      const allSubmitted = statuses.every(st => st === 'submitted')
      const allUploadReady = statuses.every(st => st === 'upload_pending' || st === 'uploaded')

      if (allSubmitted) toDelete++
      else if (allUploadReady) toUpload++
      else if (anyEditing) inProcess++
      else if (allPending) safarPending++
    }

    return { safarPending, inProcess, toDelete, toUpload }
  }, [driveFilteredSafars])

  // ── One-Click Quick Filter Counts ──
  const quickFilterCounts = useMemo(() => {
    const archivedNames = new Set(archivedSafarNames)
    const removedNames = new Set(removedSafarNames)
    const active = driveFilteredSafars.filter(s => !archivedNames.has(s.safarName) && !removedNames.has(s.safarName))
    const all = active.length
    const missingPrproj = active.filter(s => (s.tasks || []).some(t => !t.prprojPath)).length
    const inProcess = active.filter(s => (s.tasks || []).some(t => t.status === 'editing' || t.status === 'review' || t.status === 'editing_pending')).length
    const toUpload = active.filter(s => (s.tasks || []).some(t => t.status === 'upload_pending' || (t.renderedAt && !t.uploadedAt && !t.submittedAt))).length
    const offlineDrives = active.filter(s => s.isDriveConnected === false || s.isPathExists === false).length
    return { all, missingPrproj, inProcess, toUpload, offlineDrives }
  }, [driveFilteredSafars, archivedSafarNames, removedSafarNames])

  // ── Filtered Safars & Tasks (Search & Status, with Safar-level filter) ──
  const filteredSafars = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    const archivedNames = new Set(archivedSafarNames)
    const removedNames = new Set(removedSafarNames)

    return driveFilteredSafars
      .filter(s => safarStatusFilter === 'archived'
        ? archivedNames.has(s.safarName)
        : !archivedNames.has(s.safarName) && !removedNames.has(s.safarName))
      .filter(s => {
        if (quickFilter === 'missing_prproj') return (s.tasks || []).some(t => !t.prprojPath)
        if (quickFilter === 'in_process') return (s.tasks || []).some(t => t.status === 'editing' || t.status === 'review' || t.status === 'editing_pending')
        if (quickFilter === 'to_upload') return (s.tasks || []).some(t => t.status === 'upload_pending' || (t.renderedAt && !t.uploadedAt && !t.submittedAt))
        if (quickFilter === 'offline_drives') return s.isDriveConnected === false || s.isPathExists === false
        return true
      }) /*
      })
        ? archivedNames.has(s.safarName)
        : !archivedNames.has(s.safarName) && !removedNames.has(s.safarName))
      */ .map(s => {
        const tasksList = s.tasks || []
        const matchingTasks = tasksList.filter(t => {
          const matchQuick =
            quickFilter === 'missing_prproj' ? !t.prprojPath :
            quickFilter === 'in_process' ? (t.status === 'editing' || t.status === 'review' || t.status === 'editing_pending') :
            quickFilter === 'to_upload' ? (t.status === 'upload_pending' || (t.renderedAt && !t.uploadedAt && !t.submittedAt)) :
            true
          const matchStatus = statusFilter === 'all' || t.status === statusFilter
          const matchSearch =
            !q ||
            t.dateFolder.toLowerCase().includes(q) ||
            s.safarName.toLowerCase().includes(q) ||
            (s.city || '').toLowerCase().includes(q)
          return matchQuick && matchStatus && matchSearch
        })

        const matchSafarSearch = !q || s.safarName.toLowerCase().includes(q) || (s.city || '').toLowerCase().includes(q)

        // Compute Safar-level bucket for safarStatusFilter
        const statuses = tasksList.map(t => t.status)
        let safarBucket: string = archivedNames.has(s.safarName) ? 'archived' : 'safar_pending'
        if (!archivedNames.has(s.safarName) && statuses.length > 0) {
          const allSubmitted = statuses.every(st => st === 'submitted')
          const allUploadReady = statuses.every(st => st === 'upload_pending' || st === 'uploaded')
          const anyEditing = statuses.some(st => st === 'editing' || st === 'review')
          if (allSubmitted) safarBucket = 'to_delete'
          else if (allUploadReady) safarBucket = 'to_upload'
          else if (anyEditing) safarBucket = 'in_process'
        }

        const matchSafarStatus = safarStatusFilter === 'all' || safarBucket === safarStatusFilter

        return {
          ...s,
          filteredTasks: (statusFilter === 'all' && quickFilter === 'all' && !q) ? tasksList : matchingTasks,
          shouldShow: matchSafarStatus && (matchingTasks.length > 0 || (matchSafarSearch && statusFilter === 'all' && quickFilter === 'all'))
        }
      })
      .filter(s => s.shouldShow)
  }, [driveFilteredSafars, searchQuery, statusFilter, safarStatusFilter, quickFilter, archivedSafarNames, removedSafarNames])




  const formatBytes = (bytes = 0) => {
    if (bytes === 0) return '0 MB'
    const mb = bytes / (1024 * 1024)
    if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
    return `${mb.toFixed(0)} MB`
  }

  const formatTimestamp = (ts?: number) => {
    if (!ts) return null
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  const toggleCollapse = (name: string) => {
    setCollapsedSafars(prev => ({ ...prev, [name]: !prev[name] }))
  }

  // Handle direct navigation to a specific Safar from Sidebar dropdown
  useEffect(() => {
    const handleSelectSafar = (e: any) => {
      const name = e.detail?.safarName
      if (name) {
        setCollapsedSafars(prev => ({ ...prev, [name]: false }))
        setTimeout(() => {
          safarCardRefs.current[name]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }, 150)
      }
    }
    window.addEventListener('ot-select-safar', handleSelectSafar)
    return () => window.removeEventListener('ot-select-safar', handleSelectSafar)
  }, [])

  // Auto-Sync Background Cron
  useEffect(() => {
    if (autoSyncMinutes <= 0) return
    const timer = setInterval(() => {
      doScan(false)
      setLastSyncedTime(Date.now())
    }, autoSyncMinutes * 60 * 1000)
    return () => clearInterval(timer)
  }, [autoSyncMinutes, drives])

  // Real-time synchronization from Premiere Pro CEP Extension timeline export
  useEffect(() => {
    if (!api?.taskTracker?.onExtensionTaskUpdate) return
    const unbind = api.taskTracker.onExtensionTaskUpdate((payload: any) => {
      if (payload?.safarName && payload?.dateFolder) {
        playSuccess()
        showToast({
          title: '🎬 Premiere Pro Sync',
          message: `${payload.dateFolder} marked as ${payload.status || 'upload_pending'} from Premiere Pro`,
          type: 'success'
        })
        handleSetManualStatus(
          { taskKeys: [{ safarName: payload.safarName, dateFolder: payload.dateFolder }] },
          (payload.status as any) || 'uploaded'
        )
      }
    })
    return () => unbind()
  }, [])

  // ── Keyboard Navigation Accelerators (/ for search, Up/Down for Safars, Space to expand/collapse) ──
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = (e.target as HTMLElement)?.tagName?.toUpperCase()
      const isInputActive = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable

      if (e.key === '/' && !isInputActive) {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      if (e.key === 'Escape') {
        if (document.activeElement === searchInputRef.current) {
          searchInputRef.current?.blur()
        }
        return
      }

      if (isInputActive) return
      if (filteredSafars.length === 0) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setFocusedSafarIndex(prev => {
          const next = prev < filteredSafars.length - 1 ? prev + 1 : 0
          const safar = filteredSafars[next]
          if (safar) safarCardRefs.current[safar.safarName]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          return next
        })
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setFocusedSafarIndex(prev => {
          const next = prev > 0 ? prev - 1 : filteredSafars.length - 1
          const safar = filteredSafars[next]
          if (safar) safarCardRefs.current[safar.safarName]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          return next
        })
      } else if (e.key === ' ') {
        if (focusedSafarIndex >= 0 && focusedSafarIndex < filteredSafars.length) {
          e.preventDefault()
          const safar = filteredSafars[focusedSafarIndex]
          if (safar) {
            playTick()
            setCollapsedSafars(prev => ({ ...prev, [safar.safarName]: !prev[safar.safarName] }))
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [filteredSafars, focusedSafarIndex, playTick])

  const isAllSelected = filteredSafars.length > 0 && filteredSafars.every(s => selectedSafars.includes(s.safarName))
  const handleToggleSelectAll = () => { isAllSelected ? setSelectedSafars([]) : setSelectedSafars(filteredSafars.map(s => s.safarName)) }

  const renderEmptyState = () => {
    if (searchQuery || quickFilter !== 'all' || statusFilter !== 'all' || safarStatusFilter !== 'all') {
      return (
        <div className="tracker-empty-card search-empty-state">
          <div className="tracker-empty-icon-wrap search-pulse">
            <PageIcon pageKey="search" size={40} color="var(--accent, #6366F1)" />
          </div>
          <h3 className="tracker-empty-title">No Matching Safars or Deliverables</h3>
          <p className="tracker-empty-sub">
            {searchQuery ? (
              <>No Safars match query &ldquo;<strong>{searchQuery}</strong>&rdquo; with current active filters.</>
            ) : (
              <>No Safars currently match the active <strong>{quickFilter !== 'all' ? quickFilter.replace('_', ' ') : statusFilter}</strong> filter.</>
            )}
          </p>
          <div className="tracker-empty-actions">
            <button
              className="btn-primary-action"
              onClick={() => {
                playTick()
                setSearchQuery('')
                setQuickFilter('all')
                setStatusFilter('all')
                setSafarStatusFilter('all')
              }}
            >
              <PageIcon pageKey="bolt" size={13} style={{ marginRight: 6 }} /> Reset Filters &amp; Clear Search
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="tracker-empty-card">
        <div className="tracker-empty-icon-wrap">
          <PageIcon pageKey="folder_open" size={44} color="var(--theme-accent, #6366F1)" />
        </div>
        <h3 className="tracker-empty-title">No Safars Discovered in Selected Workspaces</h3>
        <p className="tracker-empty-sub">
          Select your In Process or Safar working folder to automatically track date renders, projects, and deliverables.
        </p>
        <div className="tracker-empty-actions">
          <button className="btn-primary-action" onClick={handleSelectWorkingFolder}>
            <PageIcon pageKey="folder_open" size={14} style={{ marginRight: 6 }} /> Select Safar / Working Directory
          </button>
          <button className="btn-secondary-action" onClick={handleOpenSettings}>
            <PageIcon pageKey="settings" size={14} style={{ marginRight: 6 }} /> Manage Drives in Settings
          </button>
        </div>
      </div>
    )
  }

  const _legacyToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedSafars([])
    } else {
      setSelectedSafars(filteredSafars.map(s => s.safarName))
    }
  }

  return (
    <div className="tracker-page">
      {/* ── 1. Hero Header ── */}
      <div className="tracker-header anim-scale-in">
        <div className="tracker-header-left">
          <div className="tracker-hero-icon">
            <PageIcon pageKey="tracker" size={26} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
              <h1 className="tracker-header-title">Task & Production Tracker</h1>
            </div>
          </div>
        </div>

        <div className="tracker-header-actions">
          {/* View Switcher */}
          <div className="view-switcher-group">
            <button
              className={`view-switch-btn ${viewMode === 'safar' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('safar')
                playTick()
              }}
              title="Safar Group Accordions"
            >
              <PageIcon pageKey="folder" size={13} style={{ marginRight: 6 }} /> Safars
            </button>
            <button
              className={`view-switch-btn ${viewMode === 'pipeline' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('pipeline')
                playTick()
              }}
              title="Kanban Studio Board"
            >
              <PageIcon pageKey="stats" size={13} style={{ marginRight: 6 }} /> Pipeline
            </button>
            <button
              className={`view-switch-btn ${viewMode === 'table' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('table')
                playTick()
              }}
              title="Executive Data Table"
            >
              <PageIcon pageKey="table" size={13} style={{ marginRight: 6 }} /> Table
            </button>
          </div>

          <button className="btn-secondary-action" onClick={handleSelectWorkingFolder} title="Select or add a working folder">
            <PageIcon pageKey="folder_open" size={13} style={{ marginRight: 6 }} /> Add Working Folder
          </button>
          <button className="btn-secondary-action" onClick={handleExportExcel} title="Export full spreadsheet">
            <PageIcon pageKey="excelmerger" size={13} style={{ marginRight: 6 }} /> Export Excel
          </button>
          <button
            className="btn-secondary-action reset-clean-btn"
            onClick={handleResetAndCleanRescan}
            disabled={loading}
            title="Clean reset: Purge stale records and rescan disk. Only existing folders and submitted deliverables will be kept."
            style={{ borderColor: 'rgba(239, 68, 68, 0.35)', color: '#EF4444' }}
          >
            <PageIcon pageKey="cleaner" size={13} style={{ marginRight: 6 }} color="#EF4444" /> Reset & Rescan
          </button>
          <div
            className="tracker-autosync-pill"
            title={`Automatic background sync every ${autoSyncMinutes > 0 ? autoSyncMinutes + ' mins' : 'off'}. Click to adjust interval.`}
          >
            <span className={`autosync-dot ${autoSyncMinutes > 0 ? 'pulsing' : ''}`} />
            <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Auto-Sync:</span>
            <select
              className="tracker-autosync-select"
              value={autoSyncMinutes}
              onChange={(e) => {
                const val = Number(e.target.value)
                setAutoSyncMinutes(val)
                localStorage.setItem('ot_tracker_autosync_mins', String(val))
                showToast({
                  title: 'Auto-Sync Updated',
                  message: val > 0 ? `Background sync scheduled every ${val} minutes` : 'Auto-sync turned off',
                  type: 'info'
                })
              }}
            >
              <option value="0">Off</option>
              <option value="5">5m</option>
              <option value="15">15m</option>
              <option value="30">30m</option>
              <option value="60">1h</option>
            </select>
          </div>

          <button
            className="btn-primary-action"
            onClick={() => doScan(true)}
            disabled={loading}
          >
            <span className={loading ? 'spinning-icon' : ''}>
              <PageIcon pageKey="refresh" size={13} style={{ marginRight: 6 }} />
            </span>
            {loading ? 'Scanning...' : 'Rescan'}
          </button>
        </div>
      </div>

      {/* ── 2. Standard Production Views Toolbar & KPIs ── */}

      {/* Banner if no drives configured yet */}
      {drives.length === 0 && (
        <div className="tracker-no-drives-banner anim-fade-in">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ display: 'inline-flex' }}>
              <PageIcon pageKey="drive" size={24} />
            </span>
            <div>
              <strong style={{ color: '#0F172A', fontSize: '13px' }}>
                Multi-Drive Storage Workspace Not Configured
              </strong>
              <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748B' }}>
                Select your storage drive(s) in Settings. Standard folders (<code>In Process</code>, <code>To Upload</code>, <code>To Delete</code>) are linked automatically.
              </p>
            </div>
          </div>
          <button className="tracker-banner-setup-btn" onClick={handleOpenSettings}>
            <PageIcon pageKey="settings" size={13} style={{ marginRight: 6 }} /> Setup Drives in Settings
          </button>
        </div>
      )}

      {/* ── 3. KPI Metric Cards ── */}
      <div className="tracker-kpi-grid">
        <div
          className={`tracker-kpi-card kpi-total ${statusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Total Days</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="file_text" size={17} />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.totalDays}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-pending ${statusFilter === 'editing_pending' ? 'active' : ''}`}
          onClick={() => setStatusFilter('editing_pending')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Editing Pending</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="clock" size={17} color="#F59E0B" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.pending}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-editing ${statusFilter === 'editing' ? 'active' : ''}`}
          onClick={() => setStatusFilter('editing')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">In Progress</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="videotransfer" size={17} color="#60A5FA" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.editing}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-review ${statusFilter === 'review' ? 'active' : ''}`}
          onClick={() => setStatusFilter('review')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Review Stage</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="eye" size={17} color="#A78BFA" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.review}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-upload-pending ${statusFilter === 'upload_pending' ? 'active' : ''}`}
          onClick={() => setStatusFilter('upload_pending')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Upload Pending</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="globe" size={17} color="#22D3EE" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.uploadPending}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-uploaded ${statusFilter === 'uploaded' ? 'active' : ''}`}
          onClick={() => setStatusFilter('uploaded')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Uploaded</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="check_circle" size={17} color="#34D399" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.uploaded}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-submitted ${statusFilter === 'submitted' ? 'active' : ''}`}
          onClick={() => setStatusFilter('submitted')}
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">AlJamea Done</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="landmark" size={17} color="#10B981" />
            </span>
          </div>
          <span className="tracker-kpi-val">{kpis.submitted}</span>
        </div>

        <div className="tracker-kpi-card kpi-safars-done">
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Safars 100% Done</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="trophy" size={17} color="#F59E0B" />
            </span>
          </div>
          <span className="tracker-kpi-val">
            {kpis.safarsDone} / {kpis.totalSafars}
          </span>
        </div>
      </div>

      {/* ── 3.1 Safar-Level Status KPI Cards (Issue 3) ── */}
      <div className="tracker-safar-status-grid">
        <div className="tracker-safar-status-label">
          <PageIcon pageKey="folder" size={14} style={{ marginRight: 6 }} /> Safar-Level Status
        </div>

        <div
          className={`tracker-kpi-card kpi-safar-pending ${safarStatusFilter === 'safar_pending' ? 'active' : ''}`}
          onClick={() => setSafarStatusFilter(prev => prev === 'safar_pending' ? 'all' : 'safar_pending')}
          title="Safars where ALL tasks are still Editing Pending (nothing started)"
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Safar Pending</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="clock" size={16} color="#F59E0B" />
            </span>
          </div>
          <span className="tracker-kpi-val">{safarStatusBuckets.safarPending}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-safar-in-process ${safarStatusFilter === 'in_process' ? 'active' : ''}`}
          onClick={() => setSafarStatusFilter(prev => prev === 'in_process' ? 'all' : 'in_process')}
          title="Safars with at least one Editing or Review task in progress"
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">In Process</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="videotransfer" size={16} color="#60A5FA" />
            </span>
          </div>
          <span className="tracker-kpi-val">{safarStatusBuckets.inProcess}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-safar-to-delete ${safarStatusFilter === 'to_delete' ? 'active' : ''}`}
          onClick={() => setSafarStatusFilter(prev => prev === 'to_delete' ? 'all' : 'to_delete')}
          title="Safars where ALL tasks are Submitted to AlJamea (ready to delete/archive)"
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">To Delete / Jamea</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="trash" size={16} color="#EF4444" />
            </span>
          </div>
          <span className="tracker-kpi-val">{safarStatusBuckets.toDelete}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-safar-to-upload ${safarStatusFilter === 'to_upload' ? 'active' : ''}`}
          onClick={() => setSafarStatusFilter(prev => prev === 'to_upload' ? 'all' : 'to_upload')}
          title="Safars where ALL tasks are Upload Pending or Uploaded (ready to submit)"
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">To Upload</span>
            <span className="tracker-kpi-icon">
              <PageIcon pageKey="upload" size={16} color="#34D399" />
            </span>
          </div>
          <span className="tracker-kpi-val">{safarStatusBuckets.toUpload}</span>
        </div>

        <div
          className={`tracker-kpi-card kpi-safar-archived ${safarStatusFilter === 'archived' ? 'active' : ''}`}
          onClick={() => setSafarStatusFilter(prev => prev === 'archived' ? 'all' : 'archived')}
          title="Show Safars archived from the active Task Manager list"
        >
          <div className="tracker-kpi-top">
            <span className="tracker-kpi-label">Archived Safars</span>
            <span className="tracker-kpi-icon"><PageIcon pageKey="archivevault" size={16} /></span>
          </div>
          <span className="tracker-kpi-val">{archivedSafarNames.filter(name => safars.some(safar => safar.safarName === name)).length}</span>
        </div>
      </div>

      {/* ── 3.5 Workstation Delivery & Upload Progress KPI Bar ── */}

      <div className="tracker-upload-progress-card">
        <div className="tracker-upload-progress-header">
          <div className="tracker-upload-progress-left">
            <span className="tracker-upload-icon">
              <PageIcon pageKey="bolt" size={18} color="#22D3EE" />
            </span>
            <div>
              <div className="tracker-upload-title">Overall Workstation Delivery & Upload Progress</div>
              <div className="tracker-upload-subtitle">
                {kpis.deliveredCount} of {kpis.totalDays} day deliverables completed · {kpis.uploadPending} rendered ready to upload · {kpis.inProductionCount} in production
              </div>
            </div>
          </div>
          <div className="tracker-upload-badge-wrapper">
            <span className={`tracker-upload-pct-badge ${kpis.deliveryPct === 100 ? 'done' : ''}`}>
              {kpis.deliveryPct}% DELIVERED
            </span>
          </div>
        </div>
        <div className="tracker-upload-progress-track">
          <div
            className="tracker-upload-progress-fill uploaded"
            style={{ width: `${kpis.totalDays > 0 ? (kpis.uploaded / kpis.totalDays) * 100 : 0}%` }}
            title={`Uploaded: ${kpis.uploaded} days`}
          />
          <div
            className="tracker-upload-progress-fill submitted"
            style={{ width: `${kpis.totalDays > 0 ? (kpis.submitted / kpis.totalDays) * 100 : 0}%` }}
            title={`AlJamea Submitted: ${kpis.submitted} days`}
          />
          <div
            className="tracker-upload-progress-fill pending"
            style={{ width: `${kpis.totalDays > 0 ? (kpis.uploadPending / kpis.totalDays) * 100 : 0}%` }}
            title={`Rendered & Pending Upload: ${kpis.uploadPending} days`}
          />
        </div>
        <div className="tracker-upload-progress-legend">
          <span className="legend-item"><span className="legend-dot green" /> Uploaded ({kpis.uploaded})</span>
          <span className="legend-item"><span className="legend-dot purple" /> Submitted ({kpis.submitted})</span>
          <span className="legend-item"><span className="legend-dot amber" /> Rendered / Ready to Upload ({kpis.uploadPending})</span>
          <span className="legend-item"><span className="legend-dot slate" /> In Production ({kpis.inProductionCount})</span>
        </div>
      </div>

      {/* ── 3.9 One-Click Pro Filter Pills ── */}
      <div className="tracker-quick-filters-row">
        <button
          className={`quick-filter-pill ${quickFilter === 'all' ? 'active' : ''}`}
          onClick={() => { playTick(); setQuickFilter('all') }}
        >
          <PageIcon pageKey="sparkles" size={12} style={{ marginRight: 6 }} />
          <span>All Safars</span>
          <span className="pill-count-tag">({quickFilterCounts.all})</span>
        </button>
        <button
          className={`quick-filter-pill pill-missing-prproj ${quickFilter === 'missing_prproj' ? 'active' : ''}`}
          onClick={() => { playTick(); setQuickFilter('missing_prproj') }}
          title="Safars with sessions missing Premiere Pro project files (.prproj)"
        >
          <PageIcon pageKey="prproj" size={12} color="#EF4444" style={{ marginRight: 6 }} />
          <span>Missing .prproj</span>
          <span className="pill-count-tag count-danger">({quickFilterCounts.missingPrproj})</span>
        </button>
        <button
          className={`quick-filter-pill pill-in-process ${quickFilter === 'in_process' ? 'active' : ''}`}
          onClick={() => { playTick(); setQuickFilter('in_process') }}
          title="Safars currently undergoing video editing or review"
        >
          <PageIcon pageKey="play" size={11} color="#60A5FA" style={{ marginRight: 6 }} />
          <span>In Process</span>
          <span className="pill-count-tag count-info">({quickFilterCounts.inProcess})</span>
        </button>
        <button
          className={`quick-filter-pill pill-to-upload ${quickFilter === 'to_upload' ? 'active' : ''}`}
          onClick={() => { playTick(); setQuickFilter('to_upload') }}
          title="Safars with rendered deliverables ready to be uploaded or submitted"
        >
          <PageIcon pageKey="cloud" size={12} color="#10B981" style={{ marginRight: 6 }} />
          <span>Ready to Upload</span>
          <span className="pill-count-tag count-success">({quickFilterCounts.toUpload})</span>
        </button>
        <button
          className={`quick-filter-pill pill-offline ${quickFilter === 'offline_drives' ? 'active' : ''}`}
          onClick={() => { playTick(); setQuickFilter('offline_drives') }}
          title="Safars located on offline or disconnected external hard drives"
        >
          <PageIcon pageKey="drive" size={12} color="#F59E0B" style={{ marginRight: 6 }} />
          <span>Offline Drives</span>
          <span className="pill-count-tag count-warn">({quickFilterCounts.offlineDrives})</span>
        </button>
      </div>

      {/* ── 4. Toolbar: Search & Filter Pills ── */}
      <div className="tracker-toolbar">
        <div className="tracker-search-box">
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <PageIcon pageKey="search" size={14} color="#94A3B8" />
          </span>
          <input
            type="text"
            ref={searchInputRef}
            placeholder="Search Safar, Date folder, City..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
            >
              <PageIcon pageKey="cross" size={12} color="#94A3B8" />
            </button>
          )}
        </div>

        <div className="tracker-filter-pills">
          <button
            className={`tracker-pill ${statusFilter === 'all' ? 'active' : ''}`}
            onClick={() => setStatusFilter('all')}
          >
            All Items ({tasks.length})
          </button>
          {STATUS_ORDER.map(st => {
            const count = tasks.filter(t => t.status === st).length
            return (
              <button
                key={st}
                className={`tracker-pill ${statusFilter === st ? 'active' : ''}`}
                onClick={() => setStatusFilter(st)}
              >
                <PageIcon pageKey={STATUS_CONFIG[st].icon} size={13} color={STATUS_CONFIG[st].color} style={{ marginRight: 6 }} />
                <span>{STATUS_CONFIG[st].label}</span>
                <span style={{ opacity: 0.7 }}>({count})</span>
              </button>
            )
          })}
        </div>

        {/* Selection Tools */}
        {filteredSafars.length > 0 && (
          <div className="tracker-select-tools">
            <button
              className={`tracker-select-all-btn ${isAllSelected ? 'all-selected' : selectedSafars.length > 0 ? 'part-selected' : ''}`}
              onClick={handleToggleSelectAll}
              title={isAllSelected ? 'Deselect all Safars' : 'Select all visible Safars'}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', marginRight: 4 }}>
                {isAllSelected ? <PageIcon pageKey="check_circle" size={15} color="var(--accent, #6366F1)" /> : selectedSafars.length > 0 ? <PageIcon pageKey="check" size={15} color="var(--accent, #6366F1)" /> : <span style={{ display: 'inline-block', width: 13, height: 13, border: '1.5px solid currentColor', borderRadius: 3 }} />}</span>{/*


                )}
      {selectedSafars.length > 0 && selectedTaskKeysList.length === 0 && (
                  <PageIcon pageKey="check" size={15} color="var(--accent, #6366F1)" />
                ) : (
                  <span style={{ display: 'inline-block', width: 13, height: 13, border: '1.5px solid currentColor', borderRadius: 3 }} />
                )}
              </span>
*/}<span>{isAllSelected ? 'Deselect All' : selectedSafars.length > 0 ? `Selected (${selectedSafars.length})` : 'Select All'}</span>
            </button>
          </div>
        )}
      </div>

      {/* ── 4.5 Batch Multi-Safar Action Bar ── */}
      {selectedTaskKeysList.length > 0 && (
        <div className="tracker-batch-action-bar">
          <div className="batch-bar-left">
            <span className="batch-count-pill" style={{ background: 'rgba(99, 102, 241, 0.15)', borderColor: 'rgba(99, 102, 241, 0.35)', color: '#818CF8' }}>
              <PageIcon pageKey="sparkles" size={13} color="#818CF8" style={{ marginRight: 5 }} />
              <strong>{selectedTaskKeysList.length}</strong> Deliverable{selectedTaskKeysList.length > 1 ? 's' : ''} Selected
            </span>
            <span className="batch-hint-text">
              Bulk update status across selected sessions:
            </span>
          </div>

          <div className="batch-bar-actions">
            <button
              className="batch-action-btn batch-upload"
              onClick={() => handleSetManualStatus({ taskKeys: selectedTaskKeysList }, 'uploaded')}
              title="Mark selected deliverables as Uploaded"
            >
              <PageIcon pageKey="check_circle" size={13} color="#34D399" style={{ marginRight: 6 }} /> Mark as Uploaded
            </button>
            <button
              className="batch-action-btn batch-submit"
              onClick={() => handleSetManualStatus({ taskKeys: selectedTaskKeysList }, 'submitted')}
              title="Mark selected deliverables as Submitted to AlJamea"
            >
              <PageIcon pageKey="landmark" size={13} color="#10B981" style={{ marginRight: 6 }} /> Mark as Finalized
            </button>
            <button
              className="batch-action-btn batch-auto"
              onClick={() => handleSetManualStatus({ taskKeys: selectedTaskKeysList }, 'auto')}
              title="Reset selected deliverables to automatic file detection"
            >
              <PageIcon pageKey="bolt" size={13} color="#F59E0B" style={{ marginRight: 6 }} /> Reset to Auto
            </button>
            <button
              className="batch-action-btn batch-clear"
              onClick={handleClearSelection}
              title="Deselect all"
            >
              <PageIcon pageKey="cross" size={11} style={{ marginRight: 5 }} /> Clear
            </button>
          </div>
        </div>
      )}
      {selectedSafars.length > 0 && selectedTaskKeysList.length === 0 && (
        <div className="tracker-batch-action-bar">
          <div className="batch-bar-left">
            <span className="batch-count-pill">
              <PageIcon pageKey="sparkles" size={13} color="#F59E0B" style={{ marginRight: 5 }} />
              <strong>{selectedSafars.length}</strong> Safar{selectedSafars.length > 1 ? 's' : ''} Selected
            </span>
            <span className="batch-hint-text">
              Mark deliverables manually or revert to auto:
            </span>
          </div>

          <div className="batch-bar-actions">
            <button
              className="batch-action-btn batch-upload"
              onClick={() => handleSetManualStatus({ safarNames: selectedSafars }, 'uploaded')}
              title="Manually mark all deliverables in selected Safars as Uploaded"
            >
              <PageIcon pageKey="check_circle" size={13} color="#34D399" style={{ marginRight: 6 }} /> Mark as Uploaded
            </button>
            <button
              className="batch-action-btn batch-submit"
              onClick={() => handleSetManualStatus({ safarNames: selectedSafars }, 'submitted')}
              title="Manually mark all deliverables in selected Safars as Submitted to AlJamea"
            >
              <PageIcon pageKey="landmark" size={13} color="#10B981" style={{ marginRight: 6 }} /> Mark as Submitted
            </button>
            <button
              className="batch-action-btn batch-auto"
              onClick={() => handleSetManualStatus({ safarNames: selectedSafars }, 'auto')}
              title="Reset selected Safars to automatic file-system detection"
            >
              <PageIcon pageKey="bolt" size={13} color="#F59E0B" style={{ marginRight: 6 }} /> Reset to Auto
            </button>
            <button
              className="batch-action-btn batch-clear"
              onClick={handleClearSelection}
              title="Deselect all"
            >
              <PageIcon pageKey="cross" size={11} style={{ marginRight: 5 }} /> Clear
            </button>
          </div>
        </div>
      )}

      {/* ── 5. View Mode: Safar Groups Accordion ── */}
      {viewMode === 'safar' && (
        <div className="tracker-safars-container">
          {filteredSafars.length === 0 ? (
            renderEmptyState()
          ) : (
            filteredSafars.map((safar, index) => {
              const isCollapsed = collapsedSafars[safar.safarName]
              const isSelected = selectedSafars.includes(safar.safarName)
              const pct = safar.totalDays > 0 ? Math.round((safar.completedDays / safar.totalDays) * 100) : 0

              return (
                <div
                  key={safar.safarName}
                  ref={el => { safarCardRefs.current[safar.safarName] = el }}
                  className={`safar-card ${safar.isSafarDone ? 'done' : ''} ${isSelected ? 'selected' : ''} ${focusedSafarIndex === index ? 'keyboard-focused' : ''}`}
                  onClick={() => setFocusedSafarIndex(index)}
                >
                  {/* Card Header */}
                  <div className="safar-card-header">
                    <div className="safar-info-left">
                      {/* Safar Selection Checkbox */}
                      <label
                        className="safar-checkbox-label"
                        onClick={e => e.stopPropagation()}
                        title={isSelected ? 'Deselect this Safar' : 'Select this Safar'}
                      >
                        <input
                          type="checkbox"
                          className="safar-checkbox-input"
                          checked={isSelected}
                          onChange={() => toggleSelectSafar(safar.safarName)}
                        />
                        <span className="safar-checkbox-custom" />
                      </label>

                      <div
                        className="safar-folder-icon"
                        style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                        onClick={() => toggleCollapse(safar.safarName)}
                      >
                        {safar.isSafarDone ? (
                          <PageIcon pageKey="trophy" size={20} color="#F59E0B" />
                        ) : (
                          <PageIcon pageKey="folder" size={20} color="var(--accent, #6366F1)" />
                        )}
                      </div>
                      <div>
                        <div className="safar-title-row">
                          <h3
                            className="safar-name"
                            style={{ cursor: 'pointer' }}
                            onClick={() => toggleCollapse(safar.safarName)}
                          >
                            {safar.safarName}
                          </h3>
                          {safar.city && safar.city !== 'Unassigned' && (
                            <span className="safar-city-chip">
                              <PageIcon pageKey="pin" size={11} style={{ marginRight: 4 }} />
                              {safar.city}
                            </span>
                          )}
                          {safar.safarSerial && (
                            <span className="safar-serial-chip">#{safar.safarSerial}</span>)}
                          {(() => {
                            const gaps = analyzeSafarGaps(safar.tasks || [])
                            if (gaps.length === 0) return null
                            return (
                              <span
                                className="safar-gaps-chip"
                                title={`Pipeline Gaps Detected:\n• ${gaps.join('\n• ')}`}
                                style={{
                                  background: 'rgba(245, 158, 11, 0.15)',
                                  color: '#F59E0B',
                                  border: '1px solid rgba(245, 158, 11, 0.35)',
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  cursor: 'help'
                                }}
                              >
                                ⚠️ {gaps.length} Gap{gaps.length > 1 ? 's' : ''}
                              </span>
                            )
                          })()}
                            {focusedSafarIndex === index && (
                              <span className="keyboard-focused-hint" title="Press Space to expand or collapse this Safar">
                                <kbd>Space</kbd> toggle</span>)}{/*
                              </span>
                            )}
                          )}
*/}{safar.currentDrive && (
                            <span className="safar-drive-chip">
                              <PageIcon pageKey="drive" size={11} style={{ marginRight: 4 }} />
                              {safar.currentDrive}
                            </span>
                          )}
                          {safar.isDriveConnected === false && (
                            <span className="safar-offline-chip" title="Drive is disconnected. All task history & progress remain preserved in SQLite.">
                              <PageIcon pageKey="drive" size={11} style={{ marginRight: 4 }} />
                              Drive Disconnected
                            </span>
                          )}
                          {safar.isDriveConnected !== false && safar.isPathExists === false && (
                            <span className="safar-offline-chip moved" title="Folder was moved or completed. Retained in DB.">
                              <PageIcon pageKey="package" size={11} style={{ marginRight: 4 }} />
                              Stored in DB
                            </span>
                          )}
                          {safar.manualStatus ? (
                            <span
                              className="safar-manual-badge"
                              title="Deliverables manually marked. Click 'Auto' in header actions to revert to file tracking."
                            >
                              <PageIcon pageKey="user" size={11} style={{ marginRight: 4 }} />
                              Manual: {safar.manualStatus === 'submitted' ? 'Submitted' : 'Uploaded'}
                            </span>
                          ) : (
                            <span
                              className="safar-auto-badge"
                              title="Tracked automatically from disk."
                            >
                              <PageIcon pageKey="bolt" size={11} color="#10B981" style={{ marginRight: 4 }} />
                              Auto Tracked
                            </span>
                          )}
                          {safar.isSafarDone && (
                            <span className="safar-done-badge">
                              <PageIcon pageKey="sparkles" size={11} color="#10B981" style={{ marginRight: 4 }} />
                              100% SAFAR COMPLETED (All dates in Final)
                            </span>
                          )}
                        </div>

                        {/* Progress Bar */}
                        <div className="safar-progress-bar-wrap">
                          <div className="safar-progress-track">
                            <div className="safar-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="safar-progress-text">
                            {safar.completedDays} of {safar.totalDays} Days Done ({pct}%)
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="safar-header-actions">
                      <div className="safar-quick-mark-group">
                        <button
                          className="safar-action-btn mark-upload"
                          onClick={() => handleSetManualStatus({ safarNames: [safar.safarName] }, 'uploaded')}
                          title="Manually mark all deliverables in this Safar as Uploaded"
                        >
                          <PageIcon pageKey="check_circle" size={12} color="#34D399" style={{ marginRight: 4 }} />
                          Mark Uploaded
                        </button>
                        <button
                          className="safar-action-btn mark-submit"
                          onClick={() => handleSetManualStatus({ safarNames: [safar.safarName] }, 'submitted')}
                          title="Manually mark all deliverables in this Safar as Submitted to AlJamea"
                        >
                          <PageIcon pageKey="landmark" size={12} color="#10B981" style={{ marginRight: 4 }} />
                          Mark Submitted
                        </button>
                        {(safar.manualStatus || (safar.tasks || []).some(t => t.manualStatus)) && (
                          <button
                            className="safar-action-btn reset-auto"
                            onClick={() => handleSetManualStatus({ safarNames: [safar.safarName] }, 'auto')}
                            title="Reset this Safar to automatic file-system detection"
                          >
                            <PageIcon pageKey="bolt" size={12} color="#F59E0B" style={{ marginRight: 4 }} />
                            Auto
                          </button>
                        )}
                      </div>

                      <button
                        className="safar-action-btn move-safar-btn"
                        onClick={() => { playTick(); setMoveModalSafar(safar) }}
                        title="Move this Safar between In Process, To Upload, To Delete, or Pending"
                        disabled={safar.isPathExists === false}
                      >
                        <PageIcon pageKey="package" size={12} style={{ marginRight: 4 }} />
                        Move
                      </button>
                      <button
                        type="button"
                        className={`safar-action-btn select-all-tasks-btn ${isSafarAllTasksSelected(safar) ? 'is-all-selected' : isSafarSomeTasksSelected(safar) ? 'is-some-selected' : ''}`}
                        onClick={(e) => toggleAllTasksInSafar(safar, e)}
                        title="Select all sessions in this Safar for bulk action"
                      >
                        <input
                          type="checkbox"
                          checked={isSafarAllTasksSelected(safar)}
                          onChange={() => {}}
                          style={{ pointerEvents: 'none', marginRight: 4 }}
                        />
                        <span>{isSafarAllTasksSelected(safar) ? 'Deselect All' : 'Select All Sessions'}</span>
                      </button>
                      <button
                        className="safar-action-btn add-date-btn"
                        onClick={() => { playTick(); handleAddDateFolder(safar.safarName) }}
                        title="Manually add or include a date folder to this Safar"
                      >
                        <PageIcon pageKey="plus" size={12} color="#60A5FA" style={{ marginRight: 4 }} />
                        + Add Date
                      </button>
                      <button
                        className="safar-action-btn create-all-prproj"
                        onClick={() => handleGenerateSafarProjects(safar)}
                        disabled={generatingSafars[safar.safarName] || safar.isPathExists === false}
                        title="Generate Premiere Pro project files (.prproj & .xml) for all dates in this Safar (Master Data Mode)"
                      >
                        {generatingSafars[safar.safarName] ? (
                          <>
                            <PageIcon pageKey="clock" size={12} style={{ marginRight: 4 }} /> Creating...
                          </>
                        ) : (
                          <>
                            <PageIcon pageKey="prproj" size={13} style={{ marginRight: 4 }} /> Batch .prproj
                          </>
                        )}
                      </button>
                      <button
                        className="safar-action-btn open-prproj-page-btn"
                        onClick={() => handleNavigateToPrproj(safar)}
                        disabled={safar.isPathExists === false}
                        title="Open Premiere Pro Project Generator page with this Safar's folder pre-loaded"
                      >
                        <PageIcon pageKey="prproj" size={13} style={{ marginRight: 4 }} />
                        Open in Generator
                      </button>
                      <button
                        className="safar-action-btn"
                        onClick={() => { playTick(); setBriefingSafar(safar) }}
                        title="Open Infographic & Formatted Briefing (Total / Date-Wise Counts)"
                      >
                        <PageIcon pageKey="image" size={12} color="#A78BFA" style={{ marginRight: 4 }} />
                        Briefing & Graphic
                      </button>
                      <button
                        className="safar-action-btn"
                        onClick={() => handleCopyWhatsApp(safar)}
                        title="Copy clean formatted WhatsApp briefing"
                      >
                        <PageIcon pageKey="file_text" size={12} style={{ marginRight: 4 }} />
                        Copy Text
                      </button>
                      <button
                        className="safar-action-btn"
                        onClick={() => handleOpenFolder(safar.currentPath, safar.isDriveConnected !== false && safar.isPathExists !== false)}
                        title={safar.isPathExists === false ? 'Drive offline or folder moved' : 'Open in Explorer'}
                        style={safar.isPathExists === false || safar.isDriveConnected === false ? { opacity: 0.6 } : undefined}
                      >
                        <PageIcon pageKey="folder_open" size={12} style={{ marginRight: 4 }} />
                        Explorer
                      </button>
                      <button
                        className="safar-action-btn"
                        onClick={() => toggleCollapse(safar.safarName)}
                      >
                        {isCollapsed ? '▼ Show Dates' : '▲ Collapse'}
                      </button>
                    </div>
                  </div>

                  {/* Dates List */}
                  {!isCollapsed && (
                    <div className="safar-dates-list">
                      {(() => {
                        const safarTasks = safar.filteredTasks || safar.tasks || []
                        const totalEv = aggregateEventCounts(safarTasks as any)
                        const evEntries = Object.entries(totalEv).sort((a, b) => b[1] - a[1])
                        if (evEntries.length === 0) return null
                        const curEvMode = eventViewMode[safar.safarName] || 'total'
                        return (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px',
                              padding: '8px 12px',
                              marginBottom: '8px',
                              borderRadius: '10px',
                              background: 'var(--surface-2)',
                              border: '1px solid var(--border)'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-secondary)' }}>
                                Event Breakdown ({curEvMode === 'total' ? 'Total' : 'Date-Wise'})
                              </span>
                              <div style={{ display: 'flex', gap: '4px' }}>
                                <button
                                  type="button"
                                  onClick={() => setEventViewMode(prev => ({ ...prev, [safar.safarName]: 'total' }))}
                                  style={{
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--border)',
                                    background: curEvMode === 'total' ? 'var(--theme-accent, #6366F1)' : 'transparent',
                                    color: curEvMode === 'total' ? '#FFFFFF' : 'var(--text-muted)',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Total
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEventViewMode(prev => ({ ...prev, [safar.safarName]: 'datewise' }))}
                                  style={{
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--border)',
                                    background: curEvMode === 'datewise' ? 'var(--theme-accent, #6366F1)' : 'transparent',
                                    color: curEvMode === 'datewise' ? '#FFFFFF' : 'var(--text-muted)',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Date-Wise
                                </button>
                              </div>
                            </div>
                            {curEvMode === 'total' ? (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {evEntries.map(([code, count]) => (
                                  <span
                                    key={code}
                                    style={{
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      background: 'rgba(99, 102, 241, 0.12)',
                                      border: '1px solid rgba(99, 102, 241, 0.25)',
                                      fontSize: '11px',
                                      fontWeight: 600,
                                      color: 'var(--text-primary)'
                                    }}
                                  >
                                    {getEventDisplayName(code)}: <strong>{count}</strong>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                {safarTasks
                                  .filter(t => Object.keys(t.metadata?.eventCounts || {}).length > 0)
                                  .map(t => (
                                    <div key={`ev-${t.dateFolder}`} style={{ fontSize: '11.5px', color: 'var(--text-secondary)', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                      <strong style={{ color: 'var(--text-primary)' }}>{t.dateFolder}:</strong>
                                      <span>
                                        {Object.entries(t.metadata?.eventCounts || {})
                                          .sort((a, b) => b[1] - a[1])
                                          .map(([c, n]) => `${n} ${c}`)
                                          .join(' · ')}
                                      </span>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        )
                      })()}
                      {(safar.filteredTasks || safar.tasks || []).map(task => {
                        const cfg = STATUS_CONFIG[task.status] || STATUS_CONFIG.editing_pending
                        const currentStep = cfg.stepIndex
                        const renderedTs = formatTimestamp(task.renderedAt)
                        const uploadedTs = formatTimestamp(task.uploadedAt)
                        const submittedTs = formatTimestamp(task.submittedAt)

                        return (
                          <div key={task.dateFolder} className="date-item-row">
                            {/* Col 1: Date Name & Visual Milestone Stepper */}
                            <div className="date-item-name-col">
                              <label
                                className="task-select-checkbox-label"
                                onClick={(e) => e.stopPropagation()}
                                title={selectedTasks[`${safar.safarName}::${task.dateFolder}`] ? 'Deselect session' : 'Select session'}
                              >
                                <input
                                  type="checkbox"
                                  className="task-select-checkbox"
                                  checked={Boolean(selectedTasks[`${safar.safarName}::${task.dateFolder}`])}
                                  onChange={(e) => toggleTaskSelection(safar.safarName, task.dateFolder, e)}
                                />
                              </label>
                              <span className="date-icon" style={{ display: 'inline-flex', alignItems: 'center' }}>
                                <PageIcon pageKey={cfg.icon} size={15} color={cfg.color} />
                              </span>
                              <div style={{ flex: 1, overflow: 'hidden' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <span
                                    className="date-name clickable"
                                    onClick={() => handleDateClick(task, safar.currentPath)}
                                    title={
                                      task.prprojPath
                                        ? `Click to open ${task.dateFolder}.prproj in Premiere Pro`
                                        : `Click to generate ${task.dateFolder}.prproj & .xml sequence (Single Mode)`
                                    }
                                  >
                                    {task.dateFolder}
                                  </span>
                                  {task.currentDrive && (
                                    <span className="date-drive-badge">
                                      {task.currentDrive.replace(/\\$/, '')}
                                    </span>
                                  )}
                                  {task.isDriveConnected === false && (
                                    <span className="date-offline-chip" title="Drive disconnected">
                                      <PageIcon pageKey="drive" size={10} style={{ marginRight: 3 }} />
                                      Offline
                                    </span>
                                  )}
                                </div>

                                {/* Visual Milestone Stepper */}
                                <div className="stepper-progress-line">
                                  <div className={`stepper-node ${currentStep >= 1 ? 'passed' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>Raw</span>
                                  </div>
                                  <div className={`stepper-connector ${currentStep >= 2 ? 'passed' : ''}`} />
                                  <div className={`stepper-node ${currentStep === 2 ? 'active' : currentStep > 2 ? 'passed' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>Edit</span>
                                  </div>
                                  <div className={`stepper-connector ${currentStep >= 3 ? 'passed' : ''}`} />
                                  <div className={`stepper-node ${currentStep === 3 ? 'active' : currentStep > 3 ? 'passed' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>Review</span>
                                  </div>
                                  <div className={`stepper-connector ${currentStep >= 4 ? 'passed' : ''}`} />
                                  <div className={`stepper-node ${currentStep === 4 ? 'active' : currentStep > 4 ? 'passed' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>Final</span>
                                  </div>
                                  <div className={`stepper-connector ${currentStep >= 5 ? 'passed' : ''}`} />
                                  <div className={`stepper-node ${currentStep === 5 ? 'active' : currentStep > 5 ? 'passed' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>Upload</span>
                                  </div>
                                  <div className={`stepper-connector ${currentStep >= 6 ? 'passed' : ''}`} />
                                  <div className={`stepper-node ${currentStep === 6 ? 'active' : ''}`}>
                                    <span className="stepper-dot" />
                                    <span>AlJamea</span>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Col 2: Status Badge */}
                            <div className="date-status-badge-wrap">
                              <span className={`status-badge ${task.status}`}>
                                <span className="status-dot" />
                                {cfg.label}
                              </span>
                              {task.manualStatus ? (
                                <span
                                  className="date-manual-pill"
                                  title="Deliverable status was manually overridden. Click to reset to Auto."
                                >
                                  <PageIcon pageKey="user" size={10} style={{ marginRight: 3 }} />
                                  Manual
                                </span>
                              ) : (
                                <span
                                  className="date-auto-pill"
                                  title="Deliverable status is auto-detected from drive folders."
                                >
                                  <PageIcon pageKey="bolt" size={10} color="#10B981" style={{ marginRight: 3 }} />
                                  Auto
                                </span>
                              )}
                              {task.notes && (
                                <span
                                  className="date-comment-pill"
                                  title={`Comment: ${task.notes}`}
                                  onClick={() => handleOpenInspect(task)}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '10px',
                                    padding: '2px 7px',
                                    borderRadius: '10px',
                                    background: '#FEF3C7',
                                    color: '#92400E',
                                    border: '1px solid #FDE68A',
                                    cursor: 'pointer',
                                    fontWeight: 500,
                                    maxWidth: '120px',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  💬 {task.notes}
                                </span>
                              )}
                            </div>

                            {/* Col 3: Timestamps & Metrics */}
                            <div className="date-timestamps-col">
                              {renderedTs ? (
                                <span className="ts-row">
                                  <PageIcon pageKey="sparkles" size={11} color="#60A5FA" style={{ marginRight: 3 }} />
                                  Rendered:{' '}
                                  <strong>
                                    {renderedTs} ({task.renderVideoCount || 0} vids · {formatBytes(task.renderSizeBytes)})
                                  </strong>
                                </span>
                              ) : (
                                <span className="ts-row" style={{ opacity: 0.6 }}>
                                  <PageIcon pageKey="sparkles" size={11} style={{ marginRight: 3 }} />
                                  Rendered: <em>Awaiting Final render</em>
                                </span>
                              )}

                              {uploadedTs && (
                                <span className="ts-row">
                                  <PageIcon pageKey="upload" size={11} color="#34D399" style={{ marginRight: 3 }} />
                                  Uploaded: <strong>{uploadedTs}</strong>
                                </span>
                              )}

                              {submittedTs && (
                                <span className="ts-row">
                                  <PageIcon pageKey="landmark" size={11} color="#10B981" style={{ marginRight: 3 }} />
                                  Submitted to AlJamea: <strong>{submittedTs}</strong>
                                </span>
                              )}
                            </div>

                            {/* Col 4: Actions */}
                            <div className="date-actions-col">
                              {task.status !== 'uploaded' && (
                                <button
                                  className="icon-action-btn mark-status-btn upload"
                                  onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: task.safarName, dateFolder: task.dateFolder }] }, 'uploaded')}
                                  title="Mark this date deliverable as Uploaded"
                                >
                                  <PageIcon pageKey="check_circle" size={13} color="#34D399" />
                                </button>
                              )}
                              {task.status !== 'submitted' && (
                                <button
                                  className="icon-action-btn mark-status-btn submit"
                                  onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: task.safarName, dateFolder: task.dateFolder }] }, 'submitted')}
                                  title="Mark this date deliverable as Submitted to AlJamea"
                                >
                                  <PageIcon pageKey="landmark" size={13} color="#10B981" />
                                </button>
                              )}
                              {task.manualStatus && (
                                <button
                                  className="icon-action-btn mark-status-btn auto"
                                  onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: task.safarName, dateFolder: task.dateFolder }] }, 'auto')}
                                  title="Reset this date deliverable to Auto file tracking"
                                >
                                  <PageIcon pageKey="bolt" size={13} color="#F59E0B" />
                                </button>
                              )}
                              {task.prprojPath ? (
                                <button
                                  className="icon-action-btn prproj-btn ready"
                                  onClick={() => handleOpenPrproj(task.prprojPath, task.isDriveConnected !== false)}
                                  title={`Open Premiere Project: ${task.dateFolder}.prproj`}
                                >
                                  <PageIcon pageKey="prproj" size={13} />
                                </button>
                              ) : (
                                <button
                                  className={`icon-action-btn prproj-btn create ${generatingTasks[`${task.safarName}-${task.dateFolder}`] ? 'spinning' : ''}`}
                                  onClick={() => handleGenerateSingleProject(task, safar.currentPath)}
                                  disabled={generatingTasks[`${task.safarName}-${task.dateFolder}`]}
                                  title={`Create Premiere Project & XML sequence for ${task.dateFolder} (Single Mode)`}
                                >
                                  {generatingTasks[`${task.safarName}-${task.dateFolder}`] ? (
                                    <PageIcon pageKey="clock" size={13} />
                                  ) : (
                                    <PageIcon pageKey="prproj" size={13} />
                                  )}
                                </button>
                              )}
                              <button
                                className="icon-action-btn"
                                onClick={() => handleOpenFolder(task.finalPath || task.workingPath)}
                                title="Open Folder in Explorer"
                              >
                                <PageIcon pageKey="folder_open" size={13} />
                              </button>
                              <button
                                className="icon-action-btn"
                                onClick={() => handleOpenInspect(task)}
                                title="Inspect Details & Timeline"
                              >
                                <PageIcon pageKey="search" size={13} />
                              </button>
                              <button
                                className="icon-action-btn delete-btn"
                                style={{ color: '#EF4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                                onClick={() => handleRemoveTask(task.safarName, task.dateFolder)}
                                title="Exclude / Remove this folder from Task Tracker and AnyShare"
                              >
                                <PageIcon pageKey="trash" size={13} color="#EF4444" />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}

      {/* ── 6. View Mode: Pipeline Kanban Board ── */}
      {viewMode === 'pipeline' && (
        <div className="tracker-board-grid">
          {STATUS_ORDER.map(st => {
            const colTasks = driveFilteredTasks.filter(t => t.status === st)
            const cfg = STATUS_CONFIG[st]

            return (
              <div key={st} className={`board-col col-${st}`}>
                <div className="board-col-header">
                  <span className="board-col-title" style={{ color: cfg.color, display: 'inline-flex', alignItems: 'center' }}>
                    <PageIcon pageKey={cfg.icon} size={14} color={cfg.color} style={{ marginRight: 6 }} />
                    {cfg.label}
                  </span>
                  <span className="board-col-count">{colTasks.length}</span>
                </div>

                <div className="board-col-cards">
                  {colTasks.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px 10px', color: '#64748B', fontSize: '11px' }}>
                      No tasks in this stage
                    </div>
                  ) : (
                    colTasks.map(t => (
                      <div key={`${t.safarName}-${t.dateFolder}`} className="board-task-card">
                        <span className="board-card-safar" title={t.safarName}>
                          {t.safarName}
                        </span>
                        <span
                          className="board-card-date clickable"
                          onClick={() => handleDateClick(t, t.workingPath)}
                          title={
                            t.prprojPath
                              ? `Click to open ${t.dateFolder}.prproj in Premiere Pro`
                              : `Click to generate ${t.dateFolder}.prproj & .xml sequence (Single Mode)`
                          }
                        >
                          {t.dateFolder}
                        </span>

                        {t.renderedAt && (
                          <span style={{ fontSize: '11px', color: '#94A3B8', display: 'inline-flex', alignItems: 'center' }}>
                            <PageIcon pageKey="sparkles" size={11} color="#94A3B8" style={{ marginRight: 3 }} />
                            {formatTimestamp(t.renderedAt)}
                          </span>
                        )}

                        {t.notes && (
                          <div
                            style={{
                              fontSize: '11px',
                              color: '#92400E',
                              background: '#FEF3C7',
                              border: '1px solid #FDE68A',
                              borderRadius: '6px',
                              padding: '2px 6px',
                              margin: '2px 0 4px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                            onClick={() => handleOpenInspect(t)}
                            title={`Comment: ${t.notes}`}
                          >
                            <span>💬</span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {t.notes}
                            </span>
                          </div>
                        )}

                        <div className="board-card-footer">
                          <span style={{ fontSize: '11px', color: '#64748B' }}>
                            {t.renderVideoCount ? `${t.renderVideoCount} vids · ${formatBytes(t.renderSizeBytes)}` : '0 vids'}
                          </span>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            {t.prprojPath ? (
                              <button
                                className="icon-action-btn prproj-btn ready"
                                style={{ width: '26px', height: '26px', fontSize: '12px' }}
                                onClick={() => handleOpenPrproj(t.prprojPath, t.isDriveConnected !== false)}
                                title={`Open Premiere Project: ${t.dateFolder}.prproj`}
                              >
                                <PageIcon pageKey="prproj" size={12} />
                              </button>
                            ) : (
                              <button
                                className={`icon-action-btn prproj-btn create ${generatingTasks[`${t.safarName}-${t.dateFolder}`] ? 'spinning' : ''}`}
                                style={{ width: '26px', height: '26px', fontSize: '12px' }}
                                onClick={() => handleGenerateSingleProject(t, t.workingPath)}
                                disabled={generatingTasks[`${t.safarName}-${t.dateFolder}`]}
                                title={`Create Premiere Project & XML sequence for ${t.dateFolder} (Single Mode)`}
                              >
                                {generatingTasks[`${t.safarName}-${t.dateFolder}`] ? (
                                  <PageIcon pageKey="clock" size={12} />
                                ) : (
                                  <PageIcon pageKey="prproj" size={12} />
                                )}
                              </button>
                            )}
                            <button
                              className="icon-action-btn"
                              style={{ width: '26px', height: '26px', fontSize: '12px' }}
                              onClick={() => handleOpenInspect(t)}
                              title="Inspect Details"
                            >
                              <PageIcon pageKey="search" size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── 7. View Mode: Studio Data Table ── */}
      {viewMode === 'table' && (
        <div className="tracker-table-container">
          <table className="tracker-table">
            <thead>
              <tr>
                <th>Safar</th>
                <th>Date Folder</th>
                <th>Status</th>
                <th>Rendered (Final)</th>
                <th>Uploaded (SSD)</th>
                <th>Submitted (AlJamea)</th>
                <th>Videos</th>
                <th>Size</th>
                <th>Drive</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {driveFilteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: '40px', color: '#94A3B8' }}>
                    No dates discovered yet.
                  </td>
                </tr>
              ) : (
                driveFilteredTasks.map(t => {
                  const cfg = STATUS_CONFIG[t.status] || STATUS_CONFIG.editing_pending
                  return (
                    <tr key={`${t.safarName}-${t.dateFolder}`}>
                      <td style={{ fontWeight: 700 }}>{t.safarName}</td>
                      <td
                        className="clickable-date-cell"
                        onClick={() => handleDateClick(t, t.workingPath)}
                        title={
                          t.prprojPath
                            ? `Click to open ${t.dateFolder}.prproj in Premiere Pro`
                            : `Click to generate ${t.dateFolder}.prproj & .xml sequence (Single Mode)`
                        }
                      >
                        <span style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--accent, #6366F1)' }}>
                          {t.dateFolder}
                        </span>
                        {t.notes && (
                          <span
                            title={`Comment: ${t.notes}`}
                            style={{
                              marginLeft: '6px',
                              fontSize: '11px',
                              cursor: 'pointer',
                              display: 'inline-block'
                            }}
                            onClick={e => {
                              e.stopPropagation()
                              handleOpenInspect(t)
                            }}
                          >
                            💬
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`status-badge ${t.status}`}>
                          <span className="status-dot" />
                          {cfg.label}
                        </span>
                      </td>
                      <td>{formatTimestamp(t.renderedAt) || '—'}</td>
                      <td>{formatTimestamp(t.uploadedAt) || '—'}</td>
                      <td>{formatTimestamp(t.submittedAt) || '—'}</td>
                      <td>{t.renderVideoCount || 0}</td>
                      <td>{formatBytes(t.renderSizeBytes)}</td>
                      <td>
                        <span className="date-drive-badge">{t.currentDrive?.replace(/\\$/, '') || '—'}</span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '5px', alignItems: 'center' }}>
                          {t.status !== 'uploaded' && (
                            <button
                              className="icon-action-btn"
                              style={{ width: '26px', height: '26px' }}
                              onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: t.safarName, dateFolder: t.dateFolder }] }, 'uploaded')}
                              title="Mark as Uploaded"
                            >
                              <PageIcon pageKey="check_circle" size={13} color="#34D399" />
                            </button>
                          )}
                          {t.status !== 'submitted' && (
                            <button
                              className="icon-action-btn"
                              style={{ width: '26px', height: '26px' }}
                              onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: t.safarName, dateFolder: t.dateFolder }] }, 'submitted')}
                              title="Mark as Submitted"
                            >
                              <PageIcon pageKey="landmark" size={13} color="#10B981" />
                            </button>
                          )}
                          {t.manualStatus && (
                            <button
                              className="icon-action-btn"
                              style={{ width: '26px', height: '26px' }}
                              onClick={() => handleSetManualStatus({ taskKeys: [{ safarName: t.safarName, dateFolder: t.dateFolder }] }, 'auto')}
                              title="Reset to Auto"
                            >
                              <PageIcon pageKey="bolt" size={13} color="#F59E0B" />
                            </button>
                          )}
                          {t.prprojPath ? (
                            <button
                              className="icon-action-btn prproj-btn ready"
                              style={{ width: '28px', height: '28px' }}
                              onClick={() => handleOpenPrproj(t.prprojPath, t.isDriveConnected !== false)}
                              title={`Open Premiere Project: ${t.dateFolder}.prproj`}
                            >
                              <PageIcon pageKey="prproj" size={13} />
                            </button>
                          ) : (
                            <button
                              className={`icon-action-btn prproj-btn create ${generatingTasks[`${t.safarName}-${t.dateFolder}`] ? 'spinning' : ''}`}
                              style={{ width: '28px', height: '28px' }}
                              onClick={() => handleGenerateSingleProject(t, t.workingPath)}
                              disabled={generatingTasks[`${t.safarName}-${t.dateFolder}`]}
                              title={`Create Premiere Project & XML sequence for ${t.dateFolder} (Single Mode)`}
                            >
                              {generatingTasks[`${t.safarName}-${t.dateFolder}`] ? (
                                <PageIcon pageKey="clock" size={13} />
                              ) : (
                                <PageIcon pageKey="prproj" size={13} />
                              )}
                            </button>
                          )}
                          <button
                            className="icon-action-btn"
                            style={{ width: '28px', height: '28px' }}
                            onClick={() => handleOpenFolder(t.finalPath || t.workingPath)}
                            title="Open in Explorer"
                          >
                            <PageIcon pageKey="folder_open" size={13} />
                          </button>
                          <button
                            className="icon-action-btn"
                            style={{ width: '28px', height: '28px' }}
                            onClick={() => handleOpenInspect(t)}
                            title="Inspect Details"
                          >
                            <PageIcon pageKey="search" size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ── 8. Task Detail Inspector Modal ── */}
      {inspectTask && (
        <Modal
          show={!!inspectTask}
          title={`Task Inspector — ${inspectTask.dateFolder}`}
          icon="search"
          confirmText="Close"
          onConfirm={() => setInspectTask(null)}
          onClose={() => setInspectTask(null)}
        >
          <div className="detail-drawer-content">
            <div className="detail-section-box">
              <span className="detail-section-title">Safar & Date Identity</span>
              <div className="detail-row">
                <span>Safar Name:</span>
                <strong>{inspectTask.safarName}</strong>
              </div>
              <div className="detail-row">
                <span>Date Folder:</span>
                <strong>{inspectTask.dateFolder}</strong>
              </div>
              <div className="detail-row">
                <span>Current Status:</span>
                <span className={`status-badge ${inspectTask.status}`}>
                  <span className="status-dot" />
                  {STATUS_CONFIG[inspectTask.status]?.label}
                </span>
              </div>
              <div className="detail-row">
                <span>Current Drive:</span>
                <strong>{inspectTask.currentDrive || 'Local'}</strong>
              </div>
            </div>

            {/* Lifecycle Status Control & Override */}
            <div className="detail-section-box">
              <span className="detail-section-title">Tracking Mode & Status Override</span>
              <div style={{ fontSize: '11px', color: '#64748B', marginBottom: '8px' }}>
                Current Mode:{' '}
                {inspectTask.manualStatus ? (
                  <strong style={{ color: '#F59E0B', display: 'inline-flex', alignItems: 'center' }}>
                    <PageIcon pageKey="user" size={12} style={{ marginRight: 4 }} />
                    Manual ({inspectTask.manualStatus === 'submitted' ? 'Submitted to AlJamea' : 'Uploaded'})
                  </strong>
                ) : (
                  <strong style={{ color: '#10B981', display: 'inline-flex', alignItems: 'center' }}>
                    <PageIcon pageKey="bolt" size={12} color="#10B981" style={{ marginRight: 4 }} />
                    Auto File-System Tracking
                  </strong>
                )}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  className={`btn-choice-status ${inspectTask.status === 'uploaded' ? 'active-upload' : ''}`}
                  onClick={() => {
                    handleSetManualStatus({ taskKeys: [{ safarName: inspectTask.safarName, dateFolder: inspectTask.dateFolder }] }, 'uploaded')
                    setInspectTask(prev => prev ? { ...prev, status: 'uploaded', manualStatus: 'uploaded', isManual: true } : null)
                  }}
                  title="Manually force status to Uploaded"
                >
                  <PageIcon pageKey="check_circle" size={13} color="#34D399" style={{ marginRight: 6 }} /> Mark as Uploaded
                </button>
                <button
                  className={`btn-choice-status ${inspectTask.status === 'submitted' ? 'active-submit' : ''}`}
                  onClick={() => {
                    handleSetManualStatus({ taskKeys: [{ safarName: inspectTask.safarName, dateFolder: inspectTask.dateFolder }] }, 'submitted')
                    setInspectTask(prev => prev ? { ...prev, status: 'submitted', manualStatus: 'submitted', isManual: true } : null)
                  }}
                  title="Manually force status to Submitted (AlJamea)"
                >
                  <PageIcon pageKey="landmark" size={13} color="#10B981" style={{ marginRight: 6 }} /> Mark as Submitted
                </button>
                {inspectTask.manualStatus && (
                  <button
                    className="btn-choice-status reset-auto"
                    onClick={() => {
                      handleSetManualStatus({ taskKeys: [{ safarName: inspectTask.safarName, dateFolder: inspectTask.dateFolder }] }, 'auto')
                      setInspectTask(prev => prev ? { ...prev, manualStatus: null, isManual: false } : null)
                    }}
                    title="Reset to automatic file-system detection"
                  >
                    <PageIcon pageKey="bolt" size={13} color="#F59E0B" style={{ marginRight: 6 }} /> Reset to Auto
                  </button>
                )}
              </div>
            </div>

            <div className="detail-section-box">
              <span className="detail-section-title">Directory Path Correlations</span>
              <div style={{ fontSize: '11px', color: '#64748B' }}>Working Path:</div>
              <div style={{ fontFamily: 'monospace', fontSize: '11px', wordBreak: 'break-all', color: '#0F172A' }}>
                {inspectTask.workingPath || '—'}
              </div>

              <div style={{ fontSize: '11px', color: '#64748B', marginTop: '6px' }}>Final Output Path:</div>
              <div style={{ fontFamily: 'monospace', fontSize: '11px', wordBreak: 'break-all', color: inspectTask.finalPath ? '#0284C7' : '#94A3B8' }}>
                {inspectTask.finalPath || 'Not found in Final/ yet'}
              </div>

              <div style={{ fontSize: '11px', color: '#64748B', marginTop: '6px' }}>To Upload Location:</div>
              <div style={{ fontFamily: 'monospace', fontSize: '11px', wordBreak: 'break-all', color: inspectTask.uploadPath ? '#059669' : '#94A3B8' }}>
                {inspectTask.uploadPath || 'Not in To Upload yet'}
              </div>

              <div style={{ fontSize: '11px', color: '#64748B', marginTop: '6px' }}>To Delete Location (Submitted):</div>
              <div style={{ fontFamily: 'monospace', fontSize: '11px', wordBreak: 'break-all', color: inspectTask.deletePath ? '#10B981' : '#94A3B8' }}>
                {inspectTask.deletePath || 'Not submitted yet'}
              </div>
            </div>

            <div className="detail-section-box">
              <span className="detail-section-title">Timestamps & Metrics</span>
              <div className="detail-row">
                <span>Rendered At:</span>
                <strong>{formatTimestamp(inspectTask.renderedAt) || 'Pending'}</strong>
              </div>
              <div className="detail-row">
                <span>Uploaded At:</span>
                <strong>{formatTimestamp(inspectTask.uploadedAt) || 'Pending'}</strong>
              </div>
              <div className="detail-row">
                <span>Submitted At:</span>
                <strong>{formatTimestamp(inspectTask.submittedAt) || 'Pending'}</strong>
              </div>
              <div className="detail-row">
                <span>Rendered Videos:</span>
                <strong>{inspectTask.renderVideoCount || 0} clips</strong>
              </div>
              <div className="detail-row">
                <span>Total Render Size:</span>
                <strong>{formatBytes(inspectTask.renderSizeBytes)}</strong>
              </div>
            </div>

            {/* Notes & Comments Section */}
            <div className="detail-section-box">
              <span className="detail-section-title">💬 Notes & Comments</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }}>
                <textarea
                  placeholder="Add notes, special instructions, or comments for this task..."
                  value={inspectTaskComment}
                  onChange={e => setInspectTaskComment(e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: '70px',
                    fontSize: '12px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    background: '#F8FAFC',
                    color: '#0F172A',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit'
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn-secondary-action"
                    style={{ fontSize: '11px', padding: '5px 12px', fontWeight: 600 }}
                    onClick={handleSaveTaskComment}
                  >
                    Save Comment
                  </button>
                </div>
              </div>
            </div>

            {/* Audit History Timeline */}
            <div className="detail-section-box">
              <span className="detail-section-title">Audit History Timeline</span>
              {historyLogs.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748B' }}>No transitions recorded yet.</div>
              ) : (
                historyLogs.map(h => (
                  <div key={h.id} style={{ display: 'flex', gap: '10px', fontSize: '11px', borderBottom: '1px solid #E2E8F0', paddingBottom: '4px' }}>
                    <span style={{ color: '#64748B', fontFamily: 'monospace' }}>
                      {new Date(h.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span style={{ color: '#0F172A' }}>{h.description}</span>
                  </div>
                ))
              )}
            </div>

            {/* Modal Actions */}
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '10px' }}>
              {inspectTask.prprojPath && (
                <button
                  className="btn-primary-action"
                  onClick={() => handleOpenPrproj(inspectTask.prprojPath)}
                >
                  <PageIcon pageKey="prproj" size={13} style={{ marginRight: 6 }} /> Open .prproj
                </button>
              )}
              <button
                className="btn-secondary-action"
                onClick={() => handleOpenFolder(inspectTask.finalPath || inspectTask.workingPath)}
              >
                <PageIcon pageKey="folder_open" size={13} style={{ marginRight: 6 }} /> Open Folder
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Move Safar Modal */}
      {moveModalSafar && (
        <Modal
          isOpen={true}
          onClose={() => !isMoving && setMoveModalSafar(null)}
          title={`Move Safar: ${moveModalSafar.safarName}`}
        >
          <div className="move-safar-modal-content" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ background: '#F8FAFC', padding: '12px', borderRadius: '8px', border: '1px solid #E2E8F0', fontSize: '12px' }}>
              <div style={{ color: '#64748B', marginBottom: '4px', fontWeight: 600 }}>CURRENT PHYSICAL PATH:</div>
              <div style={{ fontFamily: 'monospace', color: '#0F172A', wordBreak: 'break-all' }}>
                {moveModalSafar.currentPath || 'Unknown Path'}
              </div>
            </div>

            <div style={{ fontSize: '13px', color: '#475569', fontWeight: 500 }}>
              Select target destination folder on disk:
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                className="btn-choice-status"
                style={{ background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8', padding: '14px', borderRadius: '8px', cursor: isMoving ? 'not-allowed' : 'pointer', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '4px' }}
                onClick={() => handleMoveSafar('in_process')}
                disabled={isMoving}
              >
                <div style={{ fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center' }}>
                  <PageIcon pageKey="refresh" size={14} style={{ marginRight: 6 }} /> In Process
                </div>
                <div style={{ fontSize: '11px', color: '#3B82F6' }}>Active editing directory</div>
              </button>

              <button
                className="btn-choice-status"
                style={{ background: '#F0FDF4', borderColor: '#BBF7D0', color: '#15803D', padding: '14px', borderRadius: '8px', cursor: isMoving ? 'not-allowed' : 'pointer', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '4px' }}
                onClick={() => handleMoveSafar('to_upload')}
                disabled={isMoving}
              >
                <div style={{ fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center' }}>
                  <PageIcon pageKey="upload" size={14} style={{ marginRight: 6 }} /> To Upload
                </div>
                <div style={{ fontSize: '11px', color: '#16A34A' }}>Ready for SSD distribution</div>
              </button>

              <button
                className="btn-choice-status"
                style={{ background: '#FEF2F2', borderColor: '#FECACA', color: '#B91C1C', padding: '14px', borderRadius: '8px', cursor: isMoving ? 'not-allowed' : 'pointer', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '4px' }}
                onClick={() => handleMoveSafar('to_delete')}
                disabled={isMoving}
              >
                <div style={{ fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center' }}>
                  <PageIcon pageKey="trash" size={14} style={{ marginRight: 6 }} /> To Delete
                </div>
                <div style={{ fontSize: '11px', color: '#DC2626' }}>Submitted & ready to purge</div>
              </button>

              <button
                className="btn-choice-status"
                style={{ background: '#FFFBEB', borderColor: '#FDE68A', color: '#B45309', padding: '14px', borderRadius: '8px', cursor: isMoving ? 'not-allowed' : 'pointer', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '4px' }}
                onClick={() => handleMoveSafar('pending')}
                disabled={isMoving}
              >
                <div style={{ fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center' }}>
                  <PageIcon pageKey="clock" size={14} style={{ marginRight: 6 }} /> Pending
                </div>
                <div style={{ fontSize: '11px', color: '#D97706' }}>Raw files awaiting assignment</div>
              </button>
            </div>

            {isMoving && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '10px', color: '#2563EB', fontSize: '13px', fontWeight: 600 }}>
                <span className="spinner-sm" /> Moving Safar folder and updating records...
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
              <button
                className="btn-secondary-action"
                onClick={() => setMoveModalSafar(null)}
                disabled={isMoving}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}

      <SafarBriefingModal
        isOpen={Boolean(briefingSafar)}
        safar={briefingSafar as any}
        onClose={() => setBriefingSafar(null)}
        onToast={showToast}
      />
    </div>
  )
}
