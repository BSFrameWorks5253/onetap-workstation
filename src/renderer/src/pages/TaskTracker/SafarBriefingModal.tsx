import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import Modal from '../../components/Modal/Modal'

export interface BriefingTaskItem {
  safarName: string
  dateFolder: string
  status: string
  renderedAt?: number
  uploadedAt?: number
  submittedAt?: number
  renderVideoCount?: number
  metadata?: {
    eventCounts?: Record<string, number>
    [key: string]: any
  }
}

export interface BriefingSafarGroup {
  safarName: string
  city?: string
  safarYear?: number
  totalDays: number
  completedDays: number
  isSafarDone: boolean
  tasks: BriefingTaskItem[]
}

const EVENT_LABELS: Record<string, string> = {
  Q: 'Qadam',
  Z: 'Ziyafat',
  MZ: 'Majmui Ziyafat',
  QMZ: 'Qadam Majlis Ziyafat',
  BQ: 'Bethak Qadam',
  BZ: 'Bethak Ziyafat',
  SQ: 'Shifa Qadam',
  WAAZ: 'Waaz',
  M: 'Majlis',
  BM: 'Bethak Majlis',
  N: 'Nikaah',
  ID: 'Idaara',
  AQ: 'Aqeeqah',
  TNQ: 'Tilawat / Naat',
  TJR: 'Tajheer',
  FMB: 'FMB',
  SH: 'Shahadat',
  H: 'Hifz'
}

const STATUS_BADGE: Record<string, { label: string; icon: string; color: string }> = {
  submitted: { label: 'Submitted', icon: '✅', color: '#10B981' },
  uploaded: { label: 'Uploaded', icon: '☁️', color: '#3B82F6' },
  upload_pending: { label: 'Rendered', icon: '🚀', color: '#F59E0B' },
  review: { label: 'In Review', icon: '👀', color: '#8B5CF6' },
  editing: { label: 'Editing', icon: '🎬', color: '#6366F1' },
  editing_pending: { label: 'Pending', icon: '⏳', color: '#64748B' }
}

export function getEventDisplayName(code: string): string {
  const upper = code.toUpperCase()
  return EVENT_LABELS[upper] ? `${EVENT_LABELS[upper]} (${upper})` : upper
}

export function getSentDatesStorageKey(safarName: string): string {
  return `ot_briefing_sent_dates_${safarName.trim().toLowerCase()}`
}

export function loadSentDatesForSafar(safarName: string): string[] {
  try {
    const raw = localStorage.getItem(getSentDatesStorageKey(safarName))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveSentDatesForSafar(safarName: string, dates: string[]): void {
  try {
    localStorage.setItem(getSentDatesStorageKey(safarName), JSON.stringify(Array.from(new Set(dates))))
  } catch {}
}

export function aggregateEventCounts(tasks: BriefingTaskItem[]): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const t of tasks) {
    const ec = t.metadata?.eventCounts
    if (!ec) continue
    for (const [code, count] of Object.entries(ec)) {
      totals[code] = (totals[code] || 0) + Number(count || 0)
    }
  }
  return totals
}

export function formatExecutiveSafarText(params: {
  safar: BriefingSafarGroup
  includedTasks: BriefingTaskItem[]
  excludedTasks: BriefingTaskItem[]
  countMode: 'total' | 'datewise'
}): string {
  const { safar, includedTasks, excludedTasks, countMode } = params
  const total = safar.totalDays || safar.tasks.length || 0
  const done = safar.completedDays || 0
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  const filledBars = Math.round(pct / 10)
  const bar = '▓'.repeat(filledBars) + '░'.repeat(Math.max(0, 10 - filledBars))

  const lines: string[] = []
  lines.push(`*ONE TAP STUDIO · SAFAR BRIEFING*`)
  lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
  lines.push(`📍 *Safar:* ${safar.safarName}${safar.city && safar.city !== 'Unassigned' ? ` (${safar.city})` : ''}`)
  lines.push(`📊 *Progress:* ${bar} *${pct}%* (${done}/${total} Days)${safar.isSafarDone ? ' · 🏆 COMPLETE' : ''}`)
  lines.push('')

  // Event Breakdown
  const totalEvents = aggregateEventCounts(includedTasks)
  const eventEntries = Object.entries(totalEvents).sort((a, b) => b[1] - a[1])

  if (countMode === 'total') {
    if (eventEntries.length > 0) {
      const totalClips = eventEntries.reduce((s, [, c]) => s + c, 0)
      lines.push(`🎯 *EVENT COUNTS (TOTAL · ${totalClips} Clips)*`)
      for (const [code, count] of eventEntries) {
        lines.push(`   • ${getEventDisplayName(code)}: *${count}*`)
      }
      lines.push('')
    }
  } else {
    const tasksWithEvents = includedTasks.filter(t => Object.keys(t.metadata?.eventCounts || {}).length > 0)
    if (tasksWithEvents.length > 0) {
      lines.push(`🎯 *EVENT COUNTS (DATE-WISE)*`)
      for (const t of tasksWithEvents) {
        const parts = Object.entries(t.metadata?.eventCounts || {})
          .sort((a, b) => b[1] - a[1])
          .map(([c, n]) => `${n} ${EVENT_LABELS[c.toUpperCase()] || c}`)
        lines.push(`   • *${t.dateFolder}:* ${parts.join(', ')}`)
      }
      lines.push('')
    }
  }

  // Included Dates Breakdown
  lines.push(`📅 *INCLUDED DATES (${includedTasks.length})*`)
  if (includedTasks.length === 0) {
    lines.push(`   _No new or pending dates selected._`)
  } else {
    for (const t of includedTasks) {
      const badge = STATUS_BADGE[t.status] || STATUS_BADGE.editing_pending
      const evMap = t.metadata?.eventCounts || {}
      const evSummary = Object.entries(evMap)
        .sort((a, b) => b[1] - a[1])
        .map(([c, n]) => `${n}${c}`)
        .join(' · ')
      const vidSuffix = evSummary
        ? ` [${evSummary}]`
        : (t.renderVideoCount ? ` [${t.renderVideoCount} vids]` : '')
      lines.push(`   ${badge.icon} *${t.dateFolder}* — ${badge.label}${vidSuffix}`)
    }
  }

  if (excludedTasks.length > 0) {
    lines.push('')
    lines.push(`🗂️ _${excludedTasks.length} previously sent uploaded date(s) omitted_`)
  }

  lines.push('')
  lines.push(`_Generated via One Tap Workstation_`)
  return lines.join('\n')
}

interface SafarBriefingModalProps {
  isOpen: boolean
  safar: BriefingSafarGroup | null
  onClose: () => void
  onToast: (opts: { title: string; message: string; type: 'success' | 'info' | 'error' }) => void
}

export default function SafarBriefingModal({
  isOpen,
  safar,
  onClose,
  onToast
}: SafarBriefingModalProps): JSX.Element | null {
  const [activeTab, setActiveTab] = useState<'infographic' | 'text'>('infographic')
  const [countMode, setCountMode] = useState<'total' | 'datewise'>('total')
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark')
  const [sentDates, setSentDates] = useState<string[]>([])
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({})
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!isOpen || !safar) return
    setSentDates(loadSentDatesForSafar(safar.safarName))
    setManualOverrides({})
  }, [isOpen, safar])

  const { includedTasks, excludedTasks } = useMemo(() => {
    if (!safar) return { includedTasks: [], excludedTasks: [] }
    const sentSet = new Set(sentDates)
    const included: BriefingTaskItem[] = []
    const excluded: BriefingTaskItem[] = []

    for (const t of safar.tasks || []) {
      const isUploaded = t.status === 'uploaded' || t.status === 'submitted'
      const defaultExcluded = isUploaded && sentSet.has(t.dateFolder)
      const override = manualOverrides[t.dateFolder]
      const shouldInclude = override !== undefined ? override : !defaultExcluded
      if (shouldInclude) included.push(t)
      else excluded.push(t)
    }
    return { includedTasks: included, excludedTasks: excluded }
  }, [safar, sentDates, manualOverrides])

  const formattedText = useMemo(() => {
    if (!safar) return ''
    return formatExecutiveSafarText({ safar, includedTasks, excludedTasks, countMode })
  }, [safar, includedTasks, excludedTasks, countMode])

  const totalEvents = useMemo(() => aggregateEventCounts(includedTasks), [includedTasks])

  const markIncludedUploadedAsSent = useCallback(() => {
    if (!safar) return
    const newlySent = includedTasks
      .filter(t => t.status === 'uploaded' || t.status === 'submitted')
      .map(t => t.dateFolder)
    if (newlySent.length === 0) return
    const merged = Array.from(new Set([...sentDates, ...newlySent]))
    saveSentDatesForSafar(safar.safarName, merged)
    setSentDates(merged)
  }, [safar, includedTasks, sentDates])

  // Draw High-Res Canvas Infographic
  useEffect(() => {
    if (!isOpen || !safar || activeTab !== 'infographic') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const isDark = themeMode === 'dark'
    const bg = isDark ? '#0B0F19' : '#F8FAFC'
    const cardBg = isDark ? '#131A2A' : '#FFFFFF'
    const border = isDark ? 'rgba(255,255,255,0.10)' : '#E2E8F0'
    const textPrimary = isDark ? '#F8FAFC' : '#0F172A'
    const textMuted = isDark ? '#94A3B8' : '#64748B'
    const accent = safar.isSafarDone ? '#10B981' : '#6366F1'

    const eventEntries = Object.entries(totalEvents).sort((a, b) => b[1] - a[1])
    const eventRows = countMode === 'total'
      ? Math.ceil(eventEntries.length / 3)
      : includedTasks.filter(t => Object.keys(t.metadata?.eventCounts || {}).length > 0).length
    const eventSectionHeight = eventRows > 0 ? 70 + eventRows * (countMode === 'total' ? 54 : 38) : 0
    const datesHeight = Math.max(1, includedTasks.length) * 54 + 60
    const footerHeight = excludedTasks.length > 0 ? 85 : 55

    const width = 960
    const height = Math.max(540, 290 + eventSectionHeight + datesHeight + footerHeight)
    canvas.width = width
    canvas.height = height

    // Background
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)

    // Top Accent Bar
    ctx.fillStyle = accent
    ctx.fillRect(0, 0, width, 10)

    // Header
    ctx.fillStyle = accent
    ctx.font = 'bold 16px Inter, Segoe UI, sans-serif'
    ctx.fillText('ONE TAP STUDIO  •  SAFAR PRODUCTION BRIEFING', 48, 56)

    ctx.fillStyle = textPrimary
    ctx.font = 'bold 34px Inter, Segoe UI, sans-serif'
    ctx.fillText(safar.safarName, 48, 102)

    ctx.fillStyle = textMuted
    ctx.font = '18px Inter, Segoe UI, sans-serif'
    const subParts = [
      safar.city && safar.city !== 'Unassigned' ? safar.city : null,
      `${safar.completedDays}/${safar.totalDays} Days Complete`,
      `${includedTasks.length} Included`
    ].filter(Boolean)
    ctx.fillText(subParts.join('  •  '), 48, 134)

    // Progress Card
    const pct = safar.totalDays > 0 ? Math.round((safar.completedDays / safar.totalDays) * 100) : 0
    ctx.fillStyle = cardBg
    ctx.strokeStyle = border
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(48, 160, width - 96, 92, 16)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = accent
    ctx.font = 'bold 38px Inter, Segoe UI, sans-serif'
    ctx.fillText(`${pct}%`, 76, 218)

    ctx.fillStyle = textPrimary
    ctx.font = 'bold 20px Inter, Segoe UI, sans-serif'
    ctx.fillText(safar.isSafarDone ? '100% DELIVERED & ARCHIVED' : 'OVERALL SAFAR PROGRESS', 190, 200)

    // Progress bar inside card
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0'
    ctx.beginPath()
    ctx.roundRect(190, 214, width - 270, 14, 7)
    ctx.fill()

    ctx.fillStyle = accent
    const fillW = Math.max(14, ((width - 270) * Math.min(100, pct)) / 100)
    ctx.beginPath()
    ctx.roundRect(190, 214, fillW, 14, 7)
    ctx.fill()

    let curY = 286

    // Event Counts Section
    if (eventRows > 0) {
      ctx.fillStyle = textMuted
      ctx.font = 'bold 14px Inter, Segoe UI, sans-serif'
      ctx.fillText(
        countMode === 'total' ? 'EVENT BREAKDOWN (TOTAL COUNTS)' : 'EVENT BREAKDOWN (DATE-WISE)',
        48,
        curY
      )
      curY += 18

      if (countMode === 'total') {
        const boxW = (width - 96 - 24) / 3
        eventEntries.forEach(([code, count], idx) => {
          const col = idx % 3
          const row = Math.floor(idx / 3)
          const bx = 48 + col * (boxW + 12)
          const by = curY + row * 54
          ctx.fillStyle = cardBg
          ctx.strokeStyle = border
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.roundRect(bx, by, boxW, 44, 10)
          ctx.fill()
          ctx.stroke()

          ctx.fillStyle = textPrimary
          ctx.font = '600 15px Inter, Segoe UI, sans-serif'
          ctx.fillText(getEventDisplayName(code), bx + 14, by + 27)

          ctx.fillStyle = accent
          ctx.font = 'bold 18px Inter, Segoe UI, sans-serif'
          const numStr = String(count)
          ctx.fillText(numStr, bx + boxW - 14 - ctx.measureText(numStr).width, by + 28)
        })
        curY += eventRows * 54 + 26
      } else {
        const tasksWithEv = includedTasks.filter(t => Object.keys(t.metadata?.eventCounts || {}).length > 0)
        for (const t of tasksWithEv) {
          ctx.fillStyle = cardBg
          ctx.strokeStyle = border
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.roundRect(48, curY, width - 96, 32, 8)
          ctx.fill()
          ctx.stroke()

          ctx.fillStyle = textPrimary
          ctx.font = 'bold 14px Inter, Segoe UI, sans-serif'
          ctx.fillText(t.dateFolder, 62, curY + 21)

          const summary = Object.entries(t.metadata?.eventCounts || {})
            .sort((a, b) => b[1] - a[1])
            .map(([c, n]) => `${EVENT_LABELS[c.toUpperCase()] || c}: ${n}`)
            .join('  •  ')
          ctx.fillStyle = textMuted
          ctx.font = '14px Inter, Segoe UI, sans-serif'
          ctx.fillText(summary, 280, curY + 21)
          curY += 38
        }
        curY += 20
      }
    }

    // Included Dates Section
    ctx.fillStyle = textMuted
    ctx.font = 'bold 14px Inter, Segoe UI, sans-serif'
    ctx.fillText(`INCLUDED DATES (${includedTasks.length})`, 48, curY)
    curY += 16

    if (includedTasks.length === 0) {
      ctx.fillStyle = textMuted
      ctx.font = '16px Inter, Segoe UI, sans-serif'
      ctx.fillText('All uploaded dates for this Safar were already sent previously.', 48, curY + 26)
      curY += 54
    } else {
      for (const t of includedTasks) {
        const badge = STATUS_BADGE[t.status] || STATUS_BADGE.editing_pending
        ctx.fillStyle = cardBg
        ctx.strokeStyle = border
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.roundRect(48, curY, width - 96, 44, 10)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = badge.color
        ctx.beginPath()
        ctx.arc(70, curY + 22, 6, 0, Math.PI * 2)
        ctx.fill()

        ctx.fillStyle = textPrimary
        ctx.font = '600 16px Inter, Segoe UI, sans-serif'
        ctx.fillText(t.dateFolder, 88, curY + 27)

        const evMap = t.metadata?.eventCounts || {}
        const evText = Object.entries(evMap)
          .sort((a, b) => b[1] - a[1])
          .map(([c, n]) => `${n} ${c}`)
          .join(' · ')
        if (evText) {
          ctx.fillStyle = textMuted
          ctx.font = '14px Inter, Segoe UI, sans-serif'
          ctx.fillText(evText, 380, curY + 27)
        }

        ctx.fillStyle = badge.color
        ctx.font = 'bold 14px Inter, Segoe UI, sans-serif'
        const stText = badge.label.toUpperCase()
        ctx.fillText(stText, width - 66 - ctx.measureText(stText).width, curY + 27)

        curY += 54
      }
    }

    if (excludedTasks.length > 0) {
      ctx.fillStyle = textMuted
      ctx.font = 'italic 14px Inter, Segoe UI, sans-serif'
      ctx.fillText(
        `Note: ${excludedTasks.length} previously sent uploaded date(s) excluded (${excludedTasks.map(t => t.dateFolder).join(', ').slice(0, 80)})`,
        48,
        height - 46
      )
    }

    ctx.fillStyle = textMuted
    ctx.font = '13px Inter, Segoe UI, sans-serif'
    ctx.fillText(`Generated ${new Date().toLocaleString()}  •  One Tap Workstation`, 48, height - 20)
  }, [isOpen, safar, activeTab, countMode, themeMode, includedTasks, excludedTasks, totalEvents])

  if (!isOpen || !safar) return null

  const handleCopyText = () => {
    navigator.clipboard.writeText(formattedText)
    markIncludedUploadedAsSent()
    onToast({
      title: 'Formatted Briefing Copied!',
      message: `Copied ${countMode === 'total' ? 'Total' : 'Date-Wise'} briefing (${includedTasks.length} dates). Uploaded dates marked as sent.`,
      type: 'success'
    })
  }

  const handleDownloadImage = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const url = canvas.toDataURL('image/png')
    const a = document.createElement('a')
    a.href = url
    a.download = `${safar.safarName.replace(/[^a-z0-9_-]/gi, '_')}_briefing.png`
    a.click()
    markIncludedUploadedAsSent()
    onToast({
      title: 'Infographic Downloaded!',
      message: 'PNG saved and included uploaded dates marked as sent.',
      type: 'success'
    })
  }

  const handleCopyImage = async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'))
      if (blob && navigator.clipboard && 'write' in navigator.clipboard) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        markIncludedUploadedAsSent()
        onToast({
          title: 'Infographic Copied!',
          message: 'Image copied to clipboard and uploaded dates marked as sent.',
          type: 'success'
        })
        return
      }
    } catch {}
    handleDownloadImage()
  }

  const toggleDateInclusion = (dateFolder: string, currentlyIncluded: boolean) => {
    setManualOverrides(prev => ({ ...prev, [dateFolder]: !currentlyIncluded }))
  }

  const handleResetSentHistory = () => {
    saveSentDatesForSafar(safar.safarName, [])
    setSentDates([])
    setManualOverrides({})
    onToast({
      title: 'Sent History Cleared',
      message: `All dates for ${safar.safarName} are now included again.`,
      type: 'info'
    })
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Briefing & Infographic — ${safar.safarName}`} maxWidth="780px">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Controls Row: Tab + Total/Date-Wise Toggle */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => setActiveTab('infographic')}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: activeTab === 'infographic' ? 'var(--theme-accent, #6366F1)' : 'var(--surface-2)',
                color: activeTab === 'infographic' ? '#FFFFFF' : 'var(--text-primary)',
                fontWeight: 600,
                fontSize: '12.5px',
                cursor: 'pointer'
              }}
            >
              Infographic Image
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('text')}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: activeTab === 'text' ? 'var(--theme-accent, #6366F1)' : 'var(--surface-2)',
                color: activeTab === 'text' ? '#FFFFFF' : 'var(--text-primary)',
                fontWeight: 600,
                fontSize: '12.5px',
                cursor: 'pointer'
              }}
            >
              Formatted Text
            </button>
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>Event Counts:</span>
            <button
              type="button"
              onClick={() => setCountMode('total')}
              style={{
                padding: '5px 11px',
                borderRadius: '7px',
                border: '1px solid var(--border)',
                background: countMode === 'total' ? 'rgba(99, 102, 241, 0.18)' : 'transparent',
                color: 'var(--text-primary)',
                fontWeight: countMode === 'total' ? 700 : 500,
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              Total
            </button>
            <button
              type="button"
              onClick={() => setCountMode('datewise')}
              style={{
                padding: '5px 11px',
                borderRadius: '7px',
                border: '1px solid var(--border)',
                background: countMode === 'datewise' ? 'rgba(99, 102, 241, 0.18)' : 'transparent',
                color: 'var(--text-primary)',
                fontWeight: countMode === 'datewise' ? 700 : 500,
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              Date-Wise
            </button>
            {activeTab === 'infographic' && (
              <button
                type="button"
                onClick={() => setThemeMode(prev => (prev === 'dark' ? 'light' : 'dark'))}
                style={{
                  padding: '5px 10px',
                  borderRadius: '7px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                {themeMode === 'dark' ? 'Dark Card' : 'Light Card'}
              </button>
            )}
          </div>
        </div>

        {/* Date Inclusion / Exclusion Visibility Panel */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
              Included Dates ({includedTasks.length}) · Excluded Old Sent Dates ({excludedTasks.length})
            </span>
            {sentDates.length > 0 && (
              <button
                type="button"
                onClick={handleResetSentHistory}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--theme-accent, #6366F1)',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Reset Sent History
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {includedTasks.map(t => (
              <button
                key={`inc-${t.dateFolder}`}
                type="button"
                onClick={() => toggleDateInclusion(t.dateFolder, true)}
                title="Included — click to exclude"
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  border: '1px solid rgba(16, 185, 129, 0.45)',
                  background: 'rgba(16, 185, 129, 0.14)',
                  color: 'var(--text-primary)',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                ✓ {t.dateFolder}
              </button>
            ))}
            {excludedTasks.map(t => (
              <button
                key={`exc-${t.dateFolder}`}
                type="button"
                onClick={() => toggleDateInclusion(t.dateFolder, false)}
                title="Excluded (already sent) — click to include"
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  border: '1px solid var(--border)',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  fontSize: '11.5px',
                  textDecoration: 'line-through',
                  cursor: 'pointer'
                }}
              >
                ✕ {t.dateFolder}
              </button>
            ))}
          </div>
        </div>

        {/* Main Preview Area */}
        {activeTab === 'infographic' ? (
          <div style={{ maxHeight: '380px', overflow: 'auto', borderRadius: '10px', border: '1px solid var(--border)', background: '#0B0F19' }}>
            <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} />
          </div>
        ) : (
          <textarea
            readOnly
            value={formattedText}
            style={{
              width: '100%',
              height: '320px',
              padding: '12px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-mono)',
              fontSize: '12.5px',
              lineHeight: 1.55,
              resize: 'vertical'
            }}
          />
        )}

        {/* Footer Actions */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
          {activeTab === 'infographic' ? (
            <>
              <button
                type="button"
                onClick={handleDownloadImage}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  color: 'var(--text-primary)',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                Download PNG
              </button>
              <button
                type="button"
                onClick={handleCopyImage}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'var(--theme-accent, #6366F1)',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                Copy Infographic & Mark Sent
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCopyText}
              style={{
                padding: '8px 18px',
                borderRadius: '8px',
                border: 'none',
                background: 'var(--theme-accent, #6366F1)',
                color: '#FFFFFF',
                fontWeight: 700,
                fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              Copy Formatted Text & Mark Sent
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
