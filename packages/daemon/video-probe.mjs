// Lightweight image & video media probe for pre-publish video scoring.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export class VideoProbeError extends Error {
  constructor(message = '媒体检测失败', code = 'video_probe_failed') {
    super(message)
    this.name = 'VideoProbeError'
    this.code = code
  }
}

export function detectImageMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return ''
  if (buf.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return ''
}

export function parseImageDimensions(buf, mime = detectImageMagic(buf)) {
  if (!Buffer.isBuffer(buf)) return null
  if (mime === 'image/png' && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (mime === 'image/jpeg' && buf.length >= 4) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break
      const marker = buf[offset + 1]
      const len = buf.readUInt16BE(offset + 2)
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) }
      }
      if (len < 2) break
      offset += 2 + len
    }
  }
  if (mime === 'image/webp' && buf.length >= 30) {
    const chunk = buf.subarray(12, 16).toString('ascii')
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
      return { width: w, height: h }
    }
  }
  return null
}

export function classifyAspectRatio(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 'unknown'
  const ratio = width / height
  if (ratio >= 1.55) return '16:9'
  if (ratio >= 1.2) return '4:3'
  if (ratio >= 0.9) return '1:1'
  if (ratio >= 0.65) return '3:4'
  return '9:16'
}

export async function probeVideoFile(filePath, { timeoutMs = 10000 } = {}) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
    )
    const parsed = JSON.parse(stdout)
    const vStream = (parsed.streams || []).find(s => s.codec_type === 'video')
    const aStream = (parsed.streams || []).find(s => s.codec_type === 'audio')
    const width = Number(vStream?.width || 0) || null
    const height = Number(vStream?.height || 0) || null
    const durationSec = Number(parsed.format?.duration || vStream?.duration || 0) || null
    return {
      ok: true,
      width,
      height,
      aspect: width && height ? classifyAspectRatio(width, height) : 'unknown',
      duration_sec: durationSec != null ? Number(durationSec.toFixed(2)) : null,
      has_audio: Boolean(aStream),
      video_codec: vStream?.codec_name || '',
      audio_codec: aStream?.codec_name || ''
    }
  } catch {
    return { ok: false, width: null, height: null, aspect: 'unknown', duration_sec: null, has_audio: null }
  }
}
