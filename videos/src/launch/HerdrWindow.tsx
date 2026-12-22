import type { CSSProperties, ReactNode } from 'react'
import { Img, staticFile } from 'remotion'
import { isCaptured } from '../shared/captures'
import { SANS } from '../shared/fonts'
import { appIcon } from './timeline'

/** The drawn window's size against the recorded one. Everything inside `HerdrWindow` is in the takes' clip pixels. */
const SCALE = 0.72
const SIDEBAR = 390
const TAB_BAR = 96
const PANE_HEADER = 76
const MARGIN = 16
const FOOTER = 64

/** Where the pane's content goes in the drawn window, from its edges, in the frame's pixels. */
export const HERDR_PANE = {
  left: SIDEBAR * SCALE,
  top: (TAB_BAR + PANE_HEADER) * SCALE,
  right: MARGIN * SCALE,
  bottom: MARGIN * SCALE,
}

const COLORS = {
  window: '#101012',
  pane: '#131618',
  selected: '#202022',
  search: '#1a1a1c',
  line: '#212123',
  text: '#f2f2f4',
  soft: '#a0a0a4',
  dim: '#6c6c70',
  working: '#e2b469',
}

/**
 * The Herdr app's window with one Claude Code session in it and no inbox pane, drawn to match beats 7 to 11's takes.
 * `children` are placed in the window's own pixels, where `HERDR_PANE` says the pane's content goes.
 */
export function HerdrWindow(props: {
  width: number
  height: number
  title: string
  isWorking: boolean
  t: number
  style?: CSSProperties
  children: ReactNode
}) {
  const { width, height, title, isWorking, t, style, children } = props
  return (
    <div
      style={{
        position: 'absolute',
        width,
        height,
        borderRadius: 18,
        overflow: 'hidden',
        backgroundColor: COLORS.window,
        boxShadow: '0 30px 80px rgba(0, 0, 0, 0.55)',
        ...style,
      }}
    >
      <div
        style={{
          position: 'absolute',
          width: width / SCALE,
          height: height / SCALE,
          transformOrigin: '0 0',
          transform: `scale(${SCALE})`,
          fontFamily: SANS,
          fontSize: 27,
          color: COLORS.text,
          whiteSpace: 'nowrap',
        }}
      >
        <Sidebar title={title} isWorking={isWorking} t={t} />
        <Tab title={title} isWorking={isWorking} t={t} />
        <Row top={34} right={50} style={{ gap: 14, color: COLORS.soft }}>
          <Icon name="file" />
          Files
          <Icon name="changes" style={{ marginLeft: 26 }} />
          Changes
        </Row>
        <div
          style={{
            position: 'absolute',
            left: SIDEBAR,
            top: TAB_BAR,
            right: MARGIN,
            bottom: MARGIN,
            borderRadius: 24,
            backgroundColor: COLORS.pane,
          }}
        />
        <Row top={TAB_BAR + 14} left={SIDEBAR + 28} style={{ gap: 16 }}>
          <ClaudeMark />
          Claude Code
          <span style={{ color: COLORS.dim }}>~/Code/visor · main</span>
        </Row>
      </div>
      {children}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 18,
          boxShadow: 'inset 0 0 0 1.5px rgba(255, 255, 255, 0.2)',
        }}
      />
    </div>
  )
}

function Tab({ title, isWorking, t }: { title: string; isWorking: boolean; t: number }) {
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: SIDEBAR + 40,
          top: 22,
          height: TAB_BAR - 22,
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: '0 28px 0 26px',
          borderRadius: '20px 20px 0 0',
          backgroundColor: COLORS.pane,
        }}
      >
        <ClaudeMark />
        {title}
        {isWorking && <Spinner t={t} />}
        <Icon name="close" size={24} style={{ marginLeft: 4 }} />
        <Icon name="plus" size={28} style={{ position: 'absolute', left: 'calc(100% + 28px)' }} />
      </div>
    </>
  )
}

function Sidebar({ title, isWorking, t }: { title: string; isWorking: boolean; t: number }) {
  const herdrIcon = appIcon('herdr')
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: SIDEBAR, bottom: 0 }}>
      <Row top={36} left={34} style={{ gap: 21 }}>
        {['#ff5f57', '#febc2e', '#28c840'].map(color => (
          <div key={color} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: color }} />
        ))}
      </Row>
      <Row top={34} right={30}>
        <Icon name="sidebar" />
      </Row>
      <Box top={95} height={57} color={COLORS.search}>
        {isCaptured(herdrIcon) && (
          <Img src={staticFile(herdrIcon)} style={{ width: 30, height: 30, margin: '0 21px 0 20px' }} />
        )}
        <span style={{ color: COLORS.dim }}>Search or run</span>
      </Box>
      <Row top={162} left={33} right={46} style={{ justifyContent: 'space-between', color: COLORS.dim }}>
        Spaces
        <Icon name="plus" size={28} />
      </Row>
      <Box top={216} height={61} color={COLORS.selected}>
        <div style={{ width: 18, height: 18, borderRadius: 5, backgroundColor: '#7db2b7', margin: '0 25px 0 23px' }} />
        visor
      </Box>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '48%' }}>
        <div style={{ height: 2, backgroundColor: COLORS.line }} />
        <Row top={24} left={33} right={44} style={{ justifyContent: 'space-between', color: COLORS.dim }}>
          Agents&ensp;1
          <Icon name="clock" size={32} />
        </Row>
        <Row top={90} left={33} right={36} style={{ justifyContent: 'space-between', color: COLORS.dim }}>
          <span>
            <span style={{ color: isWorking ? COLORS.working : COLORS.soft }}>{isWorking ? 'Working' : 'Idle'}</span>
            &ensp;1
          </span>
          {!isWorking && <Icon name="right" size={24} />}
        </Row>
        {isWorking && (
          <Box top={142} height={59} color={COLORS.selected}>
            <ClaudeMark style={{ margin: '0 14px 0 17px' }} />
            visor
            <span
              style={{
                flex: 1,
                margin: '0 16px 0 10px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                color: COLORS.dim,
              }}
            >
              · {title}
            </span>
            <span style={{ marginRight: 18, color: COLORS.dim }}>&lt;1m</span>
            <Spinner t={t} style={{ marginRight: 20 }} />
          </Box>
        )}
      </div>
      <div
        style={{ position: 'absolute', left: 0, right: 0, bottom: FOOTER, height: 2, backgroundColor: COLORS.line }}
      />
      <Row bottom={12} left={34} right={30} style={{ gap: 20, color: COLORS.soft }}>
        <Icon name="computer" />
        This computer
        <Icon name="down" size={24} />
        <Icon name="settings" style={{ marginLeft: 'auto' }} />
      </Row>
    </div>
  )
}

function Row(props: {
  top?: number
  bottom?: number
  left?: number
  right?: number
  style?: CSSProperties
  children: ReactNode
}) {
  const { style, children, ...at } = props
  return (
    <div style={{ position: 'absolute', height: 40, display: 'flex', alignItems: 'center', ...at, ...style }}>
      {children}
    </div>
  )
}

/** A rounded row across the sidebar. */
function Box({ top, height, color, children }: { top: number; height: number; color: string; children: ReactNode }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: 17,
        right: 18,
        top,
        height,
        borderRadius: 12,
        backgroundColor: color,
        display: 'flex',
        alignItems: 'center',
      }}
    >
      {children}
    </div>
  )
}

/** Stroke paths on a 24-unit grid, from Lucide (ISC license). */
const ICONS = {
  sidebar: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M9 3v18',
  plus: 'M5 12h14 M12 5v14',
  close: 'M18 6 6 18 M6 6l12 12',
  clock: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M12 6v6l4 2',
  right: 'm9 18 6-6-6-6',
  down: 'm6 9 6 6 6-6',
  computer: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M8 21h8 M12 17v4',
  file: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z M14 2v4a2 2 0 0 0 2 2h4',
  changes: 'M3 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M15 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 9v3a6 6 0 0 0 6 6h3',
  settings:
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
}

function Icon({ name, size = 29, style }: { name: keyof typeof ICONS; size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ flexShrink: 0, ...style }}>
      <path
        d={ICONS[name]}
        fill="none"
        stroke="#77777b"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Claude Code's mark, as Herdr draws it beside a session. */
function ClaudeMark({ style }: { style?: CSSProperties }) {
  return (
    <svg width={30} height={20} viewBox="0 0 15 10" style={{ flexShrink: 0, ...style }}>
      <path
        d="M2.5 0h10v3.5H15v2.3h-2.5V8H12v2h-1V8h-1v2H9V8H6v2H5V8H4v2H3V8h-.5V5.8H0V3.5h2.5z M4 1.7v1.8h1V1.7z M10 1.7v1.8h1V1.7z"
        fill="#d97757"
        fillRule="evenodd"
      />
    </svg>
  )
}

/** The ring Herdr turns beside a session that is working, one turn a second. */
function Spinner({ t, style }: { t: number; style?: CSSProperties }) {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      style={{ flexShrink: 0, transform: `rotate(${t * 360}deg)`, ...style }}
    >
      <circle cx={12} cy={12} r={10} fill="none" stroke="rgba(226, 180, 105, 0.25)" strokeWidth={3} />
      <path d="M12 2a10 10 0 0 1 10 10" fill="none" stroke={COLORS.working} strokeWidth={3} strokeLinecap="round" />
    </svg>
  )
}
