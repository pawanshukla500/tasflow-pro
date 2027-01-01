/// <reference types="npm:@types/react@18.3.1" />
import * as React from 'npm:react@18.3.1'
import {
  Body, Container, Head, Heading, Html, Preview, Section, Text, Link, Hr, Img, Row, Column,
} from 'npm:@react-email/components@0.0.22'

export const SITE_NAME = 'TaskFlow Pro'
export const COMPANY_NAME = 'Youthnic'
export const COMPANY_LEGAL = 'VB Exports'
export const APP_URL =
  (typeof Deno !== 'undefined' ? Deno.env.get('APP_URL') : undefined)?.replace(/\/$/, '') ||
  'https://task.youthnic.shop'

/** Real app mark (PNG). Email clients often block SVG — never default to .svg. */
export const EMAIL_LOGO_URL =
  (typeof Deno !== 'undefined' ? Deno.env.get('EMAIL_LOGO_URL') : undefined)?.trim() ||
  `${APP_URL}/youthnic-logo.png`

/**
 * Huly Obsidian + Cobalt email palette — derived directly from `src/index.css`
 * Huly Studio (light canvas) + Huly Obsidian (`#0F1117`) header & Cobalt (`#3364E2`) accent.
 * Uses pure table-safe inline styles so every report renders identically across
 * Gmail, Outlook Desktop/Web, Apple Mail, and mobile clients.
 */
export const colors = {
  primary: '#3364E2',
  primaryMid: '#2855C7',
  primaryDark: '#1E3F9E',
  gradientStart: '#0F1117',
  gradientMid: '#151924',
  gradientEnd: '#1E2742',
  obsidian: '#0F1117',
  obsidianSubtle: '#191D29',
  text: '#0F121A',
  muted: '#5A667E',
  border: '#E2E6EE',
  track: '#ECEFF5',
  bg: '#F4F5F8',
  cardBg: '#FFFFFF',
  danger: '#D93829',
  warning: '#D97706',
  success: '#059669',
  info: '#3364E2',
  neutral: '#68738A',
  chipBg: '#191D29',
  primaryRgb: '51,100,226',
}

export const main = {
  backgroundColor: colors.bg,
  fontFamily: '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  margin: 0,
  padding: '28px 0',
}

/** Landscape email canvas — crisp 640px Huly card. */
export const container = { maxWidth: '640px', margin: '0 auto', padding: '0 12px' }

export const outerCard = {
  background: colors.cardBg,
  borderRadius: '14px',
  overflow: 'hidden' as const,
  border: `1px solid ${colors.border}`,
}

export const landscapeHero = {
  background: `linear-gradient(125deg, ${colors.gradientStart} 0%, ${colors.gradientMid} 58%, ${colors.gradientEnd} 100%)`,
  borderTop: `3px solid ${colors.primary}`,
  padding: '22px 28px 20px',
}

export const logoChip = {
  backgroundColor: colors.chipBg,
  borderRadius: '10px',
  padding: '6px',
  display: 'inline-block' as const,
  lineHeight: 0,
  border: '1px solid rgba(255,255,255,0.14)',
}

export const logoImg = {
  display: 'block' as const,
  width: '36px',
  height: '36px',
  objectFit: 'contain' as const,
}

export const brandTitle = {
  fontSize: '18px',
  fontWeight: 700,
  color: '#F5F7FA',
  margin: '0 0 2px',
  letterSpacing: '-0.3px',
  lineHeight: '1.2',
}

export const brandSub = {
  fontSize: '11px',
  color: '#9AA6BE',
  margin: 0,
  letterSpacing: '0.02em',
  lineHeight: '1.3',
}

export const heroTitle = {
  fontSize: '19px',
  fontWeight: 600,
  color: '#FFFFFF',
  margin: '14px 0 3px',
  letterSpacing: '-0.25px',
}

export const heroSub = {
  fontSize: '13px',
  color: '#C1C9D6',
  margin: 0,
  lineHeight: '1.5',
}

export const bodySection = { padding: '26px 28px 22px' }

export const h1 = { fontSize: '19px', fontWeight: 600, color: colors.text, margin: '0 0 12px', letterSpacing: '-0.2px' }
export const text = { fontSize: '14px', color: colors.text, lineHeight: '1.6', margin: '0 0 12px' }
export const mutedText = { fontSize: '13px', color: colors.muted, lineHeight: '1.55', margin: '0 0 8px' }

export const button = {
  background: colors.primary,
  color: '#ffffff',
  borderRadius: '999px',
  padding: '12px 26px',
  fontSize: '13px',
  fontWeight: 600,
  textDecoration: 'none',
  display: 'inline-block',
}

export const infoCard = {
  background: colors.bg,
  border: `1px solid ${colors.border}`,
  borderRadius: '10px',
  padding: '15px 18px',
  margin: '16px 0',
}

export const footer = {
  textAlign: 'center' as const,
  fontSize: '11px',
  color: colors.muted,
  margin: '0',
  lineHeight: '1.7',
  padding: '16px 28px 4px',
  background: colors.bg,
  borderTop: `1px solid ${colors.border}`,
}

export const footerWarning = {
  textAlign: 'center' as const,
  fontSize: '10px',
  color: colors.muted,
  opacity: 0.85,
  margin: '0',
  lineHeight: '1.6',
  padding: '4px 28px 20px',
  background: colors.bg,
}

/** @deprecated kept for older template imports */
export const gradientHero = landscapeHero
export const logoInHero = logoImg
export const brandText = brandTitle

const year = new Date().getFullYear()

interface ShellProps {
  preview: string
  heroTitle?: string
  heroSubtitle?: string
  children: React.ReactNode
}

/**
 * Landscape branded shell — horizontal logo + wordmark (matches in-app BrandLockup),
 * teal Soft UI palette, 640px canvas.
 */
export const EmailShell = ({ preview, heroTitle: hero, heroSubtitle, children }: ShellProps) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{preview}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Section style={outerCard}>
          <Section style={landscapeHero}>
            <Row>
              <Column style={{ width: '56px', verticalAlign: 'middle' }}>
                <Section style={logoChip}>
                  <Img
                    src={EMAIL_LOGO_URL}
                    alt={`${SITE_NAME} logo`}
                    width="40"
                    height="40"
                    style={logoImg}
                  />
                </Section>
              </Column>
              <Column style={{ verticalAlign: 'middle', paddingLeft: '14px' }}>
                <Text style={brandTitle}>{SITE_NAME}</Text>
                <Text style={brandSub}>{COMPANY_NAME} · {COMPANY_LEGAL}</Text>
              </Column>
            </Row>
            <Heading style={heroTitle}>{hero || 'Notification'}</Heading>
            {heroSubtitle && <Text style={heroSub}>{heroSubtitle}</Text>}
          </Section>
          <Section style={bodySection}>{children}</Section>
          <Hr style={{ borderColor: colors.border, margin: 0 }} />
          <Text style={footer}>
            © {year} {SITE_NAME} · {COMPANY_NAME} ({COMPANY_LEGAL})<br />
            <Link href={APP_URL} style={{ color: colors.primary, textDecoration: 'none', fontWeight: 600 }}>
              Open TaskFlow Pro
            </Link>
            {' · '}
            <Link
              href={`${APP_URL}/settings?tab=notifications`}
              style={{ color: colors.primary, textDecoration: 'none', fontWeight: 600 }}
            >
              Email preferences
            </Link>
            {' · '}
            <Link
              href={`${APP_URL}/privacy`}
              style={{ color: colors.muted, textDecoration: 'none' }}
            >
              Privacy Policy
            </Link>
            {' · '}
            <Link
              href={`${APP_URL}/terms`}
              style={{ color: colors.muted, textDecoration: 'none' }}
            >
              Terms of Use
            </Link>
          </Text>
          <Text style={footerWarning}>
            This is an automated, system-generated message from {SITE_NAME} — please do not reply
            directly to this email. It may contain confidential {COMPANY_LEGAL} work information;
            if you received it in error, delete it and notify your administrator.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
)

export function DetailRow({ label, value, mono, accent }: {
  label: string
  value?: string | null
  mono?: boolean
  accent?: string
}) {
  if (!value) return null
  return (
    <Text style={{ ...mutedText, margin: '4px 0' }}>
      <strong style={{ color: colors.text }}>{label}:</strong>{' '}
      <span style={{
        fontFamily: mono ? 'Consolas, Monaco, monospace' : 'inherit',
        color: accent || colors.text,
        fontWeight: mono ? 600 : 400,
      }}>{value}</span>
    </Text>
  )
}

export function EmailDetailCard({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <Section style={infoCard}>
      {title && <Text style={{ ...text, fontWeight: 700, margin: '0 0 10px' }}>{title}</Text>}
      {children}
    </Section>
  )
}

/** Compact statistic tile for digests / leadership reports. */
export function StatCard({
  label,
  value,
  accent,
}: {
  label: string
  value: string | number
  accent?: string
}) {
  const color = accent || colors.primary
  return (
    <Section
      style={{
        background: colors.bg,
        border: `1px solid ${colors.border}`,
        borderRadius: '12px',
        padding: '14px 12px',
        textAlign: 'center' as const,
      }}
    >
      <Text
        style={{
          fontSize: '22px',
          fontWeight: 800,
          color,
          margin: '0 0 4px',
          letterSpacing: '-0.4px',
          lineHeight: '1.1',
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          fontSize: '10px',
          fontWeight: 700,
          color: colors.muted,
          margin: 0,
          textTransform: 'uppercase' as const,
          letterSpacing: '0.08em',
        }}
      >
        {label}
      </Text>
    </Section>
  )
}

/** 2–4 column stat row (email-safe tables via Columns). */
export function StatRow({
  items,
}: {
  items: { label: string; value: string | number; accent?: string }[]
}) {
  const width = `${Math.floor(100 / Math.max(items.length, 1))}%`
  return (
    <Section style={{ margin: '16px 0' }}>
      <Row>
        {items.map((item, i) => (
          <Column key={i} style={{ width, paddingRight: i < items.length - 1 ? '8px' : 0, verticalAlign: 'top' }}>
            <StatCard label={item.label} value={item.value} accent={item.accent} />
          </Column>
        ))}
      </Row>
    </Section>
  )
}

export function InsightCard({
  title,
  body,
  tone = 'neutral',
}: {
  title: string
  body: string
  tone?: 'neutral' | 'success' | 'warning' | 'danger'
}) {
  const border =
    tone === 'success' ? colors.success :
    tone === 'warning' ? colors.warning :
    tone === 'danger' ? colors.danger :
    colors.primary
  return (
    <Section
      style={{
        background: colors.bg,
        borderLeft: `4px solid ${border}`,
        borderRadius: '10px',
        padding: '12px 14px',
        margin: '10px 0',
      }}
    >
      <Text style={{ ...text, fontWeight: 700, margin: '0 0 4px', fontSize: '13px' }}>{title}</Text>
      <Text style={{ ...mutedText, margin: 0 }}>{body}</Text>
    </Section>
  )
}

export function CtaBlock({ href, label }: { href: string; label: string }) {
  return (
    <Section style={{ textAlign: 'center' as const, margin: '22px 0 8px' }}>
      <Link href={href} style={button}>{label}</Link>
    </Section>
  )
}

/**
 * Percentage bar matching the app's actual `<Progress>` component
 * (`src/components/ui/progress.tsx`): solid primary-teal fill on a pale
 * track, fully rounded — not a red/amber/green traffic light, since that
 * isn't how the app renders progress either. Built with nested tables at
 * explicit pixel/percent widths (not flex/grid) because that's the one
 * layout technique that renders consistently across email clients,
 * including Outlook's Word engine.
 */
export function ProgressBar({
  percent,
  height = 8,
  fillColor,
}: {
  percent: number
  height?: number
  fillColor?: string
}) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)))
  const heightPx = `${height}px`
  return (
    <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' as const }}>
      <tbody>
        <tr>
          <td style={{ background: colors.track, borderRadius: heightPx, padding: 0 }}>
            <table role="presentation" width={`${pct}%`} cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' as const }}>
              <tbody>
                <tr>
                  <td
                    style={{
                      background: fillColor || colors.primary,
                      borderRadius: heightPx,
                      height: heightPx,
                      fontSize: '1px',
                      lineHeight: heightPx,
                    }}
                  >
                    &nbsp;
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  )
}

export interface DateWiseBarPoint {
  dateLabel: string
  primary: number
  secondary?: number
  overdue?: number
}

/**
 * Email-client-safe date-wise grouped vertical bar chart (pure HTML tables —
 * works across Gmail, Outlook Desktop/Web, Apple Mail, and mobile clients
 * without SVG/Canvas/external image blocking).
 */
export function DateWiseBarChart({
  title,
  subtitle,
  days = [],
  primaryLabel = 'Created',
  secondaryLabel = 'Completed',
  primaryColor = colors.info,
  secondaryColor = colors.success,
  maxBarHeight = 84,
}: {
  title: string
  subtitle?: string
  days?: DateWiseBarPoint[]
  primaryLabel?: string
  secondaryLabel?: string
  primaryColor?: string
  secondaryColor?: string
  maxBarHeight?: number
}) {
  if (!days || days.length === 0) return null
  const hasSecondary = days.some((d) => typeof d.secondary === 'number')
  const maxVal = Math.max(
    1,
    ...days.flatMap((d) => [d.primary || 0, d.secondary || 0]),
  )
  const totalPrimary = days.reduce((sum, d) => sum + (d.primary || 0), 0)
  const totalSecondary = days.reduce((sum, d) => sum + (d.secondary || 0), 0)
  const colWidth = `${Math.floor(100 / days.length)}%`

  return (
    <Section
      style={{
        background: '#ffffff',
        border: `1px solid ${colors.border}`,
        borderRadius: '12px',
        padding: '14px 16px',
        margin: '16px 0',
      }}
    >
      <Text style={{ ...text, fontWeight: 700, margin: '0 0 2px', fontSize: '14px' }}>{title}</Text>
      {subtitle && <Text style={{ ...mutedText, margin: '0 0 10px', fontSize: '12px' }}>{subtitle}</Text>}

      {/* Legend */}
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ marginBottom: '10px' }}>
        <tbody>
          <tr>
            <td style={{ fontSize: '11px', color: colors.muted }}>
              <span style={{ display: 'inline-block', width: '9px', height: '9px', backgroundColor: primaryColor, borderRadius: '2px', marginRight: '5px', verticalAlign: 'middle' }} />
              {primaryLabel} ({totalPrimary})
              {hasSecondary && (
                <>
                  <span style={{ display: 'inline-block', width: '12px' }} />
                  <span style={{ display: 'inline-block', width: '9px', height: '9px', backgroundColor: secondaryColor, borderRadius: '2px', marginRight: '5px', verticalAlign: 'middle' }} />
                  {secondaryLabel} ({totalSecondary})
                </>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Bars table */}
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' as const }}>
        <tbody>
          <tr>
            {days.map((d, i) => {
              const pH = d.primary > 0 ? Math.max(6, Math.round((d.primary / maxVal) * maxBarHeight)) : 2
              const sVal = d.secondary ?? 0
              const sH = sVal > 0 ? Math.max(6, Math.round((sVal / maxVal) * maxBarHeight)) : 2
              return (
                <td
                  key={i}
                  width={colWidth}
                  valign="bottom"
                  align="center"
                  style={{
                    verticalAlign: 'bottom',
                    textAlign: 'center' as const,
                    padding: '0 3px',
                    borderBottom: `1px solid ${colors.border}`,
                  }}
                >
                  <table role="presentation" cellPadding={0} cellSpacing={0} align="center" style={{ margin: '0 auto', borderCollapse: 'collapse' as const }}>
                    <tbody>
                      <tr>
                        <td valign="bottom" align="center" style={{ verticalAlign: 'bottom', padding: '0 2px' }}>
                          <div style={{ fontSize: '10px', color: colors.muted, lineHeight: '12px', marginBottom: '3px', fontWeight: 600 }}>
                            {d.primary}
                          </div>
                          <div
                            style={{
                              width: hasSecondary ? '14px' : '22px',
                              height: `${pH}px`,
                              backgroundColor: d.primary > 0 ? primaryColor : colors.track,
                              borderRadius: '3px 3px 0 0',
                              margin: '0 auto',
                              fontSize: '1px',
                              lineHeight: '1px',
                            }}
                          >
                            &nbsp;
                          </div>
                        </td>
                        {hasSecondary && (
                          <td valign="bottom" align="center" style={{ verticalAlign: 'bottom', padding: '0 2px' }}>
                            <div style={{ fontSize: '10px', color: colors.success, lineHeight: '12px', marginBottom: '3px', fontWeight: 600 }}>
                              {sVal}
                            </div>
                            <div
                              style={{
                                width: '14px',
                                height: `${sH}px`,
                                backgroundColor: sVal > 0 ? secondaryColor : colors.track,
                                borderRadius: '3px 3px 0 0',
                                margin: '0 auto',
                                fontSize: '1px',
                                lineHeight: '1px',
                              }}
                            >
                              &nbsp;
                            </div>
                          </td>
                        )}
                      </tr>
                    </tbody>
                  </table>
                </td>
              )
            })}
          </tr>
          <tr>
            {days.map((d, i) => (
              <td
                key={i}
                width={colWidth}
                align="center"
                style={{
                  paddingTop: '6px',
                  fontSize: '10px',
                  color: colors.muted,
                  textAlign: 'center' as const,
                  lineHeight: '13px',
                }}
              >
                {d.dateLabel}
                {d.overdue && d.overdue > 0 ? (
                  <div style={{ color: colors.danger, fontSize: '9px', fontWeight: 700, marginTop: '2px' }}>
                    {d.overdue} late
                  </div>
                ) : null}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </Section>
  )
}

/**
 * Email-client-safe P0 to P3 priority distribution bar chart.
 */
export function PriorityDistributionChart({
  title = 'Priority distribution (P0 to P3)',
  p0 = 0,
  p1 = 0,
  p2 = 0,
  p3 = 0,
}: {
  title?: string
  p0?: number
  p1?: number
  p2?: number
  p3?: number
}) {
  const total = p0 + p1 + p2 + p3
  if (total === 0) return null
  const tiers = [
    { label: 'P0 Critical', count: p0, color: colors.danger },
    { label: 'P1 High', count: p1, color: colors.warning },
    { label: 'P2 Standard', count: p2, color: colors.info },
    { label: 'P3 Low', count: p3, color: colors.neutral },
  ]
  return (
    <Section
      style={{
        background: '#ffffff',
        border: `1px solid ${colors.border}`,
        borderRadius: '12px',
        padding: '14px 16px',
        margin: '14px 0',
      }}
    >
      <Text style={{ ...text, fontWeight: 700, margin: '0 0 10px', fontSize: '14px' }}>{title}</Text>
      {tiers.map((tier) => {
        const pct = Math.round((tier.count / total) * 100)
        return (
          <Section key={tier.label} style={{ marginBottom: '8px' }}>
            <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ marginBottom: '3px' }}>
              <tbody>
                <tr>
                  <td style={{ fontSize: '12px', fontWeight: 600, color: colors.text }}>{tier.label}</td>
                  <td align="right" style={{ fontSize: '11px', color: colors.muted, fontFamily: 'Consolas, Monaco, monospace' }}>
                    {tier.count} ({pct}%)
                  </td>
                </tr>
              </tbody>
            </table>
            <ProgressBar percent={pct} height={6} fillColor={tier.color} />
          </Section>
        )
      })}
    </Section>
  )
}
