import { getConfig } from '../../../../server/config'
import { getRepository } from '../../../../server/repository'
import { runtimeMode } from '../../../../server/runtime-mode'
import { fetchSimulator } from '../../../../server/simulator'

export const dynamic = 'force-dynamic'
export async function GET() {
  const config = getConfig()
  const real = runtimeMode() === 'real'
  const [database, ml, simulation] = await Promise.allSettled([
    getRepository(config.databaseUrl).ping(),
    fetch(config.mlServiceUrl + '/healthz', {cache:'no-store',signal:AbortSignal.timeout(2500)})
      .then(async r => r.ok ? (await r.json()).model?.status === 'unavailable' ? 'Нет модели' : 'Доступен' : 'Нет связи'),
    real ? null : fetchSimulator('/v1/state',{signal:AbortSignal.timeout(2500)}).then(async r => r.ok && Boolean((await r.json()).data))
  ])
  return Response.json({database:database.status === 'fulfilled', ml:ml.status === 'fulfilled' ? ml.value : 'Нет связи',
    simulator:real ? null : simulation.status === 'fulfilled' && simulation.value === true})
}
