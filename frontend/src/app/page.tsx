import AirDashboard from '../components/AirDashboard'

// Always serve the current dashboard entry point after a deployment.
export const dynamic = 'force-dynamic'

export default function HomePage() {
  return <AirDashboard />
}
