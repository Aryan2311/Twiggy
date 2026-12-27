import { run } from './operations.js'

const reads = new Set([
  'search_restaurants',
  'get_menu',
  'view_cart',
  'track_order',
])

export function createExecutor({ get, mutate }) {
  return async function execute(uid, name, args, turn) {
    if (reads.has(name)) return run(await get(uid), name, args)
    return mutate(uid, (s) => run(s, name, args), turn)
  }
}
