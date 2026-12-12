'use client'
import Link from 'next/link'
import React, { type ReactNode, type MouseEventHandler } from 'react'
import BrandLogo from './BrandLogo'
import AccountMenu from './auth/AccountMenu'

export default function AppHeader({
  variant,
  children,
  view,
  onOverview,
  className,
  navClass,
  login,
}: {
  variant: 'dashboard' | 'utility' | 'simulator'
  children?: ReactNode
  view?: string
  onOverview?: MouseEventHandler<HTMLAnchorElement>
  className?: string
  navClass?: string
  login?: boolean
}) {
  const dashboard = variant === 'dashboard'
  const scene = variant === 'simulator'
  const content = (
    <>
      <a
        className={
          dashboard
            ? 'brand dashboard-brand'
            : scene
              ? 'simulator-brand'
              : 'utility-brand'
        }
        aria-label="AirCheck — панель управления"
        href={dashboard ? '#overview' : '/'}
        onClick={onOverview}
      >
        <BrandLogo
          className={scene ? 'simulator-brand-logo' : 'brand-logo'}
          width={38}
          height={30}
          priority
        />
        <span className="brand-name">AirCheck</span>
      </a>
      {!dashboard && (
        <nav
          className={navClass ?? 'utility-primary-nav'}
          aria-label="Основная навигация"
        >
          <Link href="/">Панель</Link>
          <a href="/simulator" aria-current={scene ? 'page' : undefined}>
            3D-стенд
          </a>
        </nav>
      )}
      {children}
      {!login && <AccountMenu variant={variant} dashboardView={view} />}
    </>
  )
  return (
    <header
      className={
        'ac-header ' +
        (className ?? (dashboard ? 'app-topbar' : 'utility-topbar'))
      }
    >
      {dashboard ? (
        <div className="container app-topbar-inner">{content}</div>
      ) : (
        content
      )}
    </header>
  )
}
