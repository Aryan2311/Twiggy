import { Annotation, StateGraph, START, END } from '@langchain/langgraph'
import { interpret } from './intent.js'
import { choose, suggestAlternative } from './recommendations.js'
import { review } from './replies.js'
import { localize } from './language.js'

// Each invocation ends before waiting for the next user message. Commerce
// owns the durable cart and approval state, including the second approval.
const Turn = Annotation.Root({
  decision: Annotation(),
  candidates: Annotation(),
  result: Annotation(),
})

function route({ decision }) {
  if (decision.kind) return END
  if (decision.approve) return 'checkout'
  if (decision.preview) return 'preview'
  if (decision.edit) return 'updateCart'
  return 'search'
}

export async function respond(raw, s, call, confirmation) {
  // Keep the authenticated MCP capability and credentials outside graph state.
  const graph = new StateGraph(Turn)
    .addNode('interpret', async () => ({
      decision: await interpret(raw, s, call, confirmation),
    }))
    .addNode('search', async ({ decision }) => ({
      candidates: (await call('search_restaurants', decision.search)).dishes,
    }))
    .addNode('select', async ({ decision, candidates }) => ({
      result: await choose(decision, candidates),
    }))
    .addNode('alternative', async ({ decision }) => ({
      result: await suggestAlternative(decision, s.profile, call),
    }))
    .addNode('updateCart', async ({ decision, result }) => {
      await call('add_to_cart', result?.edit ?? decision.edit)
      return { result: null }
    })
    .addNode('preview', async () => ({
      result: review(await call('preview_order')),
    }))
    .addNode('checkout', async () => ({
      result: await checkout(call, confirmation),
    }))
    .addEdge(START, 'interpret')
    .addConditionalEdges('interpret', route, [
      END,
      'checkout',
      'preview',
      'updateCart',
      'search',
    ])
    .addEdge('search', 'select')
    .addConditionalEdges(
      'select',
      ({ result }) =>
        result.missing ? 'alternative' : result.edit ? 'updateCart' : END,
      ['alternative', 'updateCart', END],
    )
    .addEdge('updateCart', 'preview')
    .addEdge('alternative', END)
    .addEdge('preview', END)
    .addEdge('checkout', END)
    .compile()
  const { result, decision } = await graph.invoke({ result: null })

  return localize(raw, result ?? decision)
}
async function checkout(call, confirmation) {
  const result = await call('place_order', { confirmation_id: confirmation })
  if (result.second_preview) return review(result.second_preview, true)
  return {
    kind: 'placed',
    order: result.order,
    text:
      'Order placed at ' +
      result.order.restaurant +
      '. I’ll send updates here.',
  }
}
