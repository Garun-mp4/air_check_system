'use client'
import { usePathname } from 'next/navigation'
import AppHeader from '../AppHeader'

export default function UtilityHeader() {
  return <AppHeader variant="utility" login={usePathname() === '/login'} />
}
