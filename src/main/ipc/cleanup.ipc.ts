import { ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'

const JUNK_FOLDERS = [
  'Adobe Premiere Pro Auto-Save',
  'Adobe Premiere Pro Video Previews',
  'Adobe Premiere Pro Audio Previews',
  'Encrypted Cache',
  'Proxy',
  'Cache',
  'Media Cache Files',
  'Peak Files'
]

interface JunkItem {
  name: string
  path: string
  size: number
}

async function getDirSize(dir: string): Promise<number> {
  let size = 0
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        size += await getDirSize(fullPath)
      } else {
        try {
          const stat = await fs.promises.stat(fullPath)
          size += stat.size
        } catch { /* ignore */ }
      }
    }
  } catch { /* ignore errors */ }
  return size
}

export function registerCleanupIPC(): void {
  ipcMain.handle('cleanup:scan', async (_e, rootPath: string) => {
    if (!rootPath) return []
    try {
      await fs.promises.access(rootPath)
    } catch {
      return []
    }
    
    const junk: JunkItem[] = []
    async function findJunk(dir: string, depth = 0): Promise<void> {
      if (depth > 4) return // prevent deep recursion
      try {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const fullPath = path.join(dir, entry.name)
          if (JUNK_FOLDERS.includes(entry.name)) {
            junk.push({
              name: entry.name,
              path: fullPath,
              size: await getDirSize(fullPath)
            })
          } else {
            await findJunk(fullPath, depth + 1)
          }
        }
      } catch { /* skip */ }
    }
    
    await findJunk(rootPath)
    return junk
  })

  ipcMain.handle('cleanup:delete', async (_e, paths: string[]) => {
    let count = 0
    for (const p of paths) {
      try {
        await fs.promises.rm(p, { recursive: true, force: true })
        count++
      } catch (e) {
        console.error('Delete error:', e)
      }
    }
    return { success: true, count }
  })
}
