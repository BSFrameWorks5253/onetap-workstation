import React, { useState, useEffect, useRef, useMemo } from 'react'

export interface CustomAudioSelectProps {
  value: string
  options: Array<{ name: string; path: string }>
  defaultPath?: string
  defaultName?: string
  onChange: (path: string) => void
}

export const CustomAudioSelect = React.memo(function CustomAudioSelect({
  value,
  options,
  defaultPath,
  defaultName,
  onChange
}: CustomAudioSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const allOpts = useMemo(() => {
    const list = [...(options || [])]
    if (defaultPath && !list.some(a => a.path === defaultPath)) {
      list.unshift({ path: defaultPath, name: `${defaultName || 'Default'} (Default)` })
    }
    return list
  }, [options, defaultPath, defaultName])

  const filteredOpts = useMemo(() => {
    if (!searchTerm.trim()) return allOpts
    const q = searchTerm.toLowerCase().trim()
    return allOpts.filter(o => (o.name || '').toLowerCase().includes(q) || (o.path || '').toLowerCase().includes(q))
  }, [allOpts, searchTerm])

  const currentObj = allOpts.find(o => o.path === value)
  const currentLabel = currentObj ? currentObj.name : (value || 'Select Audio Track...')

  useEffect(() => {
    if (isOpen) {
      setSearchTerm('')
      setTimeout(() => {
        searchInputRef.current?.focus()
      }, 50)
    }
  }, [isOpen])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  return (
    <div className="ta-custom-select-wrap" ref={containerRef}>
      <button
        type="button"
        className={`ta-custom-select-trigger ${isOpen ? 'active' : ''}`}
        onClick={() => setIsOpen(prev => !prev)}
      >
        <span className="ta-custom-select-label" title={currentLabel}>
          <span style={{ fontSize: '12px' }}>🎵</span>
          <span className="truncate" style={{ flex: 1, textAlign: 'left' }}>{currentLabel}</span>
        </span>
        <span className={`ta-custom-select-arrow ${isOpen ? 'open' : ''}`}>▼</span>
      </button>

      {isOpen && (
        <div className="ta-custom-select-dropdown align-right anim-scale-in">
          <div className="ta-custom-select-search-box">
            <input
              ref={searchInputRef}
              type="text"
              className="ta-custom-select-search-input"
              placeholder="🔍 Search audio tracks..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              onClick={e => e.stopPropagation()}
            />
            {searchTerm && (
              <button
                type="button"
                className="ta-custom-select-search-clear"
                onClick={(e) => {
                  e.stopPropagation()
                  setSearchTerm('')
                  searchInputRef.current?.focus()
                }}
              >
                ✕
              </button>
            )}
          </div>

          <div className="ta-custom-select-list">
            {filteredOpts.length > 0 ? (
              filteredOpts.map(opt => {
                const isSelected = opt.path === value
                return (
                  <div
                    key={opt.path}
                    className={`ta-custom-select-option ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      onChange(opt.path)
                      setIsOpen(false)
                    }}
                  >
                    <span style={{ fontSize: '12px', opacity: isSelected ? 1 : 0.5 }}>{isSelected ? '✓' : '🎵'}</span>
                    <span className="truncate" style={{ flex: 1 }}>{opt.name}</span>
                  </div>
                )
              })
            ) : (
              <div className="ta-custom-select-empty">
                <span>🎵</span>
                <span>No matching audio tracks</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

export interface CustomImageSelectProps {
  value: string
  options: Array<{ name: string; path: string }>
  defaultPath?: string
  defaultName?: string
  onChange: (path: string) => void
  onResetDefault: () => void
}

export function toLocalResourceUrl(filePath: string): string {
  if (!filePath) return ''
  const forward = filePath.replace(/\\/g, '/')
  const encoded = encodeURI(forward).replace(/#/g, '%23')
  return `local-resource:///${encoded.replace(/^\//, '')}`
}

export const CustomImageSelect = React.memo(function CustomImageSelect({
  value,
  options,
  defaultPath,
  defaultName,
  onChange,
  onResetDefault
}: CustomImageSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const allOpts = useMemo(() => {
    const list = (options || []).map(a =>
      defaultPath && a.path.toLowerCase() === defaultPath.toLowerCase()
        ? { ...a, name: `${a.name} (Default)` }
        : a
    )
    if (defaultPath && !list.some(a => a.path.toLowerCase() === defaultPath.toLowerCase())) {
      list.unshift({ path: defaultPath, name: `${defaultName || 'Auto Match'} (Default)` })
    }
    return list
  }, [options, defaultPath, defaultName])

  const filteredOpts = useMemo(() => {
    if (!searchTerm.trim()) return allOpts
    const q = searchTerm.toLowerCase().trim()
    return allOpts.filter(o => (o.name || '').toLowerCase().includes(q) || (o.path || '').toLowerCase().includes(q))
  }, [allOpts, searchTerm])

  const isCustomized = Boolean(value && defaultPath && value.toLowerCase() !== defaultPath.toLowerCase())
  const currentObj = allOpts.find(o => o.path.toLowerCase() === (value || '').toLowerCase())
  const filenameOnly = value ? value.split(/[\\/]/).pop() || value : ''
  const currentLabel = currentObj ? currentObj.name : (filenameOnly || 'Select Image...')

  useEffect(() => {
    if (isOpen) {
      setSearchTerm('')
      setTimeout(() => {
        searchInputRef.current?.focus()
      }, 50)
    }
  }, [isOpen])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  const handleBrowseCustomImage = async () => {
    const api = (window as any).api
    if (!api || !api.dialog || !api.dialog.openFiles) return
    try {
      const files = await api.dialog.openFiles({
        title: 'Select Custom Title Overlay Image',
        filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff'] }]
      })
      if (files && files.length > 0) {
        onChange(files[0])
        setIsOpen(false)
      }
    } catch (err) {
      console.error('Failed to select custom image:', err)
    }
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
      <div className="ta-custom-select-wrap" ref={containerRef} style={{ flex: 1 }}>
        <button
          type="button"
          className={`ta-custom-select-trigger ${isOpen ? 'active' : ''} ${isCustomized ? 'is-customized' : ''}`}
          onClick={() => setIsOpen(prev => !prev)}
        >
          <span className="ta-custom-select-label" title={currentLabel}>
            {value ? (
              <img
                src={toLocalResourceUrl(value)}
                alt=""
                style={{
                  width: '24px',
                  height: '24px',
                  borderRadius: '6px',
                  objectFit: 'cover',
                  border: '1px solid var(--border)',
                  flexShrink: 0,
                  boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                }}
                onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none' }}
              />
            ) : (
              <span style={{ fontSize: '13px' }}>🖼️</span>
            )}
            <span className="truncate" style={{ flex: 1, textAlign: 'left' }}>{currentLabel}</span>
          </span>
          <span className={`ta-custom-select-arrow ${isOpen ? 'open' : ''}`}>▼</span>
        </button>

        {isOpen && (
          <div className="ta-custom-select-dropdown anim-scale-in">
            <div className="ta-custom-select-search-box">
              <input
                ref={searchInputRef}
                type="text"
                className="ta-custom-select-search-input"
                placeholder="🔍 Search title images..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                onClick={e => e.stopPropagation()}
              />
              {searchTerm && (
                <button
                  type="button"
                  className="ta-custom-select-search-clear"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSearchTerm('')
                    searchInputRef.current?.focus()
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            <div className="ta-custom-select-list">
              <div
                className="ta-custom-select-option browse-opt"
                onClick={handleBrowseCustomImage}
                style={{
                  borderBottom: '1px solid var(--border)',
                  marginBottom: '4px',
                  paddingBottom: '8px',
                  color: 'var(--accent-adder, #6366F1)',
                  fontWeight: 700,
                  whiteSpace: 'nowrap'
                }}
              >
                <span style={{ fontSize: '13px' }}>📂</span>
                <span style={{ whiteSpace: 'nowrap' }}>Browse Custom Image...</span>
              </div>

              {filteredOpts.length > 0 ? (
                filteredOpts.map(opt => {
                  const isSelected = opt.path === value
                  const isDefaultOpt = defaultPath && opt.path === defaultPath
                  return (
                    <div
                      key={opt.path}
                      className={`ta-custom-select-option ${isSelected ? 'selected' : ''}`}
                      onClick={() => {
                        onChange(opt.path)
                        setIsOpen(false)
                      }}
                    >
                      {opt.path ? (
                        <img
                          src={toLocalResourceUrl(opt.path)}
                          alt=""
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '5px',
                            objectFit: 'cover',
                            border: '1px solid var(--border)',
                            flexShrink: 0
                          }}
                          onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none' }}
                        />
                      ) : (
                        <span style={{ fontSize: '12px', opacity: isSelected ? 1 : 0.5 }}>{isSelected ? '✓' : '🖼️'}</span>
                      )}
                      <span className="truncate" style={{ flex: 1 }}>{opt.name}</span>
                      {isDefaultOpt && <span style={{ fontSize: '10px', opacity: 0.6, background: 'rgba(99,102,241,0.2)', padding: '1px 5px', borderRadius: '4px' }}>Default</span>}
                    </div>
                  )
                })
              ) : (
                <div className="ta-custom-select-empty">
                  <span>🖼️</span>
                  <span>No matching title images</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {isCustomized && (
        <button
          type="button"
          className="ta-set-default-btn"
          title="Reset to default auto-matched title image"
          onClick={onResetDefault}
        >
          ↺ Set Default
        </button>
      )}
    </div>
  )
})

export type ThumbnailMode = 'default' | 'front_only' | 'back_only' | 'both'

export interface ThumbnailModeSelectProps {
  value: ThumbnailMode
  onChange: (val: ThumbnailMode) => void
}

const THUMBNAIL_OPTIONS: Array<{
  value: ThumbnailMode
  title: string
  subtitle: string
  pillText: string
  icon: string
  tag: string
}> = [
  {
    value: 'default',
    title: 'Default (Add Both)',
    subtitle: 'Both Front (intro) and Back (end outro) thumbnails will be added',
    pillText: 'Both Added',
    icon: '✨',
    tag: 'Normal'
  },
  {
    value: 'front_only',
    title: 'Front Only',
    subtitle: 'Front thumbnail WON\'T be added (Back outro only)',
    pillText: 'No Front',
    icon: '🚫',
    tag: 'Skip Front'
  },
  {
    value: 'back_only',
    title: 'Back Only',
    subtitle: 'Back thumbnail WON\'T be added (Front intro only)',
    pillText: 'No Back',
    icon: '🚫',
    tag: 'Skip Back'
  },
  {
    value: 'both',
    title: 'Both',
    subtitle: 'Both Front & Back WON\'T be added (Pure video only)',
    pillText: 'No Thumbnails',
    icon: '🚫',
    tag: 'Skip Both'
  }
]

export const ThumbnailModeSelect = React.memo(function ThumbnailModeSelect({ value, onChange }: ThumbnailModeSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const selectedOpt = THUMBNAIL_OPTIONS.find(o => o.value === value) || THUMBNAIL_OPTIONS[0]

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  return (
    <div className="ta-thumb-select-wrap" ref={containerRef}>
      <button
        type="button"
        className={`ta-thumb-select-trigger ${isOpen ? 'active' : ''} ${value !== 'default' ? 'is-filtered' : ''}`}
        onClick={() => setIsOpen(prev => !prev)}
      >
        <div className="ta-thumb-select-lead">
          <span className="ta-thumb-select-icon">{selectedOpt.icon}</span>
          <div className="ta-thumb-select-text">
            <div className="ta-thumb-select-title-row">
              <span className="ta-thumb-select-title">{selectedOpt.title}</span>
              <span className={`ta-thumb-badge ${value === 'default' ? 'badge-default' : 'badge-excluded'}`}>
                {selectedOpt.pillText}
              </span>
            </div>
            <span className="ta-thumb-select-sub">{selectedOpt.subtitle}</span>
          </div>
        </div>
        <div className="ta-thumb-select-right">
          <span className={`ta-thumb-arrow ${isOpen ? 'open' : ''}`}>▼</span>
        </div>
      </button>

      {isOpen && (
        <div className="ta-thumb-select-dropdown anim-scale-in">
          <div className="ta-thumb-dropdown-header">
            <span>🖼️ Select Thumbnail Placement Mode</span>
            <span className="ta-thumb-dropdown-tip">Controls intro & outro video overlays</span>
          </div>
          <div className="ta-thumb-options-list">
            {THUMBNAIL_OPTIONS.map(opt => {
              const isSelected = opt.value === value
              return (
                <div
                  key={opt.value}
                  className={`ta-thumb-option-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    onChange(opt.value)
                    setIsOpen(false)
                  }}
                >
                  <div className="ta-thumb-opt-left">
                    <span className="ta-thumb-opt-icon">{opt.icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ta-thumb-opt-title">
                        <span>{opt.title}</span>
                        <span className={`ta-thumb-opt-tag ${opt.value === 'default' ? 'tag-normal' : 'tag-skip'}`}>
                          {opt.tag}
                        </span>
                      </div>
                      <div className="ta-thumb-opt-desc">{opt.subtitle}</div>
                    </div>
                  </div>
                  {isSelected && (
                    <div className="ta-thumb-check-icon">✔</div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
})

export interface RowThumbnailSelectProps {
  value: ThumbnailMode
  onChange: (val: ThumbnailMode) => void
}

export const RowThumbnailSelect = React.memo(function RowThumbnailSelect({ value, onChange }: RowThumbnailSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const selectedOpt = THUMBNAIL_OPTIONS.find(o => o.value === value) || THUMBNAIL_OPTIONS[0]

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  return (
    <div className="ta-row-thumb-select-wrap" ref={ref}>
      <button
        type="button"
        className={`ta-row-thumb-select-trigger mode-${value} ${isOpen ? 'active' : ''}`}
        onClick={() => setIsOpen(prev => !prev)}
        title={selectedOpt.subtitle}
      >
        <span className="ta-row-thumb-select-icon">{selectedOpt.icon}</span>
        <span className="ta-row-thumb-select-text">{selectedOpt.pillText}</span>
        <span className="ta-row-thumb-select-caret">▾</span>
      </button>

      {isOpen && (
        <div className="ta-row-thumb-dropdown-menu anim-scale-in">
          {THUMBNAIL_OPTIONS.map(opt => {
            const isSel = opt.value === value
            return (
              <div
                key={opt.value}
                className={`ta-row-thumb-option-item ${isSel ? 'selected' : ''}`}
                onClick={() => {
                  onChange(opt.value)
                  setIsOpen(false)
                }}
              >
                <span className="ta-row-thumb-opt-icon">{opt.icon}</span>
                <div className="ta-row-thumb-opt-labels">
                  <span className="ta-row-thumb-opt-title">{opt.pillText}</span>
                  <span className="ta-row-thumb-opt-sub">{opt.subtitle}</span>
                </div>
                {isSel && <span className="ta-row-thumb-opt-check">✔</span>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
})
