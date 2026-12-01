// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * A small tolerant XML reader for GPX and TCX: elements, attributes, text, CDATA, entities. Namespace prefixes
 * are dropped (`gpxtpx:hr` is `hr`). No DTDs, no external entities, so nothing in a file can fetch or expand
 * anything. Depth and size are capped.
 */
import { ImportError } from './types'

export interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

const MAX_CHARS = 64 * 1024 * 1024
const MAX_DEPTH = 64
const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

const strip = (n: string): string => n.slice(n.indexOf(':') + 1)

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] ?? ''
  })
}

export function parseXml(text: string): XmlNode {
  if (text.length > MAX_CHARS) throw new ImportError('File is too large to import')
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const re = new RegExp(TOKEN.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) {
      top.text += m[1]
    } else if (m[3] !== undefined) {
      const closing = m[2] === '/'
      const name = strip(m[3])
      if (closing) {
        // Pop to the matching open tag; tolerate stray closers.
        const idx = stack.map((n) => n.name).lastIndexOf(name)
        if (idx > 0) stack.length = idx
      } else {
        const attrs: Record<string, string> = {}
        const ar = new RegExp(ATTR.source, 'g')
        let a: RegExpExecArray | null
        while ((a = ar.exec(m[4] ?? '')) !== null) attrs[strip(a[1])] = decodeEntities(a[2] ?? a[3] ?? '')
        const node: XmlNode = { name, attrs, children: [], text: '' }
        top.children.push(node)
        if (m[5] !== '/') {
          if (stack.length >= MAX_DEPTH) throw new ImportError('XML is nested too deeply')
          stack.push(node)
        }
      }
    } else if (m[6] !== undefined) {
      top.text += decodeEntities(m[6])
    }
  }
  if (!root.children.length) throw new ImportError('Not an XML file')
  return root
}

export const child = (n: XmlNode | undefined, name: string): XmlNode | undefined => n?.children.find((c) => c.name === name)
export const children = (n: XmlNode | undefined, name: string): XmlNode[] => n?.children.filter((c) => c.name === name) ?? []

export function descendants(n: XmlNode | undefined, name: string): XmlNode[] {
  const out: XmlNode[] = []
  const walk = [...(n?.children ?? [])]
  while (walk.length) {
    const c = walk.shift() as XmlNode
    if (c.name === name) out.push(c)
    walk.unshift(...c.children)
  }
  return out
}

export const textOf = (n: XmlNode | undefined): string | null => {
  const t = n?.text.trim()
  return t ? t : null
}

export function num(v: string | null | undefined): number | null {
  if (v == null || v.trim() === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

export function time(v: string | null | undefined): number | null {
  if (!v) return null
  const x = Date.parse(v.trim())
  return Number.isFinite(x) ? x : null
}
